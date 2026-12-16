BEGIN;

CREATE OR REPLACE FUNCTION moven_editorial.refresh_finish(p_run_id uuid, p_lease_token uuid, p_success boolean, p_request_count integer, p_error_code text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    r moven_editorial.editorial_refresh_runs%ROWTYPE;
    observations integer;
    previous_coverage date;
    previous_reconciliation date;
    effective_coverage date;
    unavailable_end date;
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

    SELECT covered_through, reconciled_through
    INTO STRICT previous_coverage,
                previous_reconciliation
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

    effective_coverage := GREATEST(
        previous_coverage,
        previous_reconciliation
    );

    IF p_success THEN
        IF r.scan_start_date IS NULL
           OR r.scan_end_date IS NULL
           OR r.scan_end_date >=
               (ts AT TIME ZONE 'UTC')::date
           OR (
               effective_coverage IS NOT NULL
               AND r.scan_start_date <> effective_coverage + 1
           )
        THEN
            RAISE EXCEPTION 'INVALID_COVERAGE_COMPLETION'
                USING ERRCODE = '22023';
        END IF;
    END IF;

    IF p_success THEN
        IF r.refresh_mode = 'incremental'
           AND r.scan_start_date <
               (ts AT TIME ZONE 'UTC')::date - 13
        THEN
            RAISE EXCEPTION 'INCREMENTAL_WINDOW_EXPIRED'
                USING ERRCODE = '22023';
        END IF;

        IF r.refresh_mode = 'recovery' THEN
            IF (r.started_at AT TIME ZONE 'UTC')::date
               <> (ts AT TIME ZONE 'UTC')::date
            THEN
                RAISE EXCEPTION 'RECOVERY_REFERENCE_DAY_EXPIRED'
                    USING ERRCODE = '22023';
            END IF;

            unavailable_end := LEAST(
                r.scan_end_date,
                (r.started_at AT TIME ZONE 'UTC')::date - 14
            );

            IF unavailable_end < r.scan_start_date THEN
                RAISE EXCEPTION 'INVALID_RECOVERY_WINDOW'
                    USING ERRCODE = '22023';
            END IF;

            INSERT INTO moven_editorial.editorial_refresh_gaps
                (run_id, gap_start_date, gap_end_date)
            VALUES (
                r.run_id,
                r.scan_start_date,
                unavailable_end
            );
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
                WHEN p_success
                     AND r.refresh_mode = 'incremental'
                     AND previous_reconciliation IS NULL
                    THEN r.scan_end_date
                ELSE covered_through
            END,
            reconciled_through = CASE
                WHEN p_success
                     AND (
                         r.refresh_mode = 'recovery'
                         OR previous_reconciliation IS NOT NULL
                     )
                    THEN r.scan_end_date
                ELSE reconciled_through
            END,
            last_recovery_at = CASE
                WHEN p_success
                     AND r.refresh_mode = 'recovery'
                    THEN ts
                ELSE last_recovery_at
            END,
            last_success_at = CASE
                WHEN p_success THEN ts
                ELSE last_success_at
            END,
            updated_at = ts
        WHERE singleton;

        IF p_success
           AND r.refresh_mode = 'recovery'
           AND r.scan_end_date <
               (ts AT TIME ZONE 'UTC')::date - 1
        THEN
            UPDATE moven_editorial.editorial_refresh_state
            SET next_run_at = ts + interval '1 minute'
            WHERE singleton;
        END IF;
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
    previous_reconciliation date;
    effective_coverage date;
    unavailable_end date;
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

    SELECT covered_through, reconciled_through
    INTO STRICT previous_coverage,
                previous_reconciliation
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

    effective_coverage := GREATEST(
        previous_coverage,
        previous_reconciliation
    );

    IF p_success THEN
        IF r.scan_start_date IS NULL
           OR r.scan_end_date IS NULL
           OR r.scan_end_date >=
               (ts AT TIME ZONE 'UTC')::date
           OR (
               effective_coverage IS NOT NULL
               AND r.scan_start_date <> effective_coverage + 1
           )
        THEN
            RAISE EXCEPTION 'INVALID_COVERAGE_COMPLETION'
                USING ERRCODE = '22023';
        END IF;
    END IF;

    IF p_success THEN
        IF r.refresh_mode = 'incremental'
           AND r.scan_start_date <
               (ts AT TIME ZONE 'UTC')::date - 13
        THEN
            RAISE EXCEPTION 'INCREMENTAL_WINDOW_EXPIRED'
                USING ERRCODE = '22023';
        END IF;

        IF r.refresh_mode = 'recovery' THEN
            IF (r.started_at AT TIME ZONE 'UTC')::date
               <> (ts AT TIME ZONE 'UTC')::date
            THEN
                RAISE EXCEPTION 'RECOVERY_REFERENCE_DAY_EXPIRED'
                    USING ERRCODE = '22023';
            END IF;

            unavailable_end := LEAST(
                r.scan_end_date,
                (r.started_at AT TIME ZONE 'UTC')::date - 14
            );

            IF unavailable_end < r.scan_start_date THEN
                RAISE EXCEPTION 'INVALID_RECOVERY_WINDOW'
                    USING ERRCODE = '22023';
            END IF;

            INSERT INTO moven_editorial.editorial_refresh_gaps
                (run_id, gap_start_date, gap_end_date)
            VALUES (
                r.run_id,
                r.scan_start_date,
                unavailable_end
            );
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
                WHEN p_success
                     AND r.refresh_mode = 'incremental'
                     AND previous_reconciliation IS NULL
                    THEN r.scan_end_date
                ELSE covered_through
            END,
            reconciled_through = CASE
                WHEN p_success
                     AND (
                         r.refresh_mode = 'recovery'
                         OR previous_reconciliation IS NOT NULL
                     )
                    THEN r.scan_end_date
                ELSE reconciled_through
            END,
            last_recovery_at = CASE
                WHEN p_success
                     AND r.refresh_mode = 'recovery'
                    THEN ts
                ELSE last_recovery_at
            END,
            last_success_at = CASE
                WHEN p_success THEN ts
                ELSE last_success_at
            END,
            updated_at = ts
        WHERE singleton;

        IF p_success
           AND r.refresh_mode = 'recovery'
           AND r.scan_end_date <
               (ts AT TIME ZONE 'UTC')::date - 1
        THEN
            UPDATE moven_editorial.editorial_refresh_state
            SET next_run_at = ts + interval '1 minute'
            WHERE singleton;
        END IF;
    ELSE
        UPDATE moven_editorial.editorial_refresh_state
        SET retry_at = retry_deadline,
            updated_at = ts
        WHERE singleton;
    END IF;

    RETURN true;
END;
$function$;

COMMIT;
