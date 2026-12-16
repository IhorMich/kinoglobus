BEGIN;

CREATE FUNCTION moven_editorial.refresh_dispatch_tick()
RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $$
DECLARE
    dispatch moven_editorial.editorial_refresh_dispatch_state%ROWTYPE;
    response net._http_response%ROWTYPE;
    payload jsonb;
    confirmed boolean := false;
    error_code text;
BEGIN
    SELECT * INTO STRICT dispatch
    FROM moven_editorial.editorial_refresh_dispatch_state
    WHERE singleton FOR UPDATE;

    IF dispatch.status = 'pending' THEN
        SELECT * INTO response FROM net._http_response WHERE id = dispatch.request_id;
        IF NOT FOUND THEN
            PERFORM moven_editorial.refresh_dispatch_expire();
            RETURN NULL;
        END IF;

        IF response.status_code = 202 AND response.timed_out IS NOT TRUE THEN
            BEGIN
                payload := response.content::jsonb;
            EXCEPTION WHEN invalid_text_representation THEN
                payload := NULL;
            END;
            confirmed := coalesce(
                payload->>'dispatchId' = dispatch.dispatch_id::text
                AND payload->'accepted' = 'true'::jsonb, false
            );
            IF NOT confirmed THEN error_code := 'DISPATCH_ACK_INVALID'; END IF;
        ELSIF response.timed_out IS TRUE THEN
            error_code := 'DISPATCH_HTTP_TIMEOUT';
        ELSE
            error_code := 'DISPATCH_HTTP_FAILED';
        END IF;

        PERFORM moven_editorial.refresh_dispatch_settle(
            dispatch.dispatch_id, dispatch.request_id, confirmed, error_code
        );
        RETURN NULL;
    END IF;

    -- Allow an acknowledged request time to acquire its lease before redispatch.
    IF dispatch.status = 'acknowledged'
       AND dispatch.completed_at > clock_timestamp() - interval '1 minute'
    THEN RETURN NULL; END IF;
    IF dispatch.status IN ('failed', 'expired')
       AND dispatch.completed_at > clock_timestamp() - interval '5 minutes'
    THEN RETURN NULL; END IF;

    RETURN moven_editorial.refresh_dispatch_launch();
END;
$$;

ALTER FUNCTION moven_editorial.refresh_dispatch_tick() OWNER TO postgres;
REVOKE ALL ON FUNCTION moven_editorial.refresh_dispatch_tick()
FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;

COMMIT;
