BEGIN;
-- Private, invoker-only. No application role gets access in this migration.
CREATE FUNCTION moven_editorial.apply_calendar_extension(p_today date, p_entries jsonb)
RETURNS jsonb LANGUAGE plpgsql
SET search_path = pg_catalog
AS $writer$
DECLARE
    r record;
    w moven_editorial.editorial_works%ROWTYPE;
    n integer := 0;
    a integer;
    score numeric;
    votes bigint;
    expected text;
BEGIN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'EDITORIAL_ISOLATION_REQUIRED';
    END IF;
    IF NOT pg_try_advisory_xact_lock(714209, 7) THEN
        RAISE EXCEPTION 'EDITORIAL_EXTENSION_BUSY';
    END IF;
    LOCK TABLE moven_editorial.editorial_calendar,
               moven_editorial.editorial_history IN SHARE ROW EXCLUSIVE MODE NOWAIT;
    LOCK TABLE moven_editorial.editorial_works IN SHARE MODE NOWAIT;
    IF p_today IS DISTINCT FROM (clock_timestamp() AT TIME ZONE 'UTC')::date THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_DATE';
    END IF;
    IF jsonb_typeof(p_entries) IS DISTINCT FROM 'array' OR jsonb_array_length(p_entries) > 28 THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_BATCH';
    END IF;
    a := moven_editorial.archive_elapsed_calendar();
    FOR r IN SELECT * FROM jsonb_to_recordset(p_entries)
        AS x(media text, date date, id bigint, category text, payload jsonb)
    LOOP
        IF (r.date BETWEEN p_today+8 AND p_today+365) IS NOT TRUE THEN
            RAISE EXCEPTION 'EDITORIAL_INVALID_POSITION';
        END IF;
        SELECT * INTO w FROM moven_editorial.editorial_works
        WHERE media_type=r.media AND tmdb_id=r.id;
        IF NOT FOUND OR w.category IS DISTINCT FROM r.category OR w.release_date > p_today THEN
            RAISE EXCEPTION 'EDITORIAL_STALE_WORK';
        END IF;
        IF (r.payload @> jsonb_build_object('id',r.id,'media_type',r.media,
            'adult',false,'editorialCategory',r.category,
            CASE WHEN r.media='movie' THEN 'release_date' ELSE 'first_air_date' END,w.release_date)
            AND jsonb_typeof(r.payload->'vote_average')='number'
            AND jsonb_typeof(r.payload->'vote_count')='number'
            AND r.payload->>'poster_path' ~ '^/[^/]+$'
            AND r.payload->>'backdrop_path' ~ '^/[^/]+$'
            AND btrim(r.payload->>'original_title') <> ''
        ) IS NOT TRUE THEN
            RAISE EXCEPTION 'EDITORIAL_INVALID_PAYLOAD';
        END IF;
        score := (r.payload->>'vote_average')::numeric;
        votes := (r.payload->>'vote_count')::bigint;
        expected := CASE
            WHEN score BETWEEN 8 AND 10 AND votes >= (CASE WHEN r.media='movie' THEN 3000 ELSE 1500 END) THEN 'E'
            WHEN score BETWEEN 7.5 AND 10 AND votes >= (CASE WHEN r.media='movie' THEN 2000 ELSE 1000 END) THEN 'D'
        END;
        IF expected IS DISTINCT FROM r.category THEN
            RAISE EXCEPTION 'EDITORIAL_REPLAN_REQUIRED';
        END IF;
        IF jsonb_array_length(r.payload #> '{translations,translations}') IS DISTINCT FROM 8 OR
            (SELECT count(DISTINCT t->>'iso_639_1')
             FROM jsonb_array_elements(r.payload #> '{translations,translations}') AS items(t)
             WHERE t->>'iso_639_1' IN ('de','en','es','fr','it','pl','ru','uk')
             AND jsonb_typeof(t #> '{data,overview}')='string'
             AND t #>> '{data,overview}' ~ '[^[:space:]]') <> 8 THEN
            RAISE EXCEPTION 'EDITORIAL_INVALID_TRANSLATIONS';
        END IF;
        IF EXISTS (SELECT FROM moven_editorial.editorial_calendar
                   WHERE date=r.date AND media_type=r.media) THEN
            IF NOT EXISTS (SELECT FROM moven_editorial.editorial_calendar
                 WHERE date=r.date AND media_type=r.media AND tmdb_id=r.id
                 AND category=r.category AND payload=r.payload) THEN
                RAISE EXCEPTION 'EDITORIAL_POSITION_CONFLICT';
            END IF;
            CONTINUE;
        END IF;
        INSERT INTO moven_editorial.editorial_calendar(date,media_type,tmdb_id,category,payload)
        VALUES (r.date,r.media,r.id,r.category,r.payload);
        n := n+1;
    END LOOP;
    IF (SELECT count(*) FROM moven_editorial.editorial_calendar WHERE date=p_today) <> 2
       OR (SELECT count(*) FROM moven_editorial.editorial_calendar
           WHERE date BETWEEN p_today+1 AND p_today+365) <> 730
       OR EXISTS (SELECT FROM moven_editorial.editorial_calendar WHERE date>p_today+365)
       OR EXISTS (SELECT FROM moven_editorial.editorial_calendar WHERE date>p_today
                  GROUP BY media_type HAVING count(*) FILTER (WHERE category='E')
                  <> CASE WHEN media_type='movie' THEN 146 ELSE 201 END) THEN
        RAISE EXCEPTION 'EDITORIAL_INCOMPLETE_OR_UNBALANCED';
    END IF;
    IF p_today <> (clock_timestamp() AT TIME ZONE 'UTC')::date THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_DATE';
    END IF;
    RETURN jsonb_build_object('inserted',n,'archived',a);
END;
$writer$;
REVOKE ALL ON FUNCTION moven_editorial.apply_calendar_extension(date,jsonb)
FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;

CREATE FUNCTION moven_refresh_api.apply_calendar_extension(p_today date, p_entries jsonb)
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $api$
    SELECT moven_editorial.apply_calendar_extension(p_today,p_entries);
$api$;
ALTER FUNCTION moven_refresh_api.apply_calendar_extension(date,jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION moven_refresh_api.apply_calendar_extension(date,jsonb)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION moven_refresh_api.apply_calendar_extension(date,jsonb)
TO moven_editorial_worker;
COMMIT;
