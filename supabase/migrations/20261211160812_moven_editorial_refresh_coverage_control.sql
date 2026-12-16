BEGIN;

CREATE OR REPLACE FUNCTION moven_editorial.refresh_claim()
 RETURNS TABLE(claimed_run_id uuid, claimed_lease_token uuid, claimed_scheduled_for timestamp with time zone, claimed_attempt integer)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    s moven_editorial.editorial_refresh_state%ROWTYPE;
    r moven_editorial.editorial_refresh_runs%ROWTYPE;
    next_attempt integer;
    window_start date;
    window_end date;
    ts timestamptz;
BEGIN
    SELECT * INTO STRICT s
    FROM moven_editorial.editorial_refresh_state
    WHERE singleton
    FOR UPDATE;

    ts := clock_timestamp();

    IF NOT s.enabled OR s.next_run_at IS NULL THEN
        RETURN;
    END IF;

    SELECT * INTO r
    FROM moven_editorial.editorial_refresh_runs
    WHERE status = 'running'
    FOR UPDATE;

    IF FOUND THEN
        ts := clock_timestamp();

        IF r.heartbeat_at > ts - interval '15 minutes' THEN
            RETURN;
        END IF;

        UPDATE moven_editorial.editorial_refresh_runs
        SET status = 'failed',
            finished_at = ts,
            observation_count = (
                SELECT count(*)
                FROM moven_editorial.editorial_refresh_observations o
                WHERE o.run_id = r.run_id
            ),
            error_code = 'LEASE_EXPIRED'
        WHERE run_id = r.run_id;

        IF r.attempt >= 3 THEN
            UPDATE moven_editorial.editorial_refresh_state
            SET next_run_at = CASE
                    WHEN r.scheduled_for + interval '168 hours' > ts
                    THEN r.scheduled_for + interval '168 hours'
                    ELSE ts + interval '168 hours'
                END,
                retry_at = NULL,
                updated_at = ts
            WHERE singleton;
        ELSE
            UPDATE moven_editorial.editorial_refresh_state
            SET retry_at = ts + interval '30 minutes',
                updated_at = ts
            WHERE singleton;
        END IF;

        RETURN;
    END IF;

    IF ts < s.next_run_at
       OR (s.retry_at IS NOT NULL AND ts < s.retry_at)
    THEN
        RETURN;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM moven_editorial.editorial_refresh_runs
        WHERE scheduled_for = s.next_run_at
        AND status = 'succeeded'
    ) THEN
        RAISE EXCEPTION 'Schedule already completed';
    END IF;

    SELECT COALESCE(max(attempt), 0) + 1
    INTO next_attempt
    FROM moven_editorial.editorial_refresh_runs
    WHERE scheduled_for = s.next_run_at;

    IF next_attempt > 3 THEN
        RAISE EXCEPTION 'Retry limit exceeded';
    END IF;

    IF next_attempt > 1 THEN
        SELECT x.scan_start_date, x.scan_end_date
        INTO STRICT window_start, window_end
        FROM moven_editorial.editorial_refresh_runs x
        WHERE x.scheduled_for = s.next_run_at
        AND x.attempt = 1;

        IF window_start IS NULL OR window_end IS NULL THEN
            RAISE EXCEPTION 'Missing retry scan window';
        END IF;
    ELSE
        SELECT w.scan_start_date, w.scan_end_date
        INTO window_start, window_end
        FROM moven_editorial.refresh_scan_window(
            s.covered_through, ts
        ) w;

        IF NOT FOUND THEN
            UPDATE moven_editorial.editorial_refresh_state
            SET next_run_at = ts + interval '168 hours',
                retry_at = NULL,
                updated_at = ts
            WHERE singleton;

            RETURN;
        END IF;
    END IF;

    RETURN QUERY
    INSERT INTO moven_editorial.editorial_refresh_runs AS n
        (scheduled_for, started_at, heartbeat_at, attempt,
         scan_start_date, scan_end_date)
    VALUES
        (s.next_run_at, ts, ts, next_attempt,
         window_start, window_end)
    RETURNING
        n.run_id,
        n.lease_token,
        n.scheduled_for,
        n.attempt;
END;
$function$;

CREATE OR REPLACE FUNCTION moven_editorial.refresh_finish(p_run_id uuid, p_lease_token uuid, p_success boolean, p_request_count integer, p_error_code text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    r moven_editorial.editorial_refresh_runs%ROWTYPE;
    observations integer;
    previous_coverage date;
    ts timestamptz;
BEGIN
    IF p_success IS NULL
       OR p_request_count IS NULL
       OR p_request_count < 0
    THEN
        RAISE EXCEPTION 'Invalid completion parameters';
    END IF;

    IF p_success AND p_error_code IS NOT NULL THEN
        RAISE EXCEPTION 'Unexpected success error code';
    END IF;

    IF NOT p_success AND (
        p_error_code IS NULL
        OR p_error_code !~ '^[A-Z0-9_]{1,64}$'
    ) THEN
        RAISE EXCEPTION 'Invalid error code';
    END IF;

    SELECT covered_through
    INTO STRICT previous_coverage
    FROM moven_editorial.editorial_refresh_state
    WHERE singleton
    FOR UPDATE;

    SELECT * INTO r
    FROM moven_editorial.editorial_refresh_runs
    WHERE run_id = p_run_id
    AND lease_token = p_lease_token
    AND status = 'running'
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    ts := clock_timestamp();

    IF r.heartbeat_at <= ts - interval '15 minutes' THEN
        RETURN false;
    END IF;

    IF p_success THEN
        IF r.scan_start_date IS NULL
           OR r.scan_end_date IS NULL
           OR r.scan_end_date >=
               (ts AT TIME ZONE 'UTC')::date
           OR (
               previous_coverage IS NOT NULL
               AND r.scan_start_date <> previous_coverage + 1
           )
        THEN
            RAISE EXCEPTION 'INVALID_COVERAGE_COMPLETION'
                USING ERRCODE = '22023';
        END IF;
    END IF;

    SELECT count(*) INTO observations
    FROM moven_editorial.editorial_refresh_observations
    WHERE run_id = p_run_id;

    UPDATE moven_editorial.editorial_refresh_runs
    SET status = CASE
            WHEN p_success THEN 'succeeded'
            ELSE 'failed'
        END,
        finished_at = ts,
        request_count = p_request_count,
        observation_count = observations,
        error_code = p_error_code
    WHERE run_id = p_run_id;

    IF p_success OR r.attempt >= 3 THEN
        UPDATE moven_editorial.editorial_refresh_state
        SET next_run_at = CASE
                    WHEN r.scheduled_for + interval '168 hours' > ts
                    THEN r.scheduled_for + interval '168 hours'
                    ELSE ts + interval '168 hours'
                END,
            retry_at = NULL,
            covered_through = CASE
                WHEN p_success THEN r.scan_end_date
                ELSE covered_through
            END,
            last_success_at = CASE
                WHEN p_success THEN ts
                ELSE last_success_at
            END,
            updated_at = ts
        WHERE singleton;
    ELSE
        UPDATE moven_editorial.editorial_refresh_state
        SET retry_at = ts + interval '30 minutes',
            updated_at = ts
        WHERE singleton;
    END IF;

    RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION moven_editorial.refresh_finish_with_retry(p_run_id uuid, p_lease_token uuid, p_success boolean, p_request_count integer, p_error_code text, p_retry_after_seconds bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    r moven_editorial.editorial_refresh_runs%ROWTYPE;
    observations integer;
    previous_coverage date;
    ts timestamptz;
    retry_deadline timestamptz;
BEGIN
    IF p_success IS NULL
       OR p_request_count IS NULL
       OR p_request_count < 0
    THEN
        RAISE EXCEPTION 'Invalid completion parameters';
    END IF;

    IF p_retry_after_seconds IS NOT NULL AND (
        p_retry_after_seconds < 0
        OR p_retry_after_seconds > 9007199254740991
        OR p_success
    ) THEN
        RAISE EXCEPTION 'Invalid Retry-After';
    END IF;

    IF p_success AND p_error_code IS NOT NULL THEN
        RAISE EXCEPTION 'Unexpected success error code';
    END IF;

    IF NOT p_success AND (
        p_error_code IS NULL
        OR p_error_code !~ '^[A-Z0-9_]{1,64}$'
    ) THEN
        RAISE EXCEPTION 'Invalid error code';
    END IF;

    SELECT covered_through
    INTO STRICT previous_coverage
    FROM moven_editorial.editorial_refresh_state
    WHERE singleton
    FOR UPDATE;

    SELECT * INTO r
    FROM moven_editorial.editorial_refresh_runs
    WHERE run_id = p_run_id
    AND lease_token = p_lease_token
    AND status = 'running'
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    ts := clock_timestamp();

    IF r.heartbeat_at <= ts - interval '15 minutes' THEN
        RETURN false;
    END IF;

    retry_deadline := ts + interval '30 minutes';

    IF p_retry_after_seconds IS NOT NULL THEN
        IF p_retry_after_seconds > 3153600000 THEN
            retry_deadline := 'infinity'::timestamptz;
        ELSE
            retry_deadline := GREATEST(
                retry_deadline,
                ts + make_interval(
                    secs => p_retry_after_seconds::double precision
                )
            );
        END IF;
    END IF;

    IF p_success THEN
        IF r.scan_start_date IS NULL
           OR r.scan_end_date IS NULL
           OR r.scan_end_date >=
               (ts AT TIME ZONE 'UTC')::date
           OR (
               previous_coverage IS NOT NULL
               AND r.scan_start_date <> previous_coverage + 1
           )
        THEN
            RAISE EXCEPTION 'INVALID_COVERAGE_COMPLETION'
                USING ERRCODE = '22023';
        END IF;
    END IF;

    SELECT count(*) INTO observations
    FROM moven_editorial.editorial_refresh_observations
    WHERE run_id = p_run_id;

    UPDATE moven_editorial.editorial_refresh_runs
    SET status = CASE
            WHEN p_success THEN 'succeeded'
            ELSE 'failed'
        END,
        finished_at = ts,
        request_count = p_request_count,
        observation_count = observations,
        error_code = p_error_code
    WHERE run_id = p_run_id;

    IF p_success OR r.attempt >= 3 THEN
        UPDATE moven_editorial.editorial_refresh_state
        SET next_run_at = GREATEST(CASE
                    WHEN r.scheduled_for + interval '168 hours' > ts
                    THEN r.scheduled_for + interval '168 hours'
                    ELSE ts + interval '168 hours'
                END,
                CASE
                    WHEN p_success THEN ts
                    ELSE retry_deadline
                END
            ),
            retry_at = NULL,
            covered_through = CASE
                WHEN p_success THEN r.scan_end_date
                ELSE covered_through
            END,
            last_success_at = CASE
                WHEN p_success THEN ts
                ELSE last_success_at
            END,
            updated_at = ts
        WHERE singleton;
    ELSE
        UPDATE moven_editorial.editorial_refresh_state
        SET retry_at = retry_deadline,
            updated_at = ts
        WHERE singleton;
    END IF;

    RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION moven_editorial.refresh_claim()
FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;
REVOKE ALL ON FUNCTION moven_editorial.refresh_finish(uuid,uuid,boolean,integer,text)
FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;
REVOKE ALL ON FUNCTION moven_editorial.refresh_finish_with_retry(uuid,uuid,boolean,integer,text,bigint)
FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;


CREATE FUNCTION moven_refresh_api.scan_window(
    p_run_id uuid,
    p_lease_token uuid
)
RETURNS TABLE (
    scan_start_date date,
    scan_end_date date
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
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

    RETURN QUERY
        SELECT r.scan_start_date, r.scan_end_date;
END;
$function$;

REVOKE ALL ON FUNCTION
    moven_refresh_api.scan_window(uuid,uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    moven_refresh_api.scan_window(uuid,uuid)
TO moven_editorial_worker;

COMMIT;
