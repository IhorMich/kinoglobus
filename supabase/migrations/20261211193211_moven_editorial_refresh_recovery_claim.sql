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
    selected_mode text;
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
        SELECT x.scan_start_date, x.scan_end_date,
               x.refresh_mode
        INTO STRICT window_start, window_end,
                    selected_mode
        FROM moven_editorial.editorial_refresh_runs x
        WHERE x.scheduled_for = s.next_run_at
        AND x.attempt = 1;

        IF window_start IS NULL OR window_end IS NULL
           OR selected_mode IS NULL
        THEN
            RAISE EXCEPTION 'Missing retry scan window';
        END IF;

        IF window_start <
            (ts AT TIME ZONE 'UTC')::date - 13
        THEN
            selected_mode := 'recovery';
        END IF;
    ELSE
        SELECT w.scan_start_date, w.scan_end_date,
               w.refresh_mode
        INTO window_start, window_end, selected_mode
        FROM moven_editorial.refresh_plan_window(
            s.covered_through,
            s.reconciled_through,
            ts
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
         scan_start_date, scan_end_date,
         refresh_mode)
    VALUES
        (s.next_run_at, ts, ts, next_attempt,
         window_start, window_end, selected_mode)
    RETURNING
        n.run_id,
        n.lease_token,
        n.scheduled_for,
        n.attempt;
END;
$function$;

COMMIT;
