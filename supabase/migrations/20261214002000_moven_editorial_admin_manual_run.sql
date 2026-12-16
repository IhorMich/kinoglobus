BEGIN;

CREATE OR REPLACE FUNCTION moven_editorial.daily_tick(p_manual boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
    IF NOT cfg.enabled OR (
        NOT p_manual AND
        (ts AT TIME ZONE 'UTC')::time < cfg.start_utc
    ) THEN RETURN NULL; END IF;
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
$function$;

ALTER FUNCTION moven_editorial.daily_tick(boolean)
OWNER TO postgres;

REVOKE ALL ON FUNCTION moven_editorial.daily_tick(boolean)
FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;

CREATE OR REPLACE FUNCTION moven_editorial.daily_tick()
RETURNS uuid
LANGUAGE sql
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT moven_editorial.daily_tick(false);
$$;

CREATE FUNCTION moven_editorial.set_weekly_enabled(
    p_enabled boolean
)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    UPDATE moven_editorial.editorial_refresh_state
    SET enabled=p_enabled,
        next_run_at=CASE
            WHEN p_enabled THEN
                coalesce(next_run_at,clock_timestamp())
            ELSE next_run_at
        END,
        updated_at=clock_timestamp()
    WHERE singleton;

    IF p_enabled THEN
        PERFORM cron.schedule(
            'moven-editorial-refresh',
            '*/5 * * * *',
            'SELECT moven_editorial.refresh_dispatch_tick();'
        );
    ELSIF EXISTS (
        SELECT FROM cron.job
        WHERE jobname='moven-editorial-refresh'
        AND username=current_user
    ) THEN
        PERFORM cron.unschedule(
            'moven-editorial-refresh'::text
        );
    END IF;
END;
$$;

CREATE FUNCTION moven_editorial.manual_weekly_tick()
RETURNS uuid
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    s moven_editorial.editorial_refresh_state%ROWTYPE;
    ts timestamptz;
BEGIN
    PERFORM 1
    FROM moven_editorial.editorial_refresh_dispatch_state
    WHERE singleton FOR UPDATE;

    SELECT * INTO STRICT s
    FROM moven_editorial.editorial_refresh_state
    WHERE singleton FOR UPDATE;

    ts := clock_timestamp();

    IF NOT s.enabled THEN RETURN NULL; END IF;

    IF EXISTS (
        SELECT FROM moven_editorial.editorial_refresh_runs
        WHERE status='running'
    ) THEN
        RETURN moven_editorial.refresh_dispatch_tick();
    END IF;

    IF s.retry_at IS NOT NULL THEN
        RETURN moven_editorial.refresh_dispatch_tick();
    END IF;

    IF NOT EXISTS (
        SELECT FROM moven_editorial.refresh_plan_window(
            s.covered_through,s.reconciled_through,ts
        )
    ) THEN
        RETURN NULL;
    END IF;

    IF EXISTS (
        SELECT FROM moven_editorial.editorial_refresh_dispatch_state
        WHERE singleton AND (
            status='pending'
            OR (
                status='acknowledged'
                AND completed_at>ts-interval '1 minute'
            )
            OR (
                status IN ('failed','expired')
                AND completed_at>ts-interval '5 minutes'
            )
        )
    ) THEN
        RETURN moven_editorial.refresh_dispatch_tick();
    END IF;

    IF s.next_run_at IS NULL OR s.next_run_at>ts THEN
        UPDATE moven_editorial.editorial_refresh_state
        SET next_run_at=ts,updated_at=ts
        WHERE singleton;
    END IF;

    RETURN moven_editorial.refresh_dispatch_tick();
END;
$$;

ALTER FUNCTION moven_editorial.set_weekly_enabled(boolean)
OWNER TO postgres;

ALTER FUNCTION moven_editorial.manual_weekly_tick()
OWNER TO postgres;

REVOKE ALL ON FUNCTION
    moven_editorial.set_weekly_enabled(boolean),
    moven_editorial.manual_weekly_tick()
FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_set_automation(
    p_daily boolean,
    p_weekly boolean
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid;
    previous jsonb;
    result jsonb;
BEGIN
    actor := moven_editorial.require_admin();

    IF p_daily IS NULL OR p_weekly IS NULL THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_SETTINGS';
    END IF;

    PERFORM 1 FROM moven_editorial.daily_config
    WHERE singleton FOR UPDATE;

    PERFORM 1 FROM moven_editorial.editorial_refresh_state
    WHERE singleton FOR UPDATE;

    previous := public.moven_editorial_admin_automation();

    PERFORM moven_editorial.set_daily_enabled(p_daily);

    PERFORM moven_editorial.set_weekly_enabled(p_weekly);

    result := public.moven_editorial_admin_automation();

    INSERT INTO moven_editorial.admin_audit(
        actor_id,action,before_state,after_state
    )
    VALUES (
        actor,'automation.settings',previous,result
    );

    RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_run(
    p_kind text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid;
    dispatch uuid;
    previous jsonb;
    result jsonb;
BEGIN
    actor := moven_editorial.require_admin();

    IF p_kind IS NULL
       OR p_kind NOT IN ('daily','weekly')
    THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_RUN_KIND';
    END IF;

    previous := public.moven_editorial_admin_automation();

    IF p_kind='daily' THEN
        dispatch := moven_editorial.daily_tick(true);
    ELSE
        dispatch := moven_editorial.manual_weekly_tick();
    END IF;

    result := jsonb_build_object(
        'kind',p_kind,
        'dispatchId',dispatch,
        'queued',dispatch IS NOT NULL,
        'status',CASE
            WHEN dispatch IS NOT NULL THEN 'queued'
            ELSE 'not_due_or_busy'
        END
    );

    INSERT INTO moven_editorial.admin_audit(
        actor_id,action,before_state,after_state
    )
    VALUES (
        actor,'automation.run',previous,result
    );

    RETURN result;
END;
$$;


COMMIT;
