BEGIN;

CREATE ROLE moven_editorial_worker
    NOLOGIN
    NOSUPERUSER
    NOCREATEDB
    NOCREATEROLE
    NOINHERIT
    NOREPLICATION
    NOBYPASSRLS;

CREATE SCHEMA moven_refresh_api
    AUTHORIZATION postgres;

REVOKE ALL ON SCHEMA moven_refresh_api
FROM PUBLIC, anon, authenticated, service_role;

GRANT USAGE ON SCHEMA moven_refresh_api
TO moven_editorial_worker;

CREATE FUNCTION moven_refresh_api.claim()
RETURNS TABLE(
    claimed_run_id uuid,
    claimed_lease_token uuid,
    claimed_scheduled_for timestamptz,
    claimed_attempt integer
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
    SELECT *
    FROM moven_editorial.refresh_claim();
$function$;

CREATE FUNCTION moven_refresh_api.heartbeat(
    p_run_id uuid,
    p_lease_token uuid
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
    SELECT moven_editorial.refresh_heartbeat(
        p_run_id,
        p_lease_token
    );
$function$;

CREATE FUNCTION moven_refresh_api.catalog(
    p_run_id uuid,
    p_lease_token uuid
)
RETURNS TABLE(
    media_type text,
    tmdb_id bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    active_run
        moven_editorial.editorial_refresh_runs%ROWTYPE;
BEGIN
    SELECT *
    INTO active_run
    FROM moven_editorial.editorial_refresh_runs r
    WHERE r.run_id = p_run_id
    AND r.lease_token = p_lease_token
    AND r.status = 'running'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'LEASE_LOST'
            USING ERRCODE = '42501';
    END IF;

    IF active_run.heartbeat_at <=
        clock_timestamp() - interval '15 minutes'
    THEN
        RAISE EXCEPTION 'LEASE_LOST'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
        SELECT w.media_type, w.tmdb_id
        FROM moven_editorial.editorial_works w
        ORDER BY w.media_type, w.tmdb_id;
END;
$function$;

CREATE FUNCTION moven_refresh_api.record_observation(
    p_run_id uuid,
    p_lease_token uuid,
    p_media_type text,
    p_tmdb_id bigint,
    p_rating numeric,
    p_votes bigint,
    p_release_date date,
    p_payload jsonb
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
    SELECT moven_editorial.refresh_record_observation(
        p_run_id,
        p_lease_token,
        p_media_type,
        p_tmdb_id,
        p_rating,
        p_votes,
        p_release_date,
        p_payload
    );
$function$;

CREATE FUNCTION moven_refresh_api.finish(
    p_run_id uuid,
    p_lease_token uuid,
    p_success boolean,
    p_request_count integer,
    p_error_code text
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
    SELECT moven_editorial.refresh_finish(
        p_run_id,
        p_lease_token,
        p_success,
        p_request_count,
        p_error_code
    );
$function$;

ALTER FUNCTION moven_refresh_api.claim()
OWNER TO postgres;

ALTER FUNCTION moven_refresh_api.heartbeat(
    uuid, uuid
)
OWNER TO postgres;

ALTER FUNCTION moven_refresh_api.catalog(
    uuid, uuid
)
OWNER TO postgres;

ALTER FUNCTION moven_refresh_api.record_observation(
    uuid, uuid, text, bigint,
    numeric, bigint, date, jsonb
)
OWNER TO postgres;

ALTER FUNCTION moven_refresh_api.finish(
    uuid, uuid, boolean, integer, text
)
OWNER TO postgres;

REVOKE ALL ON ALL FUNCTIONS
IN SCHEMA moven_refresh_api
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    moven_refresh_api.claim()
TO moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
    moven_refresh_api.heartbeat(uuid, uuid)
TO moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
    moven_refresh_api.catalog(uuid, uuid)
TO moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
    moven_refresh_api.record_observation(
        uuid, uuid, text, bigint,
        numeric, bigint, date, jsonb
    )
TO moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
    moven_refresh_api.finish(
        uuid, uuid, boolean, integer, text
    )
TO moven_editorial_worker;

REVOKE ALL ON SCHEMA moven_editorial
FROM moven_editorial_worker;

REVOKE ALL ON ALL TABLES
IN SCHEMA moven_editorial
FROM moven_editorial_worker;

REVOKE ALL ON ALL FUNCTIONS
IN SCHEMA moven_editorial
FROM moven_editorial_worker;

COMMIT;
