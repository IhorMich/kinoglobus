BEGIN;

-- Extended completion with persisted Retry-After.

CREATE OR REPLACE FUNCTION moven_editorial.refresh_finish_with_retry(p_run_id uuid, p_lease_token uuid, p_success boolean, p_request_count integer, p_error_code text, p_retry_after_seconds bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    r moven_editorial.editorial_refresh_runs%ROWTYPE;
    observations integer;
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


REVOKE ALL ON FUNCTION
    moven_editorial.refresh_finish_with_retry(
        uuid, uuid, boolean, integer, text, bigint
    )
FROM PUBLIC, anon, authenticated,
     service_role, moven_editorial_worker;

CREATE FUNCTION moven_refresh_api.finish_with_retry(
    p_run_id uuid,
    p_lease_token uuid,
    p_success boolean,
    p_request_count integer,
    p_error_code text,
    p_retry_after_seconds bigint
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
    SELECT moven_editorial.refresh_finish_with_retry(
        p_run_id,
        p_lease_token,
        p_success,
        p_request_count,
        p_error_code,
        p_retry_after_seconds
    );
$function$;

ALTER FUNCTION moven_refresh_api.finish_with_retry(
    uuid, uuid, boolean, integer, text, bigint
) OWNER TO postgres;

REVOKE ALL ON FUNCTION
    moven_refresh_api.finish_with_retry(
        uuid, uuid, boolean, integer, text, bigint
    )
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    moven_refresh_api.finish_with_retry(
        uuid, uuid, boolean, integer, text, bigint
    )
TO moven_editorial_worker;

COMMIT;
