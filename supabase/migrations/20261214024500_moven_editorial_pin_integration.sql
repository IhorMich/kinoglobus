CREATE OR REPLACE FUNCTION public.moven_editorial_admin_policy_preview()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
                'category',p.slot,'classicDate',p.classic_date,
                'rating',p.rating,
                'votes',p.votes,
                'release',w.release_date,
                'genres',w.payload->'genres',
                'countries',w.payload->'countries'
            ) ORDER BY w.media_type,w.tmdb_id)
            FROM moven_editorial.editorial_works w
            JOIN moven_editorial.rebalance_pool(
                s.draft_version
            ) p USING(media_type,tmdb_id)
        ),'[]'::jsonb),
        'pins',COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'media',media_type,
                'date',position_date,'classic',is_classic,
                'editorial',is_editorial,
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
            ) ORDER BY date,media_type,tmdb_id)
            FROM moven_editorial.repeat_history
            WHERE date>=d-365
        ),'[]'::jsonb)
    );
END;
$function$;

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
        IF expected IS DISTINCT FROM r.category
        AND NOT EXISTS (
            SELECT FROM moven_editorial.calendar_pins pin
            JOIN moven_editorial.editorial_calendar c
              ON c.date=pin.position_date
             AND c.media_type=pin.media_type
             AND c.tmdb_id=pin.tmdb_id
            WHERE pin.is_editorial
              AND pin.position_date=r.date
              AND pin.media_type=r.media
              AND pin.tmdb_id=r.id
              AND c.category=r.category
              AND c.payload=r.payload
        )
        AND NOT EXISTS (
            SELECT FROM moven_editorial.calendar_pins pin
            JOIN moven_editorial.editorial_calendar c ON c.date=pin.position_date AND c.media_type=pin.media_type AND c.tmdb_id=pin.tmdb_id
            WHERE pin.is_classic AND pin.position_date=r.date AND pin.media_type=r.media
              AND pin.tmdb_id=r.id AND c.category=r.category AND c.payload=r.payload
              AND moven_editorial.classic_check(r.media,r.id,r.category,moven_editorial.active_policy_version(),score,votes)
        ) THEN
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
            'payload',CASE WHEN EXISTS(
                SELECT FROM moven_editorial.calendar_pins pin
                WHERE pin.position_date=x.date
                  AND pin.media_type=x.media
                  AND pin.tmdb_id=x.id
                  AND pin.is_editorial
            ) THEN (
                SELECT c.payload
                FROM moven_editorial.editorial_calendar c
                WHERE c.date=x.date
                  AND c.media_type=x.media
                  AND c.tmdb_id=x.id
                  AND c.category=x.category
            )
            ELSE moven_editorial.policy_card_payload(
                w.payload,x.media,x.id,
                x.category,p.rating,p.votes
            ) END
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

CREATE OR REPLACE FUNCTION moven_editorial.policy_revision(p_version bigint)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $rev$
 SELECT md5(jsonb_build_array(moven_editorial.policy_revision_before_classics(p_version),
 (SELECT jsonb_agg(jsonb_build_array(s.media_type,s.tmdb_id,s.rating,s.votes) ORDER BY s.media_type,s.tmdb_id)
 FROM moven_editorial.classic_scores() s),
 (SELECT jsonb_agg(jsonb_build_array(p.position_date,p.media_type,p.tmdb_id) ORDER BY p.position_date,p.media_type)
 FROM moven_editorial.calendar_pins p
        WHERE p.is_classic OR p.is_editorial))::text);
$rev$;

CREATE OR REPLACE FUNCTION moven_editorial.protect_calendar_pin()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $pin$
BEGIN
    IF OLD.date <
        (clock_timestamp() AT TIME ZONE 'UTC')::date
    THEN
        IF TG_OP='DELETE' THEN
            RETURN OLD;
        END IF;
        RETURN NEW;
    END IF;

    IF EXISTS (
        SELECT
        FROM moven_editorial.calendar_pins p
        WHERE p.position_date=OLD.date
          AND p.media_type=OLD.media_type
    ) THEN
        IF TG_OP='DELETE' THEN
            RAISE EXCEPTION 'EDITORIAL_POSITION_PINNED';
        END IF;

        IF NEW.tmdb_id IS DISTINCT FROM OLD.tmdb_id
           OR NEW.date IS DISTINCT FROM OLD.date
           OR NEW.media_type IS DISTINCT FROM OLD.media_type
        THEN
            RAISE EXCEPTION 'EDITORIAL_POSITION_PINNED';
        END IF;

        IF EXISTS(
            SELECT FROM moven_editorial.calendar_pins p
            WHERE p.position_date=OLD.date
              AND p.media_type=OLD.media_type
              AND p.is_editorial
        ) AND (
            NEW.category IS DISTINCT FROM OLD.category
            OR NEW.payload IS DISTINCT FROM OLD.payload
        ) THEN
            RAISE EXCEPTION 'EDITORIAL_SNAPSHOT_PROTECTED';
        END IF;
    END IF;

    IF TG_OP='DELETE' THEN
        RETURN OLD;
    END IF;

    RETURN NEW;
END;
$pin$;

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_set_pin(p_date date, p_media text, p_expected_id bigint, p_pinned boolean, p_revision text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
    actor uuid;
    d date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
    version bigint;
    current_id bigint;
    was_pinned boolean;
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

    LOCK TABLE moven_editorial.editorial_calendar
    IN SHARE ROW EXCLUSIVE MODE NOWAIT;

    LOCK TABLE moven_editorial.calendar_pins
    IN SHARE ROW EXCLUSIVE MODE NOWAIT;

    IF (p_date BETWEEN d AND d+365) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED';
    END IF;

    IF p_media IS NULL
       OR p_media NOT IN ('movie','tv')
       OR p_pinned IS NULL
       OR p_expected_id IS NULL THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_SELECTION';
    END IF;

    SELECT active_version INTO STRICT version
    FROM moven_editorial.policy_state
    WHERE singleton FOR SHARE;

    IF p_revision IS DISTINCT FROM
        moven_editorial.policy_revision(version) THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_INPUT';
    END IF;

    SELECT tmdb_id INTO current_id
    FROM moven_editorial.editorial_calendar
    WHERE date=p_date AND media_type=p_media;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EDITORIAL_POSITION_MISSING';
    END IF;

    IF current_id IS DISTINCT FROM p_expected_id THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_POSITION';
    END IF;

    SELECT EXISTS (
        SELECT FROM moven_editorial.calendar_pins
        WHERE position_date=p_date
          AND media_type=p_media
    ) INTO was_pinned;

    IF NOT p_pinned AND EXISTS(
        SELECT FROM moven_editorial.calendar_pins
        WHERE position_date=p_date
          AND media_type=p_media
          AND is_editorial
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_REPLACEMENT_REQUIRED';
    END IF;

    IF p_pinned THEN
        INSERT INTO moven_editorial.calendar_pins(
            position_date,media_type,tmdb_id,pinned_by
        )
        VALUES(p_date,p_media,current_id,actor)
        ON CONFLICT(position_date,media_type)
        DO NOTHING;
    ELSE
        DELETE FROM moven_editorial.calendar_pins
        WHERE position_date=p_date
          AND media_type=p_media;
    END IF;

    outcome := jsonb_build_object(
        'date',p_date,
        'media',p_media,
        'id',current_id,
        'pinned',p_pinned,
        'changed',was_pinned IS DISTINCT FROM p_pinned,
        'revision',moven_editorial.policy_revision(version)
    );

    IF was_pinned IS DISTINCT FROM p_pinned THEN
        INSERT INTO moven_editorial.admin_audit(
            actor_id,action,before_state,after_state
        )
        VALUES(
            actor,
            CASE WHEN p_pinned
                THEN 'calendar.pin'
                ELSE 'calendar.unpin'
            END,
            jsonb_build_object(
                'date',p_date,
                'media',p_media,
                'id',current_id,
                'pinned',was_pinned
            ),
            outcome
        );
    END IF;

    RETURN outcome;
END;
$function$;

CREATE OR REPLACE FUNCTION moven_editorial.rebalance_pool(ver bigint)
RETURNS TABLE(media_type text,tmdb_id bigint,rating numeric,votes bigint,classic_date date,slot text)
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $plans$
 WITH fixed AS MATERIALIZED (
 SELECT p.media_type,p.tmdb_id,p.position_date,c.category,
        p.is_editorial,c.payload
 FROM moven_editorial.calendar_pins p JOIN moven_editorial.editorial_calendar c
 ON c.media_type=p.media_type AND c.date=p.position_date AND c.tmdb_id=p.tmdb_id
 WHERE (p.is_classic OR p.is_editorial) AND p.position_date BETWEEN
 (statement_timestamp() AT TIME ZONE 'UTC')::date+8 AND (statement_timestamp() AT TIME ZONE 'UTC')::date+365
 )
 SELECT r.media_type,r.tmdb_id,r.rating,r.votes,NULL::date,
 moven_editorial.classify_work(r.media_type,r.rating,r.votes,ver)
 FROM moven_editorial.policy_ready_pool(ver) r
 WHERE NOT EXISTS(SELECT FROM fixed f WHERE f.media_type=r.media_type AND f.tmdb_id=r.tmdb_id)
 UNION ALL
 SELECT f.media_type,f.tmdb_id,s.rating,s.votes,f.position_date,f.category
 FROM fixed f JOIN moven_editorial.classic_scores() s USING(media_type,tmdb_id)
 WHERE NOT f.is_editorial
      AND moven_editorial.classic_check(
          f.media_type,f.tmdb_id,f.category,ver,s.rating,s.votes
      )
    UNION ALL
    SELECT f.media_type,f.tmdb_id,
        (f.payload->>'vote_average')::numeric,
        (f.payload->>'vote_count')::bigint,
        f.position_date,f.category
    FROM fixed f
    WHERE f.is_editorial;
$plans$;
