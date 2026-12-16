BEGIN;

-- Advisory readiness check only.
-- The authoritative claim remains refresh_claim().
-- No state changes, HTTP requests or cron jobs.

CREATE FUNCTION moven_editorial.refresh_dispatch_due()
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    s moven_editorial.editorial_refresh_state%ROWTYPE;
    r moven_editorial.editorial_refresh_runs%ROWTYPE;
    ts timestamptz;
BEGIN
    SELECT * INTO STRICT s
    FROM moven_editorial.editorial_refresh_state
    WHERE singleton;

    IF NOT s.enabled OR s.next_run_at IS NULL THEN
        RETURN false;
    END IF;

    SELECT * INTO r
    FROM moven_editorial.editorial_refresh_runs
    WHERE status = 'running';

    ts := clock_timestamp();

    IF FOUND THEN
        RETURN r.heartbeat_at <=
            ts - interval '15 minutes';
    END IF;

    IF ts < s.next_run_at
       OR (s.retry_at IS NOT NULL
           AND ts < s.retry_at)
    THEN
        RETURN false;
    END IF;

    RETURN true;
END;
$function$;

ALTER FUNCTION moven_editorial.refresh_dispatch_due()
OWNER TO postgres;

REVOKE ALL ON FUNCTION
    moven_editorial.refresh_dispatch_due()
FROM PUBLIC, anon, authenticated,
     service_role, moven_editorial_worker;

COMMENT ON FUNCTION
    moven_editorial.refresh_dispatch_due()
IS 'Advisory administrative readiness check.
Does not claim a run or dispatch HTTP requests.
refresh_claim remains authoritative.';

COMMIT;
