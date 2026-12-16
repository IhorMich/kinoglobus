BEGIN;

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_activate_policy(
    p_today date,
    p_active bigint,
    p_draft bigint,
    p_revision text,
    p_entries jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $activate$
DECLARE
    actor uuid;
    s moven_editorial.policy_state%ROWTYPE;
    previous jsonb;
    outcome jsonb;
    changed integer;
    metadata_updated integer;
    added integer;
BEGIN
    actor := moven_editorial.require_admin();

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
        moven_editorial.editorial_refresh_unavailable
    IN SHARE MODE NOWAIT;

    SELECT * INTO STRICT s
    FROM moven_editorial.policy_state
    WHERE singleton FOR UPDATE;

    IF s.active_version IS DISTINCT FROM p_active
       OR s.draft_version IS DISTINCT FROM p_draft
       OR p_draft IS NULL
       OR p_draft=p_active THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_POLICY';
    END IF;

    IF p_today IS DISTINCT FROM
       (clock_timestamp() AT TIME ZONE 'UTC')::date THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_DATE';
    END IF;

    IF p_revision IS DISTINCT FROM
       moven_editorial.policy_revision(p_draft) THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_INPUT';
    END IF;

    IF EXISTS (
        SELECT FROM moven_editorial.daily_runs
        WHERE status IN ('queued','running')
    ) OR EXISTS (
        SELECT FROM moven_editorial.editorial_refresh_runs
        WHERE status='running'
    ) OR EXISTS (
        SELECT FROM
            moven_editorial.editorial_refresh_state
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

    IF jsonb_typeof(p_entries) IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_entries) <> 716 THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_BATCH';
    END IF;

    IF (
        SELECT count(DISTINCT (x.media,x.date))
        FROM jsonb_to_recordset(p_entries)
        AS x(media text,date date)
    ) <> 716 THEN
        RAISE EXCEPTION 'EDITORIAL_DUPLICATE_POSITION';
    END IF;

    IF EXISTS (
        SELECT
        FROM jsonb_to_recordset(p_entries)
        AS x(
            media text,date date,id bigint,
            category text,payload jsonb
        )
        LEFT JOIN moven_editorial.policy_ready_pool(
            p_draft
        ) p
        ON p.media_type=x.media AND p.tmdb_id=x.id
        WHERE p.tmdb_id IS NULL
           OR (x.date BETWEEN
               p_today+8 AND p_today+365) IS NOT TRUE
           OR x.category IS DISTINCT FROM
              moven_editorial.classify_work(
                  x.media,p.rating,p.votes,p_draft
              )
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_PLAN';
    END IF;


    SELECT jsonb_agg(
        jsonb_build_object(
            'media',x.media,
            'date',x.date,
            'id',x.id,
            'category',x.category,
            'payload',moven_editorial.policy_card_payload(
                w.payload,x.media,x.id,
                x.category,p.rating,p.votes
            )
        ) ORDER BY x.date,x.media
    )
    INTO p_entries
    FROM jsonb_to_recordset(p_entries)
        AS x(media text,date date,id bigint,category text)
    JOIN moven_editorial.editorial_works w
        ON w.media_type=x.media AND w.tmdb_id=x.id
    JOIN moven_editorial.policy_ready_pool(p_draft) p
        ON p.media_type=x.media AND p.tmdb_id=x.id;

    IF jsonb_array_length(p_entries)
       IS DISTINCT FROM 716 THEN
        RAISE EXCEPTION 'EDITORIAL_INCOMPLETE_PLAN';
    END IF;

    previous := moven_editorial.policy_document(
        s.active_version
    );

    SELECT
        count(*) FILTER (
            WHERE c.tmdb_id IS NULL
        ),
        count(*) FILTER (
            WHERE c.tmdb_id=x.id
              AND (
                  c.category IS DISTINCT FROM x.category
                  OR c.payload IS DISTINCT FROM x.payload
              )
        )
    INTO added,metadata_updated
    FROM jsonb_to_recordset(p_entries)
    AS x(
        media text,date date,id bigint,
        category text,payload jsonb
    )
    LEFT JOIN moven_editorial.editorial_calendar c
      ON c.date=x.date AND c.media_type=x.media;

    INSERT INTO moven_editorial.calendar_replacements(
        position_date,media_type,category,
        previous_id,replacement_id,
        previous_payload,replacement_payload,
        source_revision
    )
    SELECT
        c.date,c.media_type,x.category,
        c.tmdb_id,x.id,c.payload,x.payload,
        p_revision
    FROM moven_editorial.editorial_calendar c
    JOIN jsonb_to_recordset(p_entries)
    AS x(
        media text,date date,id bigint,
        category text,payload jsonb
    )
    ON c.date=x.date AND c.media_type=x.media
    WHERE c.tmdb_id IS DISTINCT FROM x.id;

    GET DIAGNOSTICS changed = ROW_COUNT;

    DELETE FROM moven_editorial.editorial_calendar
    WHERE date BETWEEN p_today+8 AND p_today+365;

    UPDATE moven_editorial.policy_state
    SET active_version=p_draft,
        draft_version=NULL,
        updated_at=clock_timestamp()
    WHERE singleton;

    outcome := moven_editorial.apply_policy_rebalance(
        p_today,p_entries
    );

    outcome := outcome || jsonb_build_object(
        'activeVersion',p_draft,
        'changed',changed+metadata_updated+added,
        'replaced',changed,
        'metadataUpdated',metadata_updated,
        'added',added,
        'protectedThrough',p_today+7
    );

    INSERT INTO moven_editorial.admin_audit(
        actor_id,action,before_state,after_state
    )
    VALUES (
        actor,'policy.activate',previous,
        jsonb_build_object(
            'policy',moven_editorial.policy_document(
                p_draft
            ),
            'outcome',outcome
        )
    );

    RETURN outcome;
END;
$activate$;

COMMIT;
