BEGIN;
CREATE TABLE moven_editorial.daily_config (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    enabled boolean NOT NULL DEFAULT false,
    start_utc time NOT NULL DEFAULT '00:05',
    max_attempts integer NOT NULL DEFAULT 6 CHECK (max_attempts BETWEEN 1 AND 48)
);
INSERT INTO moven_editorial.daily_config DEFAULT VALUES;
CREATE TABLE moven_editorial.daily_runs (
    run_day date PRIMARY KEY,
    dispatch_id uuid NOT NULL UNIQUE,
    attempt integer NOT NULL CHECK (attempt>0),
    status text NOT NULL CHECK (status IN ('queued','running','failed','succeeded')),
    request_id bigint NOT NULL,
    queued_at timestamptz NOT NULL,
    started_at timestamptz,
    finished_at timestamptz,
    retry_after timestamptz NOT NULL,
    outcome jsonb
);
ALTER TABLE moven_editorial.daily_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE moven_editorial.daily_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moven_editorial.daily_config,moven_editorial.daily_runs
FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;

CREATE FUNCTION moven_editorial.daily_tick()
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog,pg_temp AS $$
DECLARE
    cfg moven_editorial.daily_config%ROWTYPE;
    prev moven_editorial.daily_runs%ROWTYPE;
    ts timestamptz;
    d date;
    url_value text;
    token_value text;
    next_id uuid;
    req bigint;
BEGIN
    SELECT * INTO STRICT cfg FROM moven_editorial.daily_config WHERE singleton FOR UPDATE;
    ts:=clock_timestamp();
    d:=(ts AT TIME ZONE 'UTC')::date;
    IF NOT cfg.enabled OR (ts AT TIME ZONE 'UTC')::time < cfg.start_utc THEN RETURN NULL; END IF;
    SELECT * INTO prev FROM moven_editorial.daily_runs WHERE run_day=d FOR UPDATE;
    IF FOUND AND (prev.status='succeeded' OR prev.retry_after>ts OR prev.attempt>=cfg.max_attempts)
        THEN RETURN NULL; END IF;
    SELECT decrypted_secret INTO url_value FROM vault.decrypted_secrets WHERE name='moven_editorial_refresh_url';
    SELECT decrypted_secret INTO token_value FROM vault.decrypted_secrets WHERE name='moven_editorial_refresh_token';
    IF url_value IS NULL OR url_value !~ '^https://[a-zA-Z0-9.-]+(:[0-9]+)?/functions/v1/editorial-refresh$'
        OR token_value IS NULL OR length(token_value)<32 OR token_value ~ '[[:space:]]'
        THEN RAISE EXCEPTION 'DAILY_CONFIG_INVALID'; END IF;
    next_id:=gen_random_uuid();
    req:=net.http_post(
        url:=regexp_replace(url_value,'/editorial-refresh$','/editorial-daily'),
        body:=jsonb_build_object('dispatchId',next_id),
        headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||token_value),
        timeout_milliseconds:=30000);
    INSERT INTO moven_editorial.daily_runs(run_day,dispatch_id,attempt,status,request_id,queued_at,retry_after)
    VALUES(d,next_id,coalesce(prev.attempt,0)+1,'queued',req,ts,ts+interval '15 minutes')
    ON CONFLICT(run_day) DO UPDATE SET dispatch_id=excluded.dispatch_id,attempt=excluded.attempt,
        status='queued',request_id=excluded.request_id,queued_at=excluded.queued_at,
        retry_after=excluded.retry_after,started_at=NULL,finished_at=NULL,outcome=NULL;
    RETURN next_id;
END;
$$;

CREATE FUNCTION moven_refresh_api.claim_daily(p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,pg_temp AS $$
BEGIN
    UPDATE moven_editorial.daily_runs SET status='running',started_at=clock_timestamp(),
        retry_after=clock_timestamp()+interval '15 minutes'
    WHERE dispatch_id=p_id AND status='queued' AND retry_after>clock_timestamp()
      AND run_day=(clock_timestamp() AT TIME ZONE 'UTC')::date
      AND EXISTS(SELECT FROM moven_editorial.daily_config WHERE enabled);
    RETURN FOUND;
END;
$$;

CREATE FUNCTION moven_refresh_api.fail_daily(p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,pg_temp AS $$
BEGIN
    UPDATE moven_editorial.daily_runs SET status='failed',finished_at=clock_timestamp(),
        retry_after=clock_timestamp()+interval '15 minutes'
    WHERE dispatch_id=p_id AND status='running';
    RETURN FOUND;
END;
$$;

CREATE FUNCTION moven_refresh_api.commit_daily(p_day date,p_entries jsonb,p_revision text,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,pg_temp AS $$
DECLARE
    result jsonb;
BEGIN
    PERFORM 1 FROM moven_editorial.daily_config WHERE singleton AND enabled FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'DAILY_DISABLED'; END IF;
    PERFORM 1 FROM moven_editorial.daily_runs
    WHERE dispatch_id=p_id AND run_day=p_day AND status='running' AND retry_after>clock_timestamp() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'DAILY_LEASE_LOST'; END IF;
    result:=moven_refresh_api.commit_calendar(p_day,p_entries,p_revision);
    UPDATE moven_editorial.daily_runs SET status='succeeded',finished_at=clock_timestamp(),outcome=result
    WHERE dispatch_id=p_id;
    RETURN result;
END;
$$;

-- Explicit activation only after deployment. Cron polls for due work; one success per UTC date.
CREATE FUNCTION moven_editorial.set_daily_enabled(p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog,pg_temp AS $$
BEGIN
    UPDATE moven_editorial.daily_config SET enabled=p_enabled WHERE singleton;
    IF p_enabled THEN
        PERFORM cron.schedule('moven-editorial-daily','*/5 * * * *','SELECT moven_editorial.daily_tick();');
    ELSIF EXISTS (SELECT FROM cron.job WHERE jobname='moven-editorial-daily' AND username=current_user) THEN
        PERFORM cron.unschedule('moven-editorial-daily'::text);
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION moven_editorial.set_daily_enabled(boolean),moven_editorial.daily_tick(),
 moven_refresh_api.claim_daily(uuid),moven_refresh_api.fail_daily(uuid),
 moven_refresh_api.commit_daily(date,jsonb,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;
GRANT EXECUTE ON FUNCTION moven_refresh_api.claim_daily(uuid),moven_refresh_api.fail_daily(uuid),
 moven_refresh_api.commit_daily(date,jsonb,text,uuid) TO moven_editorial_worker;
COMMIT;
