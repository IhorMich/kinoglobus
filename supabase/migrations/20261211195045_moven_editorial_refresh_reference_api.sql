BEGIN;

CREATE OR REPLACE FUNCTION moven_refresh_api.scan_plan_with_reference(p_run_id uuid, p_lease_token uuid)
 RETURNS TABLE(scan_start_date date, scan_end_date date, refresh_mode text, reference_day date)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    r moven_editorial.editorial_refresh_runs%ROWTYPE;
BEGIN
    SELECT * INTO r
    FROM moven_editorial.editorial_refresh_runs
    WHERE run_id = p_run_id
    AND lease_token = p_lease_token
    AND status = 'running'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'LEASE_LOST'
            USING ERRCODE = '42501';
    END IF;

    IF r.heartbeat_at <=
       clock_timestamp() - interval '15 minutes'
    THEN
        RAISE EXCEPTION 'LEASE_LOST'
            USING ERRCODE = '42501';
    END IF;

    IF r.scan_start_date IS NULL
       OR r.scan_end_date IS NULL
    THEN
        RAISE EXCEPTION 'MISSING_SCAN_WINDOW'
            USING ERRCODE = '22023';
    END IF;

    IF r.refresh_mode IS NULL
       OR r.refresh_mode NOT IN (
           'incremental', 'recovery'
       )
    THEN
        RAISE EXCEPTION 'INVALID_REFRESH_MODE'
            USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
        SELECT r.scan_start_date,
               r.scan_end_date,
               r.refresh_mode,
               (r.started_at AT TIME ZONE 'UTC')::date;
END;
$function$;

ALTER FUNCTION moven_refresh_api.scan_plan_with_reference(uuid,uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION moven_refresh_api.scan_plan_with_reference(uuid,uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION moven_refresh_api.scan_plan_with_reference(uuid,uuid)
TO moven_editorial_worker;

COMMENT ON FUNCTION moven_refresh_api.scan_plan_with_reference(uuid,uuid) IS
'Protected refresh plan with immutable per-attempt UTC reference day derived from started_at.';

COMMIT;
