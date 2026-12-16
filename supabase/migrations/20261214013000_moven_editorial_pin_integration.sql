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

    IF EXISTS (
        SELECT
        FROM moven_editorial.calendar_pins pin
        LEFT JOIN jsonb_to_recordset(p_entries)
            AS x(media text,date date,id bigint)
          ON x.date=pin.position_date
         AND x.media=pin.media_type
        WHERE pin.position_date
            BETWEEN p_today+8 AND p_today+365
          AND x.id IS DISTINCT FROM pin.tmdb_id
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_PIN_CONFLICT';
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

    DELETE FROM moven_editorial.editorial_calendar c
    WHERE c.date BETWEEN p_today+8 AND p_today+365
      AND NOT EXISTS (
          SELECT FROM moven_editorial.calendar_pins pin
          WHERE pin.position_date=c.date
            AND pin.media_type=c.media_type
      );

    UPDATE moven_editorial.editorial_calendar c
    SET category=x.category,
        payload=x.payload
    FROM jsonb_to_recordset(p_entries)
        AS x(media text,date date,id bigint,
             category text,payload jsonb)
    WHERE c.date=x.date
      AND c.media_type=x.media
      AND c.tmdb_id=x.id
      AND EXISTS (
          SELECT FROM moven_editorial.calendar_pins pin
          WHERE pin.position_date=c.date
            AND pin.media_type=c.media_type
      )
      AND (
          c.category IS DISTINCT FROM x.category
          OR c.payload IS DISTINCT FROM x.payload
      );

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

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_policy_preview()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $preview$
DECLARE
    s moven_editorial.policy_state%ROWTYPE;
    d date := (statement_timestamp()
               AT TIME ZONE 'UTC')::date;
BEGIN
    PERFORM moven_editorial.require_admin();

    SELECT * INTO STRICT s
    FROM moven_editorial.policy_state
    WHERE singleton;

    IF s.draft_version IS NULL THEN
        RAISE EXCEPTION 'EDITORIAL_DRAFT_REQUIRED';
    END IF;

    RETURN jsonb_build_object(
        'today',d,
        'revision',moven_editorial.policy_revision(
                s.draft_version
            ),
        'activeVersion',s.active_version,
        'policy',moven_editorial.policy_document(
            s.draft_version
        ),
        'candidates',COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'media',w.media_type,
                'id',w.tmdb_id,
                'category',moven_editorial.classify_work(
                    w.media_type,p.rating,p.votes,
                    s.draft_version
                ),
                'rating',p.rating,
                'votes',p.votes,
                'release',w.release_date,
                'genres',w.payload->'genres',
                'countries',w.payload->'countries'
            ) ORDER BY w.media_type,w.tmdb_id)
            FROM moven_editorial.editorial_works w
            JOIN moven_editorial.policy_ready_pool(
                s.draft_version
            ) p USING(media_type,tmdb_id)
        ),'[]'::jsonb),
        'pins',COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'media',media_type,
                'date',position_date,
                'id',tmdb_id
            ) ORDER BY position_date,media_type)
            FROM moven_editorial.calendar_pins
            WHERE position_date >=
                (clock_timestamp() AT TIME ZONE 'UTC')::date
        ),'[]'::jsonb),
        'calendar',COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'media',media_type,
                'id',tmdb_id,
                'date',date,
                'category',category
            ) ORDER BY date,media_type)
            FROM moven_editorial.editorial_calendar
        ),'[]'::jsonb),
        'history',COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'media',media_type,
                'id',tmdb_id,
                'date',date
            ) ORDER BY date,media_type)
            FROM moven_editorial.editorial_history
            WHERE date>=d-365
        ),'[]'::jsonb)
    );
END;
$preview$;


ALTER FUNCTION moven_refresh_api.calendar_inputs()
RENAME TO calendar_inputs_without_pins;

CREATE FUNCTION moven_refresh_api.calendar_inputs()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $inputs$
DECLARE
    source jsonb;
    rows jsonb;
BEGIN
    source := moven_refresh_api.calendar_inputs_without_pins();

    IF jsonb_typeof(source->'calendar')
       IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_CALENDAR_SOURCE';
    END IF;

    SELECT COALESCE(jsonb_agg(
        item || jsonb_build_object(
            'pinned',EXISTS (
                SELECT
                FROM moven_editorial.calendar_pins pin
                WHERE pin.position_date=(item->>'date')::date
                  AND pin.media_type=item->>'media'
                  AND pin.tmdb_id=(item->>'id')::bigint
            )
        ) ORDER BY ord
    ),'[]'::jsonb)
    INTO rows
    FROM jsonb_array_elements(source->'calendar')
         WITH ORDINALITY AS x(item,ord);

    RETURN jsonb_set(source,'{calendar}',rows);
END;
$inputs$;

ALTER FUNCTION moven_refresh_api.calendar_inputs()
OWNER TO postgres;

REVOKE ALL ON FUNCTION
    moven_refresh_api.calendar_inputs_without_pins()
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;

REVOKE ALL ON FUNCTION
    moven_refresh_api.calendar_inputs()
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
    moven_refresh_api.calendar_inputs()
TO moven_editorial_worker;

COMMIT;
