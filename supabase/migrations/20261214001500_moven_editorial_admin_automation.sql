BEGIN;

CREATE FUNCTION public.moven_editorial_admin_automation()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM moven_editorial.require_admin();

    RETURN jsonb_build_object(
        'daily', (
            SELECT to_jsonb(c)-'singleton'
            FROM moven_editorial.daily_config c
            WHERE singleton
        ),
        'weekly', (
            SELECT jsonb_build_object(
                'enabled',enabled,
                'nextRunAt',next_run_at,
                'lastSuccessAt',last_success_at,
                'retryAt',retry_at,
                'coveredThrough',covered_through
            )
            FROM moven_editorial.editorial_refresh_state
            WHERE singleton
        ),
        'weeklyDispatch', (
            SELECT jsonb_build_object(
                'status',status,
                'dispatchedAt',dispatched_at,
                'completedAt',completed_at,
                'errorCode',error_code
            )
            FROM moven_editorial.editorial_refresh_dispatch_state
            WHERE singleton
        )
    );
END;
$$;

CREATE FUNCTION public.moven_editorial_admin_set_automation(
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

    UPDATE moven_editorial.editorial_refresh_state
    SET enabled=p_weekly,
        next_run_at=CASE
            WHEN p_weekly THEN
                coalesce(next_run_at,clock_timestamp())
            ELSE next_run_at
        END,
        updated_at=clock_timestamp()
    WHERE singleton;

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

CREATE FUNCTION public.moven_editorial_admin_run(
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
        dispatch := moven_editorial.daily_tick();
    ELSE
        dispatch := moven_editorial.refresh_dispatch_tick();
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

ALTER FUNCTION public.moven_editorial_admin_automation()
OWNER TO postgres;

ALTER FUNCTION public.moven_editorial_admin_set_automation(
    boolean,boolean
) OWNER TO postgres;

ALTER FUNCTION public.moven_editorial_admin_run(text)
OWNER TO postgres;

REVOKE ALL ON FUNCTION
    public.moven_editorial_admin_automation(),
    public.moven_editorial_admin_set_automation(boolean,boolean),
    public.moven_editorial_admin_run(text)
FROM PUBLIC,anon,authenticated,
    service_role,moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
    public.moven_editorial_admin_automation(),
    public.moven_editorial_admin_set_automation(boolean,boolean),
    public.moven_editorial_admin_run(text)
TO authenticated;

COMMIT;
