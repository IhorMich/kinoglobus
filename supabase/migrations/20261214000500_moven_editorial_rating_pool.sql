BEGIN;
CREATE FUNCTION moven_editorial.rating_pool()
RETURNS TABLE(media_type text, tmdb_id bigint, rating numeric, votes bigint)
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $pool$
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
 WHERE NOT l.unavailable AND w.category=CASE
 WHEN l.rating>=8 AND l.votes>=CASE WHEN w.media_type='movie' THEN 3000 ELSE 1500 END THEN 'E'
 WHEN l.rating>=7.5 AND l.votes>=CASE WHEN w.media_type='movie' THEN 2000 ELSE 1000 END THEN 'D' END;
$pool$;
REVOKE ALL ON FUNCTION moven_editorial.rating_pool() FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;
CREATE OR REPLACE FUNCTION moven_editorial.calendar_token() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
 SELECT md5(jsonb_build_array(
 (SELECT jsonb_agg(jsonb_build_array(media_type,tmdb_id,rating,votes) ORDER BY media_type,tmdb_id)
 FROM moven_editorial.rating_pool()),
    (SELECT jsonb_agg(jsonb_build_array(media_type,tmdb_id,xmin::text) ORDER BY media_type,tmdb_id)
       FROM moven_editorial.editorial_works),
    (SELECT jsonb_agg(jsonb_build_array(date,media_type,xmin::text) ORDER BY date,media_type)
       FROM moven_editorial.editorial_calendar),
    (SELECT jsonb_agg(jsonb_build_array(date,media_type,xmin::text) ORDER BY date,media_type)
       FROM moven_editorial.editorial_history)
 )::text);
$$;
CREATE OR REPLACE FUNCTION moven_refresh_api.calendar_inputs() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 WITH ref AS (SELECT (statement_timestamp() AT TIME ZONE 'UTC')::date AS d)
 SELECT jsonb_build_object(
   'today',d, 'revision',moven_editorial.calendar_token(),
   'candidates',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'media',media_type,'id',tmdb_id,'category',category,'rating',p.rating,'votes',p.votes,
      'release',release_date,'genres',payload->'genres','countries',payload->'countries'
   ) ORDER BY media_type,tmdb_id) FROM moven_editorial.editorial_works w JOIN moven_editorial.rating_pool() p USING(media_type,tmdb_id)),'[]'::jsonb),
   'calendar',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'media',media_type,'id',tmdb_id,'date',date,'category',category
   ) ORDER BY date,media_type) FROM moven_editorial.editorial_calendar),'[]'::jsonb),
   'history',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'media',media_type,'id',tmdb_id,'date',date
   ) ORDER BY date,media_type) FROM moven_editorial.editorial_history WHERE date >= d-365),'[]'::jsonb)
 ) FROM ref;
$$;
CREATE OR REPLACE FUNCTION moven_refresh_api.calendar_details(p_keys jsonb, p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
 IF jsonb_typeof(p_keys) IS DISTINCT FROM 'array' OR jsonb_array_length(p_keys)>28 THEN
    RAISE EXCEPTION 'EDITORIAL_INVALID_KEYS';
 END IF;
 IF p_token IS DISTINCT FROM moven_editorial.calendar_token() THEN
    RAISE EXCEPTION 'EDITORIAL_STALE_INPUT';
 END IF;
 RETURN (SELECT COALESCE(jsonb_agg(w.payload || jsonb_build_object(
    'media',w.media_type,'id',w.tmdb_id,'release',w.release_date,'rating',p.rating,
    'votes',p.votes,'category',w.category)), '[]'::jsonb)
 FROM jsonb_to_recordset(p_keys) AS k(media text,id bigint)
 JOIN moven_editorial.editorial_works w ON w.media_type=k.media AND w.tmdb_id=k.id JOIN moven_editorial.rating_pool() p ON p.media_type=w.media_type AND p.tmdb_id=w.tmdb_id);
END;
$$;
CREATE OR REPLACE FUNCTION moven_refresh_api.commit_calendar(p_today date,p_entries jsonb,p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
       WHERE NOT EXISTS (SELECT FROM moven_editorial.rating_pool() p WHERE p.media_type=x.media AND p.tmdb_id=x.id))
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
              AND incoming.category=r.category AND prior.category=r.category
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
$$;
COMMIT;
