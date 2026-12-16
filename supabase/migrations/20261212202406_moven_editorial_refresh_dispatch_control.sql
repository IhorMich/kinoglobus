BEGIN;

-- Administrative dispatch state transitions.
-- Does not start or complete a catalog refresh.
-- Does not send HTTP requests.

CREATE FUNCTION moven_editorial.refresh_dispatch_settle(
    p_dispatch_id uuid,
    p_request_id bigint,
    p_acknowledged boolean,
    p_error_code text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    d moven_editorial.editorial_refresh_dispatch_state%ROWTYPE;
    ts timestamptz;
BEGIN
    IF p_dispatch_id IS NULL
       OR p_request_id IS NULL
       OR p_request_id <= 0
       OR p_acknowledged IS NULL
       OR (
           p_acknowledged
           AND p_error_code IS NOT NULL
       )
       OR (
           NOT p_acknowledged
           AND (
               p_error_code IS NULL
               OR p_error_code !~ '^[A-Z0-9_]{1,64}$'
           )
       )
    THEN
        RAISE EXCEPTION 'INVALID_DISPATCH_COMPLETION'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO STRICT d
    FROM moven_editorial.editorial_refresh_dispatch_state
    WHERE singleton
    FOR UPDATE;

    IF d.status <> 'pending'
       OR d.dispatch_id IS DISTINCT FROM p_dispatch_id
       OR d.request_id IS DISTINCT FROM p_request_id
    THEN
        RETURN false;
    END IF;

    ts := clock_timestamp();

    IF ts >= d.expires_at THEN
        UPDATE moven_editorial.editorial_refresh_dispatch_state
        SET status = 'expired',
            completed_at = ts,
            error_code = 'DISPATCH_EXPIRED',
            updated_at = ts
        WHERE singleton;

        RETURN false;
    END IF;

    IF ts < d.dispatched_at THEN
        RAISE EXCEPTION 'DISPATCH_CLOCK_REGRESSION'
            USING ERRCODE = '22023';
    END IF;

    UPDATE moven_editorial.editorial_refresh_dispatch_state
    SET status = CASE
            WHEN p_acknowledged THEN 'acknowledged'
            ELSE 'failed'
        END,
        completed_at = ts,
        error_code = p_error_code,
        updated_at = ts
    WHERE singleton;

    RETURN true;
END;
$function$;

CREATE FUNCTION moven_editorial.refresh_dispatch_expire()
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    d moven_editorial.editorial_refresh_dispatch_state%ROWTYPE;
    ts timestamptz;
BEGIN
    SELECT * INTO STRICT d
    FROM moven_editorial.editorial_refresh_dispatch_state
    WHERE singleton
    FOR UPDATE;

    ts := clock_timestamp();

    IF d.status <> 'pending'
       OR ts < d.expires_at
    THEN
        RETURN false;
    END IF;

    UPDATE moven_editorial.editorial_refresh_dispatch_state
    SET status = 'expired',
        completed_at = ts,
        error_code = 'DISPATCH_EXPIRED',
        updated_at = ts
    WHERE singleton;

    RETURN true;
END;
$function$;

ALTER FUNCTION moven_editorial.refresh_dispatch_settle(
    uuid, bigint, boolean, text
)
OWNER TO postgres;

ALTER FUNCTION moven_editorial.refresh_dispatch_expire()
OWNER TO postgres;

REVOKE ALL ON FUNCTION
    moven_editorial.refresh_dispatch_settle(
        uuid, bigint, boolean, text
    ),
    moven_editorial.refresh_dispatch_expire()
FROM PUBLIC, anon, authenticated,
     service_role, moven_editorial_worker;

COMMENT ON FUNCTION
    moven_editorial.refresh_dispatch_settle(
        uuid, bigint, boolean, text
    )
IS 'Administrative settlement of a matching pending
dispatch. Rejects stale identities and duplicate settlement.
Acknowledgement is not successful catalog refresh.';

COMMENT ON FUNCTION
    moven_editorial.refresh_dispatch_expire()
IS 'Expires a pending dispatch under a singleton row lock.
Does not change refresh coverage, attempts or scheduling.';

COMMIT;
