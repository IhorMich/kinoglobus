BEGIN;

CREATE OR REPLACE FUNCTION moven_editorial.apply_policy_rebalance(p_today date, p_entries jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    r record;
    w moven_editorial.editorial_works%ROWTYPE;
    n integer := 0;
    a integer;
    score numeric;
    votes bigint;
    expected text;
BEGIN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'EDITORIAL_ISOLATION_REQUIRED';
    END IF;
    IF NOT pg_try_advisory_xact_lock(714209, 7) THEN
        RAISE EXCEPTION 'EDITORIAL_EXTENSION_BUSY';
    END IF;
    LOCK TABLE moven_editorial.editorial_calendar,
               moven_editorial.editorial_history IN SHARE ROW EXCLUSIVE MODE NOWAIT;
    LOCK TABLE moven_editorial.editorial_works IN SHARE MODE NOWAIT;
    IF p_today IS DISTINCT FROM (clock_timestamp() AT TIME ZONE 'UTC')::date THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_DATE';
    END IF;
    IF jsonb_typeof(p_entries) IS DISTINCT FROM 'array' OR jsonb_array_length(p_entries) <> 716 THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_BATCH';
    END IF;
    a := moven_editorial.archive_elapsed_calendar();
    FOR r IN SELECT * FROM jsonb_to_recordset(p_entries)
        AS x(media text, date date, id bigint, category text, payload jsonb)
    LOOP
        IF (r.date BETWEEN p_today+8 AND p_today+365) IS NOT TRUE THEN
            RAISE EXCEPTION 'EDITORIAL_INVALID_POSITION';
        END IF;
        SELECT * INTO w FROM moven_editorial.editorial_works
        WHERE media_type=r.media AND tmdb_id=r.id;
        IF NOT FOUND OR w.release_date > p_today THEN
            RAISE EXCEPTION 'EDITORIAL_STALE_WORK';
        END IF;
        IF (r.payload @> jsonb_build_object('id',r.id,'media_type',r.media,
            'adult',false,'editorialCategory',r.category,
            CASE WHEN r.media='movie' THEN 'release_date' ELSE 'first_air_date' END,w.release_date)
            AND jsonb_typeof(r.payload->'vote_average')='number'
            AND jsonb_typeof(r.payload->'vote_count')='number'
            AND r.payload->>'poster_path' ~ '^/[^/]+$'
            AND r.payload->>'backdrop_path' ~ '^/[^/]+$'
            AND btrim(r.payload->>'original_title') <> ''
        ) IS NOT TRUE THEN
            RAISE EXCEPTION 'EDITORIAL_INVALID_PAYLOAD';
        END IF;
        score := (r.payload->>'vote_average')::numeric;
        votes := (r.payload->>'vote_count')::bigint;
        expected := moven_editorial.active_category(
            r.media,score,votes
        );
        IF expected IS DISTINCT FROM r.category THEN
            RAISE EXCEPTION 'EDITORIAL_REPLAN_REQUIRED';
        END IF;
        IF jsonb_array_length(r.payload #> '{translations,translations}') IS DISTINCT FROM 8 OR
            (SELECT count(DISTINCT t->>'iso_639_1')
             FROM jsonb_array_elements(r.payload #> '{translations,translations}') AS items(t)
             WHERE t->>'iso_639_1' IN ('de','en','es','fr','it','pl','ru','uk')
             AND jsonb_typeof(t #> '{data,overview}')='string'
             AND t #>> '{data,overview}' ~ '[^[:space:]]') <> 8 THEN
            RAISE EXCEPTION 'EDITORIAL_INVALID_TRANSLATIONS';
        END IF;
        IF EXISTS (SELECT FROM moven_editorial.editorial_calendar
                   WHERE date=r.date AND media_type=r.media) THEN
            IF NOT EXISTS (SELECT FROM moven_editorial.editorial_calendar
                 WHERE date=r.date AND media_type=r.media AND tmdb_id=r.id
                 AND category=r.category AND payload=r.payload) THEN
                RAISE EXCEPTION 'EDITORIAL_POSITION_CONFLICT';
            END IF;
            CONTINUE;
        END IF;
        INSERT INTO moven_editorial.editorial_calendar(date,media_type,tmdb_id,category,payload)
        VALUES (r.date,r.media,r.id,r.category,r.payload);
        n := n+1;
    END LOOP;
    IF (SELECT count(*) FROM moven_editorial.editorial_calendar WHERE date=p_today) <> 2
       OR (SELECT count(*) FROM moven_editorial.editorial_calendar
           WHERE date BETWEEN p_today+1 AND p_today+365) <> 730
       OR EXISTS (SELECT FROM moven_editorial.editorial_calendar WHERE date>p_today+365)
       OR EXISTS (SELECT FROM moven_editorial.editorial_calendar WHERE date>p_today
                  GROUP BY media_type HAVING count(*) FILTER (WHERE category='E')
                  <> moven_editorial.policy_quota(media_type,'E')) THEN
        RAISE EXCEPTION 'EDITORIAL_INCOMPLETE_OR_UNBALANCED';
    END IF;
    IF p_today <> (clock_timestamp() AT TIME ZONE 'UTC')::date THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_DATE';
    END IF;
    RETURN jsonb_build_object('inserted',n,'archived',a);
END;
$function$;

ALTER FUNCTION
    moven_editorial.apply_policy_rebalance(date,jsonb)
OWNER TO postgres;

REVOKE ALL ON FUNCTION
    moven_editorial.apply_policy_rebalance(date,jsonb)
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;

CREATE FUNCTION public.moven_editorial_admin_activate_policy(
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
       moven_editorial.calendar_token() THEN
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
        LEFT JOIN moven_editorial.policy_rating_pool(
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
           OR x.payload->'vote_average'
              IS DISTINCT FROM to_jsonb(p.rating)
           OR x.payload->'vote_count'
              IS DISTINCT FROM to_jsonb(p.votes)
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_PLAN';
    END IF;

    previous := moven_editorial.policy_document(
        s.active_version
    );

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
    WHERE c.tmdb_id IS DISTINCT FROM x.id
       OR c.category IS DISTINCT FROM x.category
       OR c.payload IS DISTINCT FROM x.payload;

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
        'changed',changed,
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

ALTER FUNCTION
    public.moven_editorial_admin_activate_policy(
        date,bigint,bigint,text,jsonb
    )
OWNER TO postgres;

REVOKE ALL ON FUNCTION
    public.moven_editorial_admin_activate_policy(
        date,bigint,bigint,text,jsonb
    )
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
    public.moven_editorial_admin_activate_policy(
        date,bigint,bigint,text,jsonb
    )
TO authenticated;

COMMIT;
