BEGIN;
ALTER TABLE moven_editorial.calendar_replacements
 ADD COLUMN origin text NOT NULL DEFAULT 'unknown',
 ADD COLUMN actor_id uuid,
 ADD COLUMN origin_policy bigint,
 ADD CONSTRAINT replacement_origin_valid CHECK (
 (origin IN ('unknown','automatic') AND actor_id IS NULL AND origin_policy IS NULL)
 OR (origin IN ('manual','classic','policy') AND actor_id IS NOT NULL AND origin_policy IS NOT NULL));
CREATE OR REPLACE FUNCTION moven_refresh_api.commit_calendar(p_today date, p_entries jsonb, p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
    r record;
    current_row moven_editorial.editorial_calendar%ROWTYPE;
    n integer := 0;
    outcome jsonb;
BEGIN
    IF NOT pg_try_advisory_xact_lock(714209,7) THEN RAISE EXCEPTION 'EDITORIAL_EXTENSION_BUSY'; END IF;
    LOCK TABLE moven_editorial.editorial_calendar,moven_editorial.editorial_history
       IN SHARE ROW EXCLUSIVE MODE NOWAIT;
    LOCK TABLE moven_editorial.editorial_works,moven_editorial.editorial_refresh_runs,moven_editorial.editorial_refresh_observations,moven_editorial.editorial_refresh_unavailable IN SHARE MODE NOWAIT;
    IF p_token IS DISTINCT FROM moven_editorial.calendar_token() THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_INPUT';
    END IF;
    IF p_today IS DISTINCT FROM (clock_timestamp() AT TIME ZONE 'UTC')::date THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_DATE';
    END IF;
    IF jsonb_typeof(p_entries) IS DISTINCT FROM 'array' OR jsonb_array_length(p_entries)>28 THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_BATCH';
    END IF;
    IF EXISTS (SELECT FROM jsonb_to_recordset(p_entries) AS x(media text,date date,id bigint)
               GROUP BY media,date HAVING count(*)>1) THEN
        RAISE EXCEPTION 'EDITORIAL_DUPLICATE_POSITION';
    END IF;
    IF EXISTS (SELECT FROM jsonb_to_recordset(p_entries) x(media text,id bigint)
       WHERE NOT EXISTS (
        SELECT FROM moven_editorial.rating_pool() p
        WHERE p.media_type=x.media AND p.tmdb_id=x.id
    ))
       THEN RAISE EXCEPTION 'EDITORIAL_RATING_REVIEW'; END IF;
    FOR r IN SELECT * FROM jsonb_to_recordset(p_entries)
        AS x(media text,date date,id bigint,category text,payload jsonb,
             "previousId" bigint,"scanStart" date,"scanEnd" date)
        WHERE x."previousId" IS NOT NULL
    LOOP
        IF (r.date BETWEEN p_today+8 AND p_today+365) IS NOT TRUE THEN
            RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED';
        END IF;
        SELECT * INTO current_row FROM moven_editorial.editorial_calendar
        WHERE media_type=r.media AND date=r.date;
        IF NOT FOUND OR current_row.tmdb_id IS DISTINCT FROM r."previousId"
           OR current_row.category IS DISTINCT FROM r.category THEN
            RAISE EXCEPTION 'EDITORIAL_REPLACEMENT_CONFLICT';
        END IF;
        IF NOT EXISTS (
            SELECT FROM moven_editorial.editorial_works incoming
            JOIN moven_editorial.editorial_works prior ON prior.media_type=incoming.media_type
            WHERE incoming.media_type=r.media AND incoming.tmdb_id=r.id AND prior.tmdb_id=r."previousId"
              AND EXISTS (
        SELECT FROM moven_editorial.rating_pool() rp
        WHERE rp.media_type=incoming.media_type
          AND rp.tmdb_id=incoming.tmdb_id
          AND moven_editorial.active_category(
              rp.media_type,rp.rating,rp.votes
          )=r.category
    )
              AND r."scanStart"<=r."scanEnd" AND r."scanEnd"<=p_today
              AND incoming.release_date BETWEEN r."scanStart" AND r."scanEnd"
              AND prior.release_date<r."scanStart"
              AND incoming.release_date BETWEEN p_today-7 AND p_today-1
              AND prior.release_date<p_today-7
        ) OR EXISTS (
            SELECT FROM moven_editorial.editorial_calendar c
            WHERE c.media_type=r.media AND c.tmdb_id=r.id AND c.date>=p_today
        ) OR EXISTS (
            SELECT FROM jsonb_to_recordset(p_entries) AS b(media text,id bigint)
            WHERE b.media=r.media AND b.id=r."previousId"
        ) THEN
            RAISE EXCEPTION 'EDITORIAL_INVALID_PRIORITY';
        END IF;
        INSERT INTO moven_editorial.calendar_replacements
            (position_date,media_type,category,previous_id,replacement_id,previous_payload,replacement_payload,source_revision,origin,actor_id,origin_policy)
        VALUES (r.date,r.media,r.category,r."previousId",r.id,current_row.payload,r.payload,p_token,'automatic',NULL::uuid,NULL::bigint);
        DELETE FROM moven_editorial.editorial_calendar WHERE date=r.date AND media_type=r.media;
        n:=n+1;
    END LOOP;
    -- The existing writer rechecks identity, localized payloads, repeats, date protection and quotas.
    outcome:=moven_editorial.apply_calendar_extension(p_today,p_entries);
    RETURN outcome || jsonb_build_object('replaced',n);
END;
$function$;
CREATE OR REPLACE FUNCTION public.moven_editorial_admin_replace(
    p_date date,
    p_media text,
    p_expected_id bigint,
    p_new_id bigint,
    p_revision text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $replace$
DECLARE
    actor uuid;
    d date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
    version bigint;
    prior moven_editorial.editorial_calendar%ROWTYPE;
    candidate record;
    category_new text;
    card jsonb;
    outcome jsonb;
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
        moven_editorial.editorial_refresh_unavailable,
        moven_editorial.catalog_cards
    IN SHARE MODE NOWAIT;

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

    IF (p_date BETWEEN d+8 AND d+365) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED';
    END IF;

    IF p_media IS NULL
       OR p_media NOT IN ('movie','tv')
       OR p_new_id IS NULL
       OR p_new_id<=0 THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_SELECTION';
    END IF;

    SELECT * INTO prior
    FROM moven_editorial.editorial_calendar
    WHERE date=p_date AND media_type=p_media;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EDITORIAL_POSITION_MISSING';
    END IF;

    IF prior.tmdb_id IS DISTINCT FROM p_expected_id THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_POSITION';
    END IF;

    IF prior.tmdb_id=p_new_id THEN
        RAISE EXCEPTION 'EDITORIAL_SAME_WORK';
    END IF;

    SELECT w.payload,w.release_date,p.rating,p.votes
    INTO candidate
    FROM moven_editorial.policy_ready_pool(version) p
    JOIN moven_editorial.editorial_works w
        USING(media_type,tmdb_id)
    WHERE p.media_type=p_media
      AND p.tmdb_id=p_new_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EDITORIAL_CANDIDATE_UNAVAILABLE';
    END IF;

    IF (candidate.release_date<=d) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_UNRELEASED_WORK';
    END IF;

    category_new := moven_editorial.classify_work(
        p_media,candidate.rating,candidate.votes,version
    );

    IF category_new IS DISTINCT FROM prior.category THEN
        RAISE EXCEPTION 'EDITORIAL_CATEGORY_MISMATCH';
    END IF;

    IF EXISTS (
        SELECT FROM moven_editorial.editorial_calendar c
        WHERE c.media_type=p_media
          AND c.tmdb_id=p_new_id
          AND abs(c.date-p_date)<365
    ) OR EXISTS (
        SELECT FROM moven_editorial.editorial_history h
        WHERE h.media_type=p_media
          AND h.tmdb_id=p_new_id
          AND abs(h.date-p_date)<365
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_EARLY_REPEAT';
    END IF;

    card := moven_editorial.policy_card_payload(
        candidate.payload,p_media,p_new_id,
        category_new,candidate.rating,candidate.votes
    );

    UPDATE moven_editorial.editorial_calendar
    SET tmdb_id=p_new_id,
        payload=card
    WHERE date=p_date AND media_type=p_media;

    INSERT INTO moven_editorial.calendar_replacements(
        position_date,media_type,category,
        previous_id,replacement_id,
        previous_payload,replacement_payload,
        source_revision,origin,actor_id,origin_policy
    )
    VALUES(
        p_date,p_media,category_new,
        prior.tmdb_id,p_new_id,
        prior.payload,card,p_revision,'manual',actor,version
    );

    outcome := jsonb_build_object(
        'date',p_date,
        'media',p_media,
        'category',category_new,
        'previousId',prior.tmdb_id,
        'replacementId',p_new_id,
        'revision',moven_editorial.policy_revision(version)
    );

    INSERT INTO moven_editorial.admin_audit(
        actor_id,action,before_state,after_state
    )
    VALUES(
        actor,'calendar.replace',
        to_jsonb(prior),outcome
    );

    RETURN outcome;
END;
$replace$;
CREATE OR REPLACE FUNCTION public.moven_editorial_admin_place_classic(
    p_date date,
    p_media text,
    p_expected_id bigint,
    p_new_id bigint,
    p_revision text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $replace$
DECLARE
    actor uuid;
    d date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
    version bigint;
    prior moven_editorial.editorial_calendar%ROWTYPE;
    candidate record;
    category_new text;
    card jsonb;
    outcome jsonb;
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
        moven_editorial.editorial_refresh_unavailable,
        moven_editorial.catalog_cards
    IN SHARE MODE NOWAIT;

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

    IF (p_date BETWEEN d+8 AND d+365) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED';
    END IF;

    IF p_media IS NULL
       OR p_media NOT IN ('movie','tv')
       OR p_new_id IS NULL
       OR p_new_id<=0 THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_SELECTION';
    END IF;

    SELECT * INTO prior
    FROM moven_editorial.editorial_calendar
    WHERE date=p_date AND media_type=p_media;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EDITORIAL_POSITION_MISSING';
    END IF;

    IF prior.tmdb_id IS DISTINCT FROM p_expected_id THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_POSITION';
    END IF;

    IF prior.tmdb_id=p_new_id THEN
        RAISE EXCEPTION 'EDITORIAL_SAME_WORK';
    END IF;

    SELECT w.payload,w.release_date,p.rating,p.votes
    INTO candidate
    FROM moven_editorial.classic_scores() p
    JOIN moven_editorial.editorial_works w
        USING(media_type,tmdb_id)
    WHERE p.media_type=p_media
      AND p.tmdb_id=p_new_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EDITORIAL_CANDIDATE_UNAVAILABLE';
    END IF;

    IF (candidate.release_date<=d) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_UNRELEASED_WORK';
    END IF;

    category_new := prior.category;
    IF moven_editorial.classic_check(p_media,p_new_id,category_new,version,candidate.rating,candidate.votes) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_CLASSIC_NOT_ELIGIBLE';
    END IF;
    IF EXISTS (SELECT FROM moven_editorial.calendar_pins WHERE position_date=p_date AND media_type=p_media) THEN
        RAISE EXCEPTION 'EDITORIAL_POSITION_PINNED';
    END IF;

    IF EXISTS (
        SELECT FROM moven_editorial.editorial_calendar c
        WHERE c.media_type=p_media
          AND c.tmdb_id=p_new_id
          AND abs(c.date-p_date)<365
    ) OR EXISTS (
        SELECT FROM moven_editorial.editorial_history h
        WHERE h.media_type=p_media
          AND h.tmdb_id=p_new_id
          AND abs(h.date-p_date)<365
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_EARLY_REPEAT';
    END IF;

    card := moven_editorial.policy_card_payload(
        candidate.payload,p_media,p_new_id,
        category_new,candidate.rating,candidate.votes
    );

    UPDATE moven_editorial.editorial_calendar
    SET tmdb_id=p_new_id,
        payload=card
    WHERE date=p_date AND media_type=p_media;

    INSERT INTO moven_editorial.calendar_replacements(
        position_date,media_type,category,
        previous_id,replacement_id,
        previous_payload,replacement_payload,
        source_revision,origin,actor_id,origin_policy
    )
    VALUES(
        p_date,p_media,category_new,
        prior.tmdb_id,p_new_id,
        prior.payload,card,p_revision,'classic',actor,version
    );

    INSERT INTO moven_editorial.calendar_pins(position_date,media_type,tmdb_id,pinned_by,is_classic)
    VALUES(p_date,p_media,p_new_id,actor,true);
    outcome := jsonb_build_object(
        'classic',true,'pinned',true,'policyVersion',version,
        'rating',candidate.rating,'votes',candidate.votes,
        'voteException',moven_editorial.classify_work(p_media,candidate.rating,candidate.votes,version) IS DISTINCT FROM category_new,
        'date',p_date,
        'media',p_media,
        'category',category_new,
        'previousId',prior.tmdb_id,
        'replacementId',p_new_id,
        'revision',moven_editorial.policy_revision(version)
    );

    INSERT INTO moven_editorial.admin_audit(
        actor_id,action,before_state,after_state
    )
    VALUES(
        actor,'calendar.classic',
        to_jsonb(prior),outcome
    );

    RETURN outcome;
END;
$replace$;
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
        LEFT JOIN moven_editorial.rebalance_pool(
            p_draft
        ) p
        ON p.media_type=x.media AND p.tmdb_id=x.id AND (p.classic_date IS NULL OR p.classic_date=x.date)
        WHERE p.tmdb_id IS NULL
           OR (x.date BETWEEN
               p_today+8 AND p_today+365) IS NOT TRUE
           OR x.category IS DISTINCT FROM
              p.slot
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
    JOIN moven_editorial.rebalance_pool(p_draft) p
        ON p.media_type=x.media AND p.tmdb_id=x.id AND (p.classic_date IS NULL OR p.classic_date=x.date);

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
        source_revision,origin,actor_id,origin_policy
    )
    SELECT
        c.date,c.media_type,x.category,
        c.tmdb_id,x.id,c.payload,x.payload,
        p_revision,'policy',actor,p_draft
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
CREATE FUNCTION public.moven_editorial_admin_history(
 p_feed text,p_before bigint DEFAULT NULL,p_limit integer DEFAULT 50,
 p_media text DEFAULT NULL,p_kind text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $history$
DECLARE output jsonb;
BEGIN
 PERFORM moven_editorial.require_admin();
 IF (p_feed IN ('changes','actions') AND p_limit BETWEEN 1 AND 100
 AND (p_before IS NULL OR p_before>0) AND (p_media IS NULL OR p_media IN ('movie','tv'))
 AND (p_kind IS NULL OR length(p_kind) BETWEEN 1 AND 100)) IS NOT TRUE THEN
 RAISE EXCEPTION 'EDITORIAL_INVALID_HISTORY_FILTER'; END IF;
 WITH events AS (
 SELECT c.change_id AS seq,c.changed_at AS at_time,c.origin AS kind,c.actor_id AS actor,c.media_type AS media,
 jsonb_build_object('date',c.position_date,'category',c.category,'previousId',c.previous_id,'replacementId',c.replacement_id,
 'previousTitle',coalesce(nullif(c.previous_payload->>'title',''),c.previous_payload->>'original_title'),
 'replacementTitle',coalesce(nullif(c.replacement_payload->>'title',''),c.replacement_payload->>'original_title'),
 'previousCategory',c.previous_payload->>'editorialCategory','policyVersion',c.origin_policy) AS info
 FROM moven_editorial.calendar_replacements c WHERE p_feed='changes'
 AND (p_before IS NULL OR c.change_id<p_before) AND (p_media IS NULL OR c.media_type=p_media)
 AND (p_kind IS NULL OR c.origin=p_kind)
 UNION ALL
 SELECT a.id,a.created_at,a.action,a.actor_id,a.after_state->>'media',
 CASE
 WHEN a.action IN ('calendar.pin','calendar.unpin','calendar.replace','calendar.classic') THEN
 jsonb_build_object('date',a.after_state->>'date','id',a.after_state->'id','pinned',a.after_state->'pinned',
 'previousId',a.after_state->'previousId','replacementId',a.after_state->'replacementId',
 'category',a.after_state->>'category','voteException',a.after_state->'voteException',
 'rating',a.after_state->'rating','votes',a.after_state->'votes')
 WHEN a.action='automation.settings' THEN jsonb_build_object(
 'dailyBefore',a.before_state#>'{daily,enabled}','dailyAfter',a.after_state#>'{daily,enabled}',
 'weeklyBefore',a.before_state#>'{weekly,enabled}','weeklyAfter',a.after_state#>'{weekly,enabled}')
 WHEN a.action='automation.run' THEN jsonb_build_object('kind',a.after_state->>'kind','queued',a.after_state->'queued','status',a.after_state->>'status')
 WHEN a.action='policy.save_draft' THEN jsonb_build_object('active',a.before_state->'active','before',a.before_state->'draft','after',a.after_state->'draft')
 WHEN a.action='policy.activate' THEN jsonb_build_object('before',a.before_state,'after',a.after_state->'policy',
 'replaced',a.after_state#>'{outcome,replaced}','metadataUpdated',a.after_state#>'{outcome,metadataUpdated}','added',a.after_state#>'{outcome,added}')
 ELSE '{}'::jsonb END
 FROM moven_editorial.admin_audit a WHERE p_feed='actions'
 AND (p_before IS NULL OR a.id<p_before) AND (p_media IS NULL OR a.after_state->>'media'=p_media)
 AND (p_kind IS NULL OR a.action=p_kind)
 ), batch AS MATERIALIZED (SELECT * FROM events ORDER BY seq DESC LIMIT p_limit+1),
 page AS (SELECT * FROM batch ORDER BY seq DESC LIMIT p_limit)
 SELECT jsonb_build_object('feed',p_feed,'nextBefore',CASE WHEN (SELECT count(*) FROM batch)>p_limit THEN min(seq)::text END,
 'items',coalesce(jsonb_agg(jsonb_build_object('id',seq::text,'at',at_time,'kind',kind,'actorId',actor,'media',media,'details',info)
 ORDER BY seq DESC),'[]'::jsonb)) INTO output FROM page;
 RETURN output;
END;
$history$;
ALTER FUNCTION public.moven_editorial_admin_history(text,bigint,integer,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.moven_editorial_admin_history(text,bigint,integer,text,text)
 FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;
GRANT EXECUTE ON FUNCTION public.moven_editorial_admin_history(text,bigint,integer,text,text) TO authenticated;
COMMIT;
