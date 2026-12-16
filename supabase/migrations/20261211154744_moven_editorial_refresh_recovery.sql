BEGIN;

-- Unify weekly scheduling and expired lease accounting.

CREATE OR REPLACE FUNCTION moven_editorial.refresh_claim()
 RETURNS TABLE(claimed_run_id uuid, claimed_lease_token uuid, claimed_scheduled_for timestamp with time zone, claimed_attempt integer)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    s moven_editorial.editorial_refresh_state%ROWTYPE;
    r moven_editorial.editorial_refresh_runs%ROWTYPE;
    next_attempt integer;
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

    RETURN QUERY
    INSERT INTO moven_editorial.editorial_refresh_runs AS n
        (scheduled_for, started_at, heartbeat_at, attempt)
    VALUES
        (s.next_run_at, ts, ts, next_attempt)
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

    PERFORM 1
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

REVOKE ALL ON FUNCTION moven_editorial.refresh_claim() FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;

REVOKE ALL ON FUNCTION moven_editorial.refresh_finish(uuid, uuid, boolean, integer, text) FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;

COMMIT;
