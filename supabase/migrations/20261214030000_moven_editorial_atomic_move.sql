CREATE OR REPLACE FUNCTION public.moven_editorial_admin_tmdb_move_context(
    p_date date,
    p_media text,
    p_expected_id bigint,
    p_new_id bigint,
    p_revision text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $function$
DECLARE
    d date := (statement_timestamp() AT TIME ZONE 'UTC')::date;
    v bigint;
    c moven_editorial.editorial_calendar%ROWTYPE;
    source_slot moven_editorial.editorial_calendar%ROWTYPE;
    scheduled_count integer;
    replacement jsonb;
    move_plan jsonb;
BEGIN
    PERFORM moven_editorial.require_admin();

    IF (p_date BETWEEN d AND d+365) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED';
    END IF;

    IF (p_media IN ('movie','tv')
        AND p_new_id>0
        AND p_expected_id>0) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_SELECTION';
    END IF;

    v:=moven_editorial.active_policy_version();

    IF p_revision IS DISTINCT FROM
        moven_editorial.policy_revision(v) THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_INPUT';
    END IF;

    SELECT * INTO c
    FROM moven_editorial.editorial_calendar
    WHERE date=p_date AND media_type=p_media;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EDITORIAL_POSITION_MISSING';
    END IF;

    IF c.tmdb_id IS DISTINCT FROM p_expected_id THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_POSITION';
    END IF;

    IF c.tmdb_id=p_new_id THEN
        RAISE EXCEPTION 'EDITORIAL_SAME_WORK';
    END IF;

    IF EXISTS(
        SELECT FROM moven_editorial.calendar_pins
        WHERE position_date=p_date
          AND media_type=p_media
          AND (
              NOT is_editorial
              OR tmdb_id IS DISTINCT FROM p_expected_id
          )
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_POSITION_PINNED';
    END IF;


    -- Past showings are never eligible for a move.
    IF EXISTS(
        SELECT FROM moven_editorial.repeat_history
        WHERE media_type=p_media
          AND tmdb_id=p_new_id
          AND abs(date-p_date)<365
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_EARLY_REPEAT';
    END IF;

    SELECT count(*) INTO scheduled_count
    FROM moven_editorial.editorial_calendar
    WHERE media_type=p_media
      AND tmdb_id=p_new_id;

    IF scheduled_count>1 THEN
        RAISE EXCEPTION 'EDITORIAL_MOVE_AMBIGUOUS';
    END IF;

    IF scheduled_count=1 THEN
        SELECT * INTO STRICT source_slot
        FROM moven_editorial.editorial_calendar
        WHERE media_type=p_media
          AND tmdb_id=p_new_id;

        IF source_slot.date<=d
           OR source_slot.date>d+365 THEN
            RAISE EXCEPTION 'EDITORIAL_MOVE_SOURCE_PROTECTED';
        END IF;

        IF EXISTS(
            SELECT FROM moven_editorial.calendar_pins
            WHERE position_date=source_slot.date
              AND media_type=p_media
        ) THEN
            RAISE EXCEPTION 'EDITORIAL_MOVE_SOURCE_PINNED';
        END IF;

        -- Reuse the normal verified reserve, not exceptions.
        replacement:=public.moven_editorial_admin_reserve(
            p_media,source_slot.date,
            1,0,source_slot.category,true
        )#>'{items,0}';

        IF (
            jsonb_typeof(replacement)='object'
            AND replacement->>'category'=source_slot.category
            AND replacement->'reason'='null'::jsonb
            AND (replacement->>'id')::bigint>0
        ) IS NOT TRUE THEN
            RAISE EXCEPTION 'EDITORIAL_MOVE_NO_RESERVE';
        END IF;

        move_plan:=jsonb_build_object(
            'sourceDate',source_slot.date,
            'sourceId',source_slot.tmdb_id,
            'sourceCategory',source_slot.category,
            'replacement',replacement
        );
    END IF;

    RETURN jsonb_build_object(
        'today',d,
        'move',move_plan,
        'date',p_date,
        'media',p_media,
        'expectedId',p_expected_id,
        'id',p_new_id,
        'category',c.category,
        'revision',moven_editorial.policy_revision(v),
        'policy',moven_editorial.policy_document(v),
        'replacesEditorial',EXISTS(
            SELECT FROM moven_editorial.calendar_pins
            WHERE position_date=p_date
              AND media_type=p_media
              AND tmdb_id=p_expected_id
              AND is_editorial
        ),
        'alreadyInCatalog',EXISTS(
            SELECT FROM moven_editorial.editorial_works
            WHERE media_type=p_media
              AND tmdb_id=p_new_id
        )
    );
END;
$function$;


CREATE FUNCTION public.moven_editorial_admin_move_tmdb(
    p_actor uuid,
    p_date date,
    p_media text,
    p_expected_id bigint,
    p_new_id bigint,
    p_revision text,
    p_work jsonb,
    p_image jsonb,
    p_reason text,
    p_accept_exception boolean,
    p_move jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $function$
DECLARE
    actor uuid;
    old_sub text;
    old_claims text;
    d date:=(clock_timestamp() AT TIME ZONE 'UTC')::date;
    version bigint;
    context jsonb;
    plan jsonb;
    source_result jsonb;
    target_result jsonb;
    source_date date;
    replacement_id bigint;
BEGIN
    IF p_actor IS NULL OR NOT EXISTS(
        SELECT FROM moven_editorial.admin_members
        WHERE user_id=p_actor AND enabled
        FOR SHARE
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_ADMIN_REQUIRED'
        USING ERRCODE='42501';
    END IF;

    old_sub:=current_setting(
        'request.jwt.claim.sub',true
    );

    old_claims:=current_setting(
        'request.jwt.claims',true
    );

    PERFORM set_config(
        'request.jwt.claim.sub',p_actor::text,true
    );

    PERFORM set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'sub',p_actor,'role','authenticated'
        )::text,true
    );

    actor:=moven_editorial.require_admin();

    IF current_setting('transaction_isolation')
       <> 'read committed' THEN
        RAISE EXCEPTION 'EDITORIAL_ISOLATION_REQUIRED';
    END IF;

    IF NOT pg_try_advisory_xact_lock(714209,7) THEN
        RAISE EXCEPTION 'EDITORIAL_EXTENSION_BUSY';
    END IF;

    LOCK TABLE
        moven_editorial.daily_runs,
        moven_editorial.editorial_refresh_runs,
        moven_editorial.editorial_refresh_state,
        moven_editorial.editorial_refresh_dispatch_state
    IN SHARE MODE NOWAIT;

    LOCK TABLE
        moven_editorial.editorial_calendar,
        moven_editorial.editorial_history
    IN SHARE ROW EXCLUSIVE MODE NOWAIT;

    LOCK TABLE
        moven_editorial.editorial_works,
        moven_editorial.editorial_refresh_observations,
        moven_editorial.editorial_refresh_unavailable,
        moven_editorial.catalog_cards
    IN SHARE ROW EXCLUSIVE MODE NOWAIT;

    IF EXISTS (
        SELECT FROM moven_editorial.daily_runs
        WHERE status IN ('queued','running')
    ) OR EXISTS (
        SELECT FROM moven_editorial.editorial_refresh_runs
        WHERE status='running'
    ) OR EXISTS (
        SELECT FROM moven_editorial.editorial_refresh_state
        WHERE retry_at IS NOT NULL
    ) OR EXISTS (
        SELECT FROM
            moven_editorial.editorial_refresh_dispatch_state
        WHERE status='pending'
           OR (
               status='acknowledged'
               AND completed_at >
                   clock_timestamp()-interval '1 minute'
           )
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_AUTOMATION_BUSY';
    END IF;

    SELECT active_version INTO STRICT version
    FROM moven_editorial.policy_state
    WHERE singleton FOR SHARE;

    IF p_revision IS DISTINCT FROM
        moven_editorial.policy_revision(version) THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_INPUT';
    END IF;


    LOCK TABLE moven_editorial.calendar_pins
    IN SHARE ROW EXCLUSIVE MODE NOWAIT;

    IF jsonb_typeof(p_move) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'EDITORIAL_MOVE_CONFIRMATION_REQUIRED';
    END IF;

    -- Recalculate under the same locks used by both writers.
    context:=public.moven_editorial_admin_tmdb_move_context(
        p_date,p_media,p_expected_id,p_new_id,p_revision
    );

    plan:=context->'move';

    IF jsonb_typeof(plan) IS DISTINCT FROM 'object'
       OR plan IS DISTINCT FROM p_move THEN
        RAISE EXCEPTION 'EDITORIAL_MOVE_PLAN_CHANGED';
    END IF;

    source_date:=(plan->>'sourceDate')::date;
    replacement_id:=(plan#>>'{replacement,id}')::bigint;

    -- First fill the source position with a normal reserve work.
    -- The selected work is now free to be placed at the target.
    source_result:=public.moven_editorial_admin_replace(
        source_date,p_media,p_new_id,
        replacement_id,p_revision
    );

    -- Reuse all existing trusted TMDB validation and pin handling.
    target_result:=public.moven_editorial_admin_place_tmdb(
        actor,p_date,p_media,p_expected_id,p_new_id,
        moven_editorial.policy_revision(version),
        p_work,p_image,p_reason,p_accept_exception
    );

    IF d IS DISTINCT FROM
        (clock_timestamp() AT TIME ZONE 'UTC')::date THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_DATE';
    END IF;

    PERFORM set_config(
        'request.jwt.claim.sub',coalesce(old_sub,''),true
    );

    PERFORM set_config(
        'request.jwt.claims',coalesce(old_claims,''),true
    );

    RETURN target_result || jsonb_build_object(
        'moved',true,
        'move',plan,
        'sourceReplacement',source_result
    );
END;
$function$;



ALTER FUNCTION public.moven_editorial_admin_tmdb_move_context(
    date,text,bigint,bigint,text
) OWNER TO postgres;

REVOKE ALL ON FUNCTION
public.moven_editorial_admin_tmdb_move_context(
    date,text,bigint,bigint,text
) FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
public.moven_editorial_admin_tmdb_move_context(
    date,text,bigint,bigint,text
) TO authenticated;

ALTER FUNCTION public.moven_editorial_admin_move_tmdb(
    uuid,date,text,bigint,bigint,text,jsonb,jsonb,text,boolean,jsonb
) OWNER TO postgres;

REVOKE ALL ON FUNCTION
public.moven_editorial_admin_move_tmdb(
    uuid,date,text,bigint,bigint,text,jsonb,jsonb,text,boolean,jsonb
) FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
public.moven_editorial_admin_move_tmdb(
    uuid,date,text,bigint,bigint,text,jsonb,jsonb,text,boolean,jsonb
) TO service_role;

