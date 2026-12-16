BEGIN;
-- Short-lived optimistic token. Valid within this database only.
CREATE FUNCTION moven_editorial.calendar_token() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
 SELECT md5(jsonb_build_array(
    (SELECT jsonb_agg(jsonb_build_array(media_type,tmdb_id,xmin::text) ORDER BY media_type,tmdb_id)
       FROM moven_editorial.editorial_works),
    (SELECT jsonb_agg(jsonb_build_array(date,media_type,xmin::text) ORDER BY date,media_type)
       FROM moven_editorial.editorial_calendar),
    (SELECT jsonb_agg(jsonb_build_array(date,media_type,xmin::text) ORDER BY date,media_type)
       FROM moven_editorial.editorial_history)
 )::text);
$$;
REVOKE ALL ON FUNCTION moven_editorial.calendar_token()
 FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;

CREATE FUNCTION moven_refresh_api.calendar_inputs() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 WITH ref AS (SELECT (statement_timestamp() AT TIME ZONE 'UTC')::date AS d)
 SELECT jsonb_build_object(
   'today',d, 'revision',moven_editorial.calendar_token(),
   'candidates',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'media',media_type,'id',tmdb_id,'category',category,'rating',rating,'votes',votes,
      'release',release_date,'genres',payload->'genres','countries',payload->'countries'
   ) ORDER BY media_type,tmdb_id) FROM moven_editorial.editorial_works),'[]'::jsonb),
   'calendar',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'media',media_type,'id',tmdb_id,'date',date,'category',category
   ) ORDER BY date,media_type) FROM moven_editorial.editorial_calendar),'[]'::jsonb),
   'history',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'media',media_type,'id',tmdb_id,'date',date
   ) ORDER BY date,media_type) FROM moven_editorial.editorial_history WHERE date >= d-365),'[]'::jsonb)
 ) FROM ref;
$$;

CREATE FUNCTION moven_refresh_api.calendar_details(p_keys jsonb, p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
 IF jsonb_typeof(p_keys) IS DISTINCT FROM 'array' OR jsonb_array_length(p_keys)>28 THEN
    RAISE EXCEPTION 'EDITORIAL_INVALID_KEYS';
 END IF;
 IF p_token IS DISTINCT FROM moven_editorial.calendar_token() THEN
    RAISE EXCEPTION 'EDITORIAL_STALE_INPUT';
 END IF;
 RETURN (SELECT COALESCE(jsonb_agg(w.payload || jsonb_build_object(
    'media',w.media_type,'id',w.tmdb_id,'release',w.release_date,'rating',w.rating,
    'votes',w.votes,'category',w.category)), '[]'::jsonb)
 FROM jsonb_to_recordset(p_keys) AS k(media text,id bigint)
 JOIN moven_editorial.editorial_works w ON w.media_type=k.media AND w.tmdb_id=k.id);
END;
$$;

CREATE FUNCTION moven_refresh_api.commit_calendar(p_today date,p_entries jsonb,p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
 IF NOT pg_try_advisory_xact_lock(714209,7) THEN RAISE EXCEPTION 'EDITORIAL_EXTENSION_BUSY'; END IF;
 LOCK TABLE moven_editorial.editorial_calendar,moven_editorial.editorial_history
   IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 LOCK TABLE moven_editorial.editorial_works IN SHARE MODE NOWAIT;
 IF p_token IS DISTINCT FROM moven_editorial.calendar_token() THEN
    RAISE EXCEPTION 'EDITORIAL_STALE_INPUT';
 END IF;
 RETURN moven_editorial.apply_calendar_extension(p_today,p_entries);
END;
$$;
ALTER FUNCTION moven_refresh_api.calendar_inputs() OWNER TO postgres;
ALTER FUNCTION moven_refresh_api.calendar_details(jsonb,text) OWNER TO postgres;
ALTER FUNCTION moven_refresh_api.commit_calendar(date,jsonb,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION moven_refresh_api.calendar_inputs(),
 moven_refresh_api.calendar_details(jsonb,text), moven_refresh_api.commit_calendar(date,jsonb,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION moven_refresh_api.calendar_inputs(),
 moven_refresh_api.calendar_details(jsonb,text), moven_refresh_api.commit_calendar(date,jsonb,text)
 TO moven_editorial_worker;
-- The worker must not be able to bypass the revision check.
REVOKE EXECUTE ON FUNCTION moven_refresh_api.apply_calendar_extension(date,jsonb)
 FROM moven_editorial_worker;
COMMIT;
