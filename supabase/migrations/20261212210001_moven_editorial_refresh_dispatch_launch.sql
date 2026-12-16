BEGIN;
CREATE FUNCTION moven_editorial.refresh_dispatch_launch()
RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $$
DECLARE
    state moven_editorial.editorial_refresh_dispatch_state%ROWTYPE;
    endpoint text;
    token text;
    identity uuid;
    request bigint;
    sent timestamptz;
BEGIN
    SELECT * INTO STRICT state FROM moven_editorial.editorial_refresh_dispatch_state
    WHERE singleton FOR UPDATE;
    IF state.status = 'pending' THEN
        IF NOT moven_editorial.refresh_dispatch_expire() THEN RETURN NULL; END IF;
    END IF;
    IF NOT moven_editorial.refresh_dispatch_due() THEN RETURN NULL; END IF;

    SELECT decrypted_secret INTO endpoint FROM vault.decrypted_secrets
    WHERE name = 'moven_editorial_refresh_url';
    SELECT decrypted_secret INTO token FROM vault.decrypted_secrets
    WHERE name = 'moven_editorial_refresh_token';
    IF endpoint IS NULL OR endpoint !~ '^https://[a-zA-Z0-9.-]+(:[0-9]+)?/functions/v1/editorial-refresh$'
        OR token IS NULL OR length(token) < 32 OR token ~ '[[:space:]]' THEN
        RAISE EXCEPTION 'EDITORIAL_DISPATCH_CONFIG_MISSING_OR_INVALID';
    END IF;
    identity := gen_random_uuid();
    request := net.http_post(url := endpoint,
        body := jsonb_build_object('dispatchId', identity),
        headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || token),
        timeout_milliseconds := 30000);
    sent := clock_timestamp();
    UPDATE moven_editorial.editorial_refresh_dispatch_state
    SET dispatch_id = identity, request_id = request, status = 'pending',
        dispatched_at = sent, expires_at = sent + interval '5 minutes',
        completed_at = NULL, error_code = NULL, updated_at = sent
    WHERE singleton;
    RETURN identity;
END;
$$;
ALTER FUNCTION moven_editorial.refresh_dispatch_launch() OWNER TO postgres;
REVOKE ALL ON FUNCTION moven_editorial.refresh_dispatch_launch()
FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;
COMMIT;
