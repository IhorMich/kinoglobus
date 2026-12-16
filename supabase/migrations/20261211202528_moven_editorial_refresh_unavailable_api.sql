BEGIN;

ALTER TABLE moven_editorial.editorial_refresh_runs
ADD COLUMN unavailable_count integer NOT NULL DEFAULT 0
CHECK (unavailable_count >= 0);

CREATE OR REPLACE FUNCTION moven_editorial.refresh_record_observation(p_run_id uuid, p_lease_token uuid, p_media_type text, p_tmdb_id bigint, p_rating numeric, p_votes bigint, p_release_date date, p_payload jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    r moven_editorial.editorial_refresh_runs%ROWTYPE;
    existing moven_editorial.editorial_refresh_observations%ROWTYPE;
BEGIN
    SELECT * INTO r
    FROM moven_editorial.editorial_refresh_runs
    WHERE run_id = p_run_id
    AND lease_token = p_lease_token
    AND status = 'running'
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    IF r.heartbeat_at <=
        clock_timestamp() - interval '15 minutes'
    THEN
        RETURN false;
    END IF;

    IF p_media_type IS NULL
       OR p_media_type NOT IN ('movie', 'tv')
       OR p_tmdb_id IS NULL
       OR p_tmdb_id <= 0
       OR p_rating IS NULL
       OR NOT (p_rating BETWEEN 0 AND 10)
       OR p_votes IS NULL
       OR p_votes < 0
       OR p_payload IS NULL
       OR jsonb_typeof(p_payload) <> 'object'
    THEN
        RAISE EXCEPTION 'Invalid TMDB observation'
            USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(p_payload -> 'id')
           IS DISTINCT FROM 'number'
       OR jsonb_typeof(p_payload -> 'vote_average')
           IS DISTINCT FROM 'number'
       OR jsonb_typeof(p_payload -> 'vote_count')
           IS DISTINCT FROM 'number'
    THEN
        RAISE EXCEPTION 'Missing TMDB identity or rating'
            USING ERRCODE = '22023';
    END IF;

    IF (p_payload ->> 'id')::numeric
           IS DISTINCT FROM p_tmdb_id::numeric
       OR (p_payload ->> 'vote_average')::numeric
           IS DISTINCT FROM p_rating
       OR (p_payload ->> 'vote_count')::numeric
           IS DISTINCT FROM p_votes::numeric
    THEN
        RAISE EXCEPTION 'TMDB payload mismatch'
            USING ERRCODE = '22023';
    END IF;

    IF p_payload ? 'media_type'
       AND (p_payload ->> 'media_type')
           IS DISTINCT FROM p_media_type
    THEN
        RAISE EXCEPTION 'TMDB media type mismatch'
            USING ERRCODE = '22023';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM moven_editorial.editorial_refresh_unavailable
        WHERE run_id = p_run_id
          AND media_type = p_media_type
          AND tmdb_id = p_tmdb_id
    ) THEN
        RAISE EXCEPTION 'CONFLICTING_UNAVAILABLE_OBSERVATION'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO existing
    FROM moven_editorial.editorial_refresh_observations
    WHERE run_id = p_run_id
    AND media_type = p_media_type
    AND tmdb_id = p_tmdb_id;

    IF FOUND THEN
        IF existing.rating IS DISTINCT FROM p_rating
           OR existing.votes IS DISTINCT FROM p_votes
           OR existing.release_date
               IS DISTINCT FROM p_release_date
           OR existing.payload IS DISTINCT FROM p_payload
        THEN
            RAISE EXCEPTION 'Conflicting duplicate observation'
                USING ERRCODE = '22023';
        END IF;

        RETURN true;
    END IF;

    INSERT INTO moven_editorial.editorial_refresh_observations (
        run_id,
        media_type,
        tmdb_id,
        rating,
        votes,
        release_date,
        payload,
        observed_at
    )
    VALUES (
        p_run_id,
        p_media_type,
        p_tmdb_id,
        p_rating,
        p_votes,
        p_release_date,
        p_payload,
        clock_timestamp()
    );

    RETURN true;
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
        unavailable_count = (
            SELECT count(*)
            FROM moven_editorial.editorial_refresh_unavailable u
            WHERE u.run_id = p_run_id
        ),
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
        unavailable_count = (
            SELECT count(*)
            FROM moven_editorial.editorial_refresh_unavailable u
            WHERE u.run_id = p_run_id
        ),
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
            unavailable_count = (
                SELECT count(*)
                FROM moven_editorial.editorial_refresh_unavailable u
                WHERE u.run_id = r.run_id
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

CREATE FUNCTION moven_refresh_api.record_unavailable(
    p_run_id uuid,
    p_lease_token uuid,
    p_media_type text,
    p_tmdb_id bigint
)
RETURNS boolean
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
        RETURN false;
    END IF;

    IF r.heartbeat_at <=
        clock_timestamp() - interval '15 minutes'
    THEN
        RETURN false;
    END IF;

    IF p_media_type IS NULL
       OR p_media_type NOT IN ('movie', 'tv')
       OR p_tmdb_id IS NULL
       OR p_tmdb_id <= 0
    THEN
        RAISE EXCEPTION 'INVALID_UNAVAILABLE_OBSERVATION'
            USING ERRCODE = '22023';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM moven_editorial.editorial_refresh_observations
        WHERE run_id = p_run_id
          AND media_type = p_media_type
          AND tmdb_id = p_tmdb_id
    ) THEN
        RAISE EXCEPTION 'CONFLICTING_AVAILABLE_OBSERVATION'
            USING ERRCODE = '22023';
    END IF;

    INSERT INTO moven_editorial.editorial_refresh_unavailable
        (run_id, media_type, tmdb_id, http_status)
    VALUES
        (p_run_id, p_media_type, p_tmdb_id, 404)
    ON CONFLICT (run_id, media_type, tmdb_id)
        DO NOTHING;

    RETURN true;
END;
$function$;

ALTER FUNCTION moven_refresh_api.record_unavailable(
    uuid, uuid, text, bigint
) OWNER TO postgres;

REVOKE ALL ON FUNCTION
    moven_refresh_api.record_unavailable(
        uuid, uuid, text, bigint
    )
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    moven_refresh_api.record_unavailable(
        uuid, uuid, text, bigint
    )
TO moven_editorial_worker;

COMMENT ON FUNCTION
    moven_refresh_api.record_unavailable(
        uuid, uuid, text, bigint
    )
IS 'Lease-protected, idempotent TMDB detail HTTP 404
    observation. Does not authorize permanent deletion.';

COMMIT;
