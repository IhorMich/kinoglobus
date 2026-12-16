BEGIN;

CREATE OR REPLACE FUNCTION moven_editorial.rating_pool()
 RETURNS TABLE(media_type text, tmdb_id bigint, rating numeric, votes bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 WITH events AS (
 SELECT o.media_type,o.tmdb_id,o.rating,o.votes,r.finished_at,r.run_id,false AS unavailable
 FROM moven_editorial.editorial_refresh_observations o JOIN moven_editorial.editorial_refresh_runs r USING(run_id)
 WHERE r.status='succeeded'
 UNION ALL
 SELECT u.media_type,u.tmdb_id,NULL::numeric,NULL::bigint,r.finished_at,r.run_id,true
 FROM moven_editorial.editorial_refresh_unavailable u JOIN moven_editorial.editorial_refresh_runs r USING(run_id)
 WHERE r.status='succeeded'
 ), latest AS (
 SELECT DISTINCT ON (e.media_type,e.tmdb_id) e.* FROM events e
 ORDER BY e.media_type,e.tmdb_id,e.finished_at DESC,e.run_id DESC,e.unavailable DESC
 )
 SELECT w.media_type,w.tmdb_id,l.rating,l.votes
 FROM moven_editorial.editorial_works w JOIN latest l USING(media_type,tmdb_id)
 WHERE NOT l.unavailable
 AND moven_editorial.active_category(
     w.media_type,l.rating,l.votes
 ) IS NOT NULL;
$function$;

CREATE OR REPLACE FUNCTION moven_editorial.apply_calendar_extension(p_today date, p_entries jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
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
        IF NOT FOUND OR w.release_date > p_today THEN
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
        expected := moven_editorial.active_category(
            r.media,score,votes
        );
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
                  <> moven_editorial.policy_quota(media_type,'E')) THEN
        RAISE EXCEPTION 'EDITORIAL_INCOMPLETE_OR_UNBALANCED';
    END IF;
    IF p_today <> (clock_timestamp() AT TIME ZONE 'UTC')::date THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_DATE';
    END IF;
    RETURN jsonb_build_object('inserted',n,'archived',a);
END;
$function$;

CREATE OR REPLACE FUNCTION moven_refresh_api.calendar_inputs()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 WITH ref AS (SELECT (statement_timestamp() AT TIME ZONE 'UTC')::date AS d)
 SELECT jsonb_build_object(
   'today',d, 'revision',moven_editorial.calendar_token(),
    'policy',moven_editorial.active_policy(),
   'candidates',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'media',media_type,'id',tmdb_id,'category',moven_editorial.active_category(
        w.media_type,p.rating,p.votes
    ),'rating',p.rating,'votes',p.votes,
      'release',release_date,'genres',payload->'genres','countries',payload->'countries'
   ) ORDER BY media_type,tmdb_id) FROM moven_editorial.editorial_works w JOIN moven_editorial.rating_pool() p USING(media_type,tmdb_id)),'[]'::jsonb),
   'calendar',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'media',media_type,'id',tmdb_id,'date',date,'category',category
   ) ORDER BY date,media_type) FROM moven_editorial.editorial_calendar),'[]'::jsonb),
   'history',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'media',media_type,'id',tmdb_id,'date',date
   ) ORDER BY date,media_type) FROM moven_editorial.editorial_history WHERE date >= d-365),'[]'::jsonb)
 ) FROM ref;
$function$;

CREATE OR REPLACE FUNCTION moven_refresh_api.calendar_details(p_keys jsonb, p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF jsonb_typeof(p_keys) IS DISTINCT FROM 'array' OR jsonb_array_length(p_keys)>28 THEN
    RAISE EXCEPTION 'EDITORIAL_INVALID_KEYS';
 END IF;
 IF p_token IS DISTINCT FROM moven_editorial.calendar_token() THEN
    RAISE EXCEPTION 'EDITORIAL_STALE_INPUT';
 END IF;
 RETURN (SELECT COALESCE(jsonb_agg(w.payload || jsonb_build_object(
    'media',w.media_type,'id',w.tmdb_id,'release',w.release_date,'rating',p.rating,
    'votes',p.votes,'category',
    moven_editorial.active_category(
        w.media_type,p.rating,p.votes
    ))), '[]'::jsonb)
 FROM jsonb_to_recordset(p_keys) AS k(media text,id bigint)
 JOIN moven_editorial.editorial_works w ON w.media_type=k.media AND w.tmdb_id=k.id JOIN moven_editorial.rating_pool() p ON p.media_type=w.media_type AND p.tmdb_id=w.tmdb_id);
END;
$function$;

CREATE OR REPLACE FUNCTION moven_refresh_api.commit_calendar(p_today date, p_entries jsonb, p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
    r record;
    current_row moven_editorial.editorial_calendar%ROWTYPE;
    n integer := 0;
    outcome jsonb;
BEGIN
    IF NOT pg_try_advisory_xact_lock(714209,7) THEN RAISE EXCEPTION 'EDITORIAL_EXTENSION_BUSY'; END IF;
    LOCK TABLE moven_editorial.editorial_calendar,moven_editorial.editorial_history
       IN SHARE ROW EXCLUSIVE MODE NOWAIT;
    LOCK TABLE moven_editorial.editorial_works,moven_editorial.editorial_refresh_runs,moven_editorial.editorial_refresh_observations,moven_editorial.editorial_refresh_unavailable IN SHARE MODE NOWAIT;
    IF p_token IS DISTINCT FROM moven_editorial.calendar_token() THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_INPUT';
    END IF;
    IF p_today IS DISTINCT FROM (clock_timestamp() AT TIME ZONE 'UTC')::date THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_DATE';
    END IF;
    IF jsonb_typeof(p_entries) IS DISTINCT FROM 'array' OR jsonb_array_length(p_entries)>28 THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_BATCH';
    END IF;
    IF EXISTS (SELECT FROM jsonb_to_recordset(p_entries) AS x(media text,date date,id bigint)
               GROUP BY media,date HAVING count(*)>1) THEN
        RAISE EXCEPTION 'EDITORIAL_DUPLICATE_POSITION';
    END IF;
    IF EXISTS (SELECT FROM jsonb_to_recordset(p_entries) x(media text,id bigint)
       WHERE NOT EXISTS (
        SELECT FROM moven_editorial.rating_pool() p
        WHERE p.media_type=x.media AND p.tmdb_id=x.id
    ))
       THEN RAISE EXCEPTION 'EDITORIAL_RATING_REVIEW'; END IF;
    FOR r IN SELECT * FROM jsonb_to_recordset(p_entries)
        AS x(media text,date date,id bigint,category text,payload jsonb,
             "previousId" bigint,"scanStart" date,"scanEnd" date)
        WHERE x."previousId" IS NOT NULL
    LOOP
        IF (r.date BETWEEN p_today+8 AND p_today+365) IS NOT TRUE THEN
            RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED';
        END IF;
        SELECT * INTO current_row FROM moven_editorial.editorial_calendar
        WHERE media_type=r.media AND date=r.date;
        IF NOT FOUND OR current_row.tmdb_id IS DISTINCT FROM r."previousId"
           OR current_row.category IS DISTINCT FROM r.category THEN
            RAISE EXCEPTION 'EDITORIAL_REPLACEMENT_CONFLICT';
        END IF;
        IF NOT EXISTS (
            SELECT FROM moven_editorial.editorial_works incoming
            JOIN moven_editorial.editorial_works prior ON prior.media_type=incoming.media_type
            WHERE incoming.media_type=r.media AND incoming.tmdb_id=r.id AND prior.tmdb_id=r."previousId"
              AND EXISTS (
        SELECT FROM moven_editorial.rating_pool() rp
        WHERE rp.media_type=incoming.media_type
          AND rp.tmdb_id=incoming.tmdb_id
          AND moven_editorial.active_category(
              rp.media_type,rp.rating,rp.votes
          )=r.category
    )
              AND r."scanStart"<=r."scanEnd" AND r."scanEnd"<=p_today
              AND incoming.release_date BETWEEN r."scanStart" AND r."scanEnd"
              AND prior.release_date<r."scanStart"
              AND incoming.release_date BETWEEN p_today-7 AND p_today-1
              AND prior.release_date<p_today-7
        ) OR EXISTS (
            SELECT FROM moven_editorial.editorial_calendar c
            WHERE c.media_type=r.media AND c.tmdb_id=r.id AND c.date>=p_today
        ) OR EXISTS (
            SELECT FROM jsonb_to_recordset(p_entries) AS b(media text,id bigint)
            WHERE b.media=r.media AND b.id=r."previousId"
        ) THEN
            RAISE EXCEPTION 'EDITORIAL_INVALID_PRIORITY';
        END IF;
        INSERT INTO moven_editorial.calendar_replacements
            (position_date,media_type,category,previous_id,replacement_id,previous_payload,replacement_payload,source_revision)
        VALUES (r.date,r.media,r.category,r."previousId",r.id,current_row.payload,r.payload,p_token);
        DELETE FROM moven_editorial.editorial_calendar WHERE date=r.date AND media_type=r.media;
        n:=n+1;
    END LOOP;
    -- The existing writer rechecks identity, localized payloads, repeats, date protection and quotas.
    outcome:=moven_editorial.apply_calendar_extension(p_today,p_entries);
    RETURN outcome || jsonb_build_object('replaced',n);
END;
$function$;

COMMIT;
