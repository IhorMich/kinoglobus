BEGIN;
-- Accept no client-provided catalog data. Only completed observations are eligible.
CREATE FUNCTION moven_refresh_api.import_editorial_reserve()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $import$
DECLARE
    rec record;
    p jsonb;
    v jsonb;
    d jsonb;
    img jsonb;
    work jsonb;
    langs text[]:=ARRAY['ru','en','uk','pl','de','fr','es','it'];
    titles text[];
    missing text[];
    countries jsonb;
    expected text;
    original text;
    inserted integer := 0;
    considered integer := 0;
    affected integer;
BEGIN
    IF NOT pg_try_advisory_xact_lock(714209,7) THEN
        RAISE EXCEPTION 'EDITORIAL_EXTENSION_BUSY';
    END IF;
    LOCK TABLE moven_editorial.editorial_works IN SHARE ROW EXCLUSIVE MODE NOWAIT;
    LOCK TABLE moven_editorial.editorial_refresh_runs IN SHARE MODE NOWAIT;
    FOR rec IN
        SELECT o.* FROM moven_editorial.editorial_refresh_observations o
        JOIN moven_editorial.editorial_refresh_runs r USING(run_id)
        WHERE r.status='succeeded'
          AND o.payload #>> '{moven_editorial_validation,decision,status}'='eligible'
          AND NOT EXISTS (SELECT FROM moven_editorial.editorial_works w
              WHERE w.media_type=o.media_type AND w.tmdb_id=o.tmdb_id)
          AND NOT EXISTS (SELECT FROM moven_editorial.editorial_refresh_observations newer
              JOIN moven_editorial.editorial_refresh_runs s ON s.run_id=newer.run_id
              WHERE s.status='succeeded' AND newer.media_type=o.media_type AND newer.tmdb_id=o.tmdb_id
                AND (s.finished_at,s.run_id)>(r.finished_at,r.run_id))
          AND NOT EXISTS (SELECT FROM moven_editorial.editorial_refresh_unavailable u
              JOIN moven_editorial.editorial_refresh_runs s ON s.run_id=u.run_id
              WHERE s.status='succeeded' AND u.media_type=o.media_type AND u.tmdb_id=o.tmdb_id
                AND (s.finished_at,s.run_id)>=(r.finished_at,r.run_id))
        ORDER BY o.media_type,o.tmdb_id
    LOOP
        considered:=considered+1;
        p:=rec.payload-'moven_editorial_validation';
        v:=rec.payload->'moven_editorial_validation';
        d:=v->'decision';
        img:=d->'image';
        original:=btrim(p->>(CASE WHEN rec.media_type='movie' THEN 'original_title' ELSE 'original_name' END));
        expected:=CASE
          WHEN rec.rating>=8 AND rec.votes>=(CASE WHEN rec.media_type='movie' THEN 3000 ELSE 1500 END) THEN 'E'
          WHEN rec.rating>=7.5 AND rec.votes>=(CASE WHEN rec.media_type='movie' THEN 2000 ELSE 1000 END) THEN 'D'
        END;
        IF expected IS NULL OR (
          p @> jsonb_build_object('adult',false,'id',rec.tmdb_id,'vote_average',rec.rating,'vote_count',rec.votes)
          AND (NOT (p ? 'media_type') OR p->>'media_type'=rec.media_type)
          AND v @> jsonb_build_object('rating',rec.rating,'votes',rec.votes,'releaseDate',rec.release_date)
          AND rec.release_date <= (statement_timestamp() AT TIME ZONE 'UTC')::date
          AND p->>(CASE WHEN rec.media_type='movie' THEN 'release_date' ELSE 'first_air_date' END)=rec.release_date::text
          AND d->>'category'=expected AND d->>'originalTitle'=original AND original<>''
          AND p->>'original_language' ~ '^[a-z]{2}$'
          AND p->>'poster_path' ~* '^/[a-z0-9_-]+[.](jpg|jpeg|png|webp)$'
          AND img->>'source'='tmdb' AND img->>'path'=p->>'backdrop_path'
          AND img->>'path' ~* '^/[a-z0-9_-]+[.](jpg|jpeg|png|webp)$'
          AND jsonb_typeof(img->'width')='number' AND jsonb_typeof(img->'height')='number'
          AND img->'width'>='1280'::jsonb AND img->'height'>='720'::jsonb
          AND jsonb_typeof(p->'genres')='array'
          AND (rec.media_type='movie' OR (p->>'type' IN ('Scripted','Miniseries') AND rec.tmdb_id<>4498))
        ) IS NOT TRUE THEN CONTINUE; END IF;
        IF jsonb_array_length(p->'genres')=0 OR EXISTS (
            SELECT FROM jsonb_array_elements(p->'genres') AS g(item)
            WHERE (jsonb_typeof(item->'id')='number' AND item->>'id' ~ '^[1-9][0-9]*$'
              AND (rec.media_type='movie' OR item->>'id' NOT IN ('99','10763','10764','10767'))) IS NOT TRUE
        ) THEN CONTINUE; END IF;
        IF EXISTS (
            SELECT FROM unnest(langs) AS l(code)
            WHERE (jsonb_typeof(d->'localized'->code->'overview')='string'
                AND d->'localized'->code->>'overview' ~ '[^[:space:]]') IS NOT TRUE
        ) THEN CONTINUE; END IF;
        SELECT jsonb_agg(DISTINCT code ORDER BY code) INTO countries
        FROM (
          SELECT element AS code FROM jsonb_array_elements_text(
            CASE WHEN jsonb_typeof(p->'origin_country')='array' THEN p->'origin_country' ELSE '[]'::jsonb END
          ) AS origins(element)
        ) AS country_list WHERE code ~ '^[A-Z]{2}$';
        IF countries IS NULL THEN
          SELECT jsonb_agg(DISTINCT item->>'iso_3166_1' ORDER BY item->>'iso_3166_1') INTO countries
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'production_countries')='array'
            THEN p->'production_countries' ELSE '[]'::jsonb END) AS pc(item)
          WHERE item->>'iso_3166_1' ~ '^[A-Z]{2}$';
        END IF;
        IF countries IS NULL THEN CONTINUE; END IF;
        titles:=ARRAY(SELECT code FROM unnest(langs) AS l(code)
          WHERE coalesce(btrim(d->'localized'->code->>'title'),'')<>'');
        missing:=ARRAY(SELECT code FROM unnest(langs) AS l(code) WHERE NOT (code=ANY(titles)));
        work:=jsonb_build_object('id',rec.tmdb_id,'media',rec.media_type,'adult',false,
          'category',expected,'release',rec.release_date,'released',true,'votes',rec.votes,
          'rating',rec.rating,'originalLanguage',p->>'original_language','originalTitle',original,
          'title',coalesce(nullif(btrim(d #>> '{localized,ru,title}'),''),original),
          'genres',p->'genres','countries',countries,'backdrop',p->>'backdrop_path',
          'localized',d->'localized','detailSnapshot',p,'all8Descriptions',true,
          'classification',CASE WHEN rec.media_type='movie' THEN 'MOVIE' ELSE 'FICTION' END,
          'contentType',p->'type','snapshotVotes',rec.votes,'snapshotRating',rec.rating,
          'descriptionLanguages',langs,'missingDescriptions','[]'::jsonb,
          'titleLanguages',titles,'missingTitles',missing,'all8Titles',cardinality(missing)=0,
          'calendarDate',NULL,'sourceRunId',rec.run_id);
        INSERT INTO moven_editorial.editorial_works
            (media_type,tmdb_id,category,rating,votes,release_date,payload,image_evidence,source_sha256)
        VALUES (rec.media_type,rec.tmdb_id,expected,rec.rating,rec.votes,rec.release_date,work,img,
            encode(sha256(convert_to(rec.payload::text,'UTF8')),'hex'))
        ON CONFLICT (media_type,tmdb_id) DO NOTHING;
        GET DIAGNOSTICS affected=ROW_COUNT;
        inserted:=inserted+affected;
    END LOOP;
    RETURN jsonb_build_object('considered',considered,'inserted',inserted,'deferred',considered-inserted);
END;
$import$;
ALTER FUNCTION moven_refresh_api.import_editorial_reserve() OWNER TO postgres;
REVOKE ALL ON FUNCTION moven_refresh_api.import_editorial_reserve() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION moven_refresh_api.import_editorial_reserve() TO moven_editorial_worker;
COMMIT;
