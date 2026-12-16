
CREATE VIEW moven_editorial.repeat_history AS

SELECT date,media_type,tmdb_id
FROM moven_editorial.editorial_history

UNION

SELECT position_date,media_type,previous_id
FROM moven_editorial.calendar_replacements
WHERE origin IN ('manual','classic')
AND position_date =
    (changed_at AT TIME ZONE 'UTC')::date;

ALTER VIEW moven_editorial.repeat_history OWNER TO postgres;

REVOKE ALL ON moven_editorial.repeat_history
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;

CREATE INDEX calendar_replacements_repeat_idx
ON moven_editorial.calendar_replacements(
    media_type,previous_id,position_date
)
WHERE origin IN ('manual','classic');

-- Manual administration from today; automation remains protected.

CREATE TABLE moven_editorial.manual_calendar_write_guard (
    backend_pid integer PRIMARY KEY,
    transaction_id xid8 NOT NULL,
    position_date date NOT NULL,
    media_type text NOT NULL
        CHECK (media_type IN ('movie','tv')),
    previous_id bigint NOT NULL,
    replacement_id bigint NOT NULL,
    actor_id uuid NOT NULL
);

ALTER TABLE moven_editorial.manual_calendar_write_guard
    OWNER TO postgres;

ALTER TABLE moven_editorial.manual_calendar_write_guard
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON
    moven_editorial.manual_calendar_write_guard
FROM PUBLIC, anon, authenticated,
     service_role, moven_editorial_worker;

CREATE FUNCTION moven_editorial.manual_calendar_update_allowed(
    p_old_date date,
    p_old_media text,
    p_old_id bigint,
    p_new_date date,
    p_new_media text,
    p_new_id bigint
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT
        p_old_date=p_new_date
        AND p_old_media=p_new_media
        AND p_old_date >=
            (clock_timestamp() AT TIME ZONE 'UTC')::date
        AND EXISTS(
            SELECT 1
            FROM moven_editorial.manual_calendar_write_guard g
            WHERE g.backend_pid=pg_backend_pid()
              AND g.transaction_id=
                  pg_current_xact_id_if_assigned()
              AND g.position_date=p_old_date
              AND g.media_type=p_old_media
              AND g.previous_id=p_old_id
              AND g.replacement_id=p_new_id
              AND g.actor_id=auth.uid()
        );
$function$;

ALTER FUNCTION moven_editorial.manual_calendar_update_allowed(
    date,text,bigint,date,text,bigint
) OWNER TO postgres;

-- Read-only predicate. Grants no write permission.
GRANT EXECUTE ON FUNCTION
    moven_editorial.manual_calendar_update_allowed(
        date,text,bigint,date,text,bigint
    )
TO PUBLIC;

CREATE OR REPLACE FUNCTION moven_editorial.protect_calendar()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.date <= today + 7
           OR NEW.date <= today + 7 THEN
            IF NOT coalesce(
                moven_editorial.manual_calendar_update_allowed(
                    OLD.date,OLD.media_type,OLD.tmdb_id,
                    NEW.date,NEW.media_type,NEW.tmdb_id
                ),false
            ) THEN
                RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED'
                    USING ERRCODE = '22023';
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    IF OLD.date < today AND EXISTS (
        SELECT 1
        FROM moven_editorial.editorial_history h
        WHERE h.date = OLD.date
          AND h.media_type = OLD.media_type
          AND h.tmdb_id = OLD.tmdb_id
          AND h.payload = OLD.payload
    ) THEN
        RETURN OLD;
    END IF;

    IF OLD.date <= today + 7 THEN
        RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED'
            USING ERRCODE = '22023';
    END IF;

    RETURN OLD;
END;
$function$;

CREATE OR REPLACE FUNCTION moven_editorial.prevent_early_repeat()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
    IF NEW.date <= today + 7 THEN
        IF TG_OP <> 'UPDATE' THEN
            RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED'
                USING ERRCODE = '22023';
        END IF;

        IF NOT coalesce(
            moven_editorial.manual_calendar_update_allowed(
                OLD.date,OLD.media_type,OLD.tmdb_id,
                NEW.date,NEW.media_type,NEW.tmdb_id
            ),false
        ) THEN
            RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED'
                USING ERRCODE = '22023';
        END IF;
    END IF;

    PERFORM 1
    FROM moven_editorial.editorial_works
    WHERE media_type = NEW.media_type
      AND tmdb_id = NEW.tmdb_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EDITORIAL_WORK_NOT_FOUND';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM moven_editorial.repeat_history h
        WHERE h.media_type = NEW.media_type
          AND h.tmdb_id = NEW.tmdb_id
          AND abs(h.date - NEW.date) < 365
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_REPEAT_TOO_EARLY'
            USING ERRCODE = '22023';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF EXISTS (
            SELECT 1
            FROM moven_editorial.editorial_calendar c
            WHERE c.media_type = NEW.media_type
              AND c.tmdb_id = NEW.tmdb_id
              AND abs(c.date - NEW.date) < 365
              AND (c.date, c.media_type)
                  <> (OLD.date, OLD.media_type)
        ) THEN
            RAISE EXCEPTION 'EDITORIAL_REPEAT_TOO_EARLY'
                USING ERRCODE = '22023';
        END IF;
    ELSE
        IF EXISTS (
            SELECT 1
            FROM moven_editorial.editorial_calendar c
            WHERE c.media_type = NEW.media_type
              AND c.tmdb_id = NEW.tmdb_id
              AND abs(c.date - NEW.date) < 365
        ) THEN
            RAISE EXCEPTION 'EDITORIAL_REPEAT_TOO_EARLY'
                USING ERRCODE = '22023';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_replace(p_date date, p_media text, p_expected_id bigint, p_new_id bigint, p_revision text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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

    IF (p_date BETWEEN d AND d+365) IS NOT TRUE THEN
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
        SELECT FROM moven_editorial.repeat_history h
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

    IF p_date<=d+7 THEN
        INSERT INTO moven_editorial.manual_calendar_write_guard(
            backend_pid,transaction_id,
            position_date,media_type,
            previous_id,replacement_id,actor_id
        )
        VALUES(
            pg_backend_pid(),pg_current_xact_id(),
            p_date,p_media,
            prior.tmdb_id,p_new_id,actor
        );
    END IF;

    UPDATE moven_editorial.editorial_calendar
    SET tmdb_id=p_new_id,
        payload=card
    WHERE date=p_date AND media_type=p_media;

    DELETE FROM moven_editorial.manual_calendar_write_guard
    WHERE backend_pid=pg_backend_pid()
      AND transaction_id=pg_current_xact_id();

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
$function$;

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_reserve(p_media text, p_date date, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_category text DEFAULT NULL::text, p_available_only boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
 d date:=(statement_timestamp() AT TIME ZONE 'UTC')::date;
 ver bigint;
 slot_id bigint;
 slot_cat text;
 blocked text;
 result jsonb;
BEGIN
 PERFORM moven_editorial.require_admin();
 IF (p_media IN ('movie','tv') AND p_date BETWEEN d AND d+365
 AND p_limit BETWEEN 1 AND 100 AND p_offset>=0 AND p_available_only IS NOT NULL
 AND (p_category IS NULL OR p_category IN ('E','D'))) IS NOT TRUE THEN
 RAISE EXCEPTION 'EDITORIAL_INVALID_RESERVE_FILTER'; END IF;
 ver:=moven_editorial.active_policy_version();
 SELECT c.tmdb_id,c.category INTO slot_id,slot_cat FROM moven_editorial.editorial_calendar c
 WHERE c.media_type=p_media AND c.date=p_date;
 blocked:=CASE WHEN p_date<d THEN 'PROTECTED'
 WHEN slot_id IS NULL THEN 'NO_POSITION'
 WHEN EXISTS(SELECT FROM moven_editorial.calendar_pins p WHERE p.media_type=p_media AND p.position_date=p_date) THEN 'PINNED' END;
 WITH scores AS MATERIALIZED (SELECT * FROM moven_editorial.classic_scores()),
 ready AS MATERIALIZED (SELECT * FROM moven_editorial.policy_ready_pool(ver)),
 pool AS MATERIALIZED (
 SELECT w.tmdb_id AS id,coalesce(nullif(btrim(w.payload->>'title'),''),w.payload->>'originalTitle') AS title,
 w.category AS stored_category,w.rating AS stored_rating,w.votes AS stored_votes,
 w.release_date AS released,s.rating,s.votes,
 CASE WHEN s.tmdb_id IS NOT NULL THEN moven_editorial.classify_work(p_media,s.rating,s.votes,ver) END AS category,
 (jsonb_typeof(w.payload->'detailSnapshot')='object' OR cc.tmdb_id IS NOT NULL) IS TRUE AS metadata,
 r.tmdb_id IS NOT NULL AS in_pool,
 EXISTS(SELECT FROM moven_editorial.repeat_history h WHERE h.media_type=p_media AND h.tmdb_id=w.tmdb_id AND abs(h.date-p_date)<365) AS recent,
 CASE WHEN s.tmdb_id IS NOT NULL THEN 'OBSERVED'
 WHEN EXISTS(SELECT FROM moven_editorial.editorial_refresh_unavailable u
 JOIN moven_editorial.editorial_refresh_runs f USING(run_id)
 WHERE f.status='succeeded' AND u.media_type=p_media AND u.tmdb_id=w.tmdb_id) THEN 'UNAVAILABLE'
 ELSE 'UNVERIFIED' END AS evidence
 FROM moven_editorial.editorial_works w
 LEFT JOIN scores s USING(media_type,tmdb_id)
 LEFT JOIN ready r USING(media_type,tmdb_id)
 LEFT JOIN moven_editorial.catalog_cards cc USING(media_type,tmdb_id)
 WHERE w.media_type=p_media AND NOT EXISTS(SELECT FROM moven_editorial.editorial_calendar c
 WHERE c.media_type=p_media AND c.tmdb_id=w.tmdb_id)
 ), assessed AS MATERIALIZED (
 SELECT x.*, CASE WHEN evidence<>'OBSERVED' THEN evidence
 WHEN category IS NULL THEN 'BELOW_POLICY'
 WHEN NOT metadata THEN 'MISSING_METADATA'
 WHEN NOT in_pool THEN 'NOT_READY'
 WHEN released IS NULL OR released>d THEN 'UNRELEASED'
 WHEN recent THEN 'REPEAT'
 WHEN moven_editorial.classic_check(p_media,id,category,ver,rating,votes) IS NOT TRUE THEN 'INVALID_CARD'
 END AS issue FROM pool x
 ), items AS MATERIALIZED (
 SELECT a.*,coalesce(issue,blocked,CASE WHEN category IS DISTINCT FROM slot_cat THEN 'CATEGORY_MISMATCH' END) AS reason
 FROM assessed a
 ), filtered AS MATERIALIZED (
 SELECT * FROM items WHERE (p_category IS NULL OR category=p_category)
 AND (NOT p_available_only OR reason IS NULL)
 ), page AS (
 SELECT * FROM filtered ORDER BY (reason IS NULL) DESC,rating DESC NULLS LAST,id LIMIT p_limit OFFSET p_offset
 )
 SELECT jsonb_build_object('media',p_media,'date',p_date,'today',d,'positionId',slot_id,'positionCategory',slot_cat,
 'blocked',blocked,'version',ver,'revision',moven_editorial.policy_revision(ver),
 'reserve',count(*),'missingMetadata',count(*) FILTER(WHERE NOT metadata),
 'unverified',count(*) FILTER(WHERE evidence='UNVERIFIED'),
 'available',count(*) FILTER(WHERE reason IS NULL),
 'eligibleE',count(*) FILTER(WHERE issue IS NULL AND category='E'),
 'eligibleD',count(*) FILTER(WHERE issue IS NULL AND category='D'),
 'quotaE',moven_editorial.policy_quota(p_media,'E'),'quotaD',moven_editorial.policy_quota(p_media,'D'),
 'scheduled365',(SELECT count(*) FROM moven_editorial.editorial_calendar c WHERE c.media_type=p_media AND c.date BETWEEN d+1 AND d+365),
 'filtered',(SELECT count(*) FROM filtered),
 'items',coalesce((SELECT jsonb_agg(to_jsonb(z) ORDER BY (z.reason IS NULL) DESC,z.rating DESC NULLS LAST,z.id) FROM page z),'[]'::jsonb))
 INTO result FROM items;
 RETURN result;
END;
$function$;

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

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_calendar(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
    v_today date := (now() AT TIME ZONE 'UTC')::date;
    v_month date;
    v_end date;
    v_first date;
    v_last date;
    v_version bigint;
    v_revision text;
    v_result jsonb;
BEGIN
    PERFORM moven_editorial.require_admin();

    IF p_month IS NULL
       OR NOT isfinite(p_month)
       OR p_month < DATE '1900-01-01'
       OR p_month >= DATE '9999-01-01' THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_MONTH'
            USING ERRCODE = '22023';
    END IF;

    v_month := date_trunc(
        'month', p_month::timestamp
    )::date;

    v_end := (
        v_month + interval '1 month'
    )::date - 1;

    SELECT min(date),max(date)
    INTO v_first,v_last
    FROM moven_editorial.editorial_calendar;

    SELECT active_version
    INTO STRICT v_version
    FROM moven_editorial.policy_state
    WHERE singleton;

    v_revision :=
        moven_editorial.policy_revision(v_version);

    WITH days AS (
        SELECT v_month + n AS day
        FROM generate_series(
            0,v_end-v_month
        ) AS g(n)
    ),
    cards AS (
        SELECT
            c.date,
            c.media_type,
            jsonb_build_object(
                'tmdbId', c.tmdb_id,
                'mediaType', c.media_type,
                'category', c.category,

                'title', coalesce(
                    nullif(btrim(c.payload->>'title'),''),
                    nullif(btrim(cc.payload->>'title'),''),
                    nullif(btrim(w.payload->>'title'),''),
                    nullif(btrim(
                        w.payload#>>'{detailSnapshot,title}'
                    ),''),
                    nullif(btrim(
                        w.payload#>>'{detailSnapshot,name}'
                    ),''),
                    nullif(btrim(w.payload->>'originalTitle'),'')
                ),

                'posterPath', coalesce(
                    nullif(c.payload->>'poster_path',''),
                    nullif(cc.payload->>'poster_path',''),
                    nullif(
                        w.payload#>>'{detailSnapshot,poster_path}',
                        ''
                    )
                ),

                'backdropPath', coalesce(
                    nullif(c.payload->>'backdrop_path',''),
                    nullif(cc.payload->>'backdrop_path',''),
                    nullif(w.payload->>'backdrop',''),
                    nullif(
                        w.payload#>>'{detailSnapshot,backdrop_path}',
                        ''
                    )
                ),

                'rating', coalesce(
                    CASE
                        WHEN jsonb_typeof(
                            c.payload->'vote_average'
                        ) = 'number'
                        THEN (c.payload->>'vote_average')::numeric
                    END,
                    CASE
                        WHEN jsonb_typeof(
                            cc.payload->'vote_average'
                        ) = 'number'
                        THEN (cc.payload->>'vote_average')::numeric
                    END,
                    w.rating
                ),

                'votes', coalesce(
                    CASE
                        WHEN jsonb_typeof(
                            c.payload->'vote_count'
                        ) = 'number'
                        THEN (c.payload->>'vote_count')::numeric
                    END,
                    CASE
                        WHEN jsonb_typeof(
                            cc.payload->'vote_count'
                        ) = 'number'
                        THEN (cc.payload->>'vote_count')::numeric
                    END,
                    w.votes
                ),

                'pinned', p.tmdb_id IS NOT NULL,
                'isClassic', coalesce(p.is_classic,false)

            ) AS item

        FROM moven_editorial.editorial_calendar c

        LEFT JOIN moven_editorial.editorial_works w
          ON w.media_type = c.media_type
         AND w.tmdb_id = c.tmdb_id

        LEFT JOIN moven_editorial.catalog_cards cc
          ON cc.media_type = c.media_type
         AND cc.tmdb_id = c.tmdb_id

        LEFT JOIN moven_editorial.calendar_pins p
          ON p.position_date = c.date
         AND p.media_type = c.media_type
         AND p.tmdb_id = c.tmdb_id

        WHERE c.date BETWEEN v_month AND v_end
    ),

    day_rows AS (
        SELECT
            d.day,
            jsonb_build_object(
                'date',d.day,
                'dateProtected',NOT (
                    d.day BETWEEN
                        v_today AND v_today+365
                ),
                'automationProtected',NOT (
        d.day BETWEEN v_today+8 AND v_today+365
    ),
    'movie',m.item,
                'tv',t.item
            ) AS item
        FROM days d
        LEFT JOIN cards m
          ON m.date=d.day
         AND m.media_type='movie'
        LEFT JOIN cards t
          ON t.date=d.day
         AND t.media_type='tv'
    )
    SELECT jsonb_build_object(
        'today',v_today,
        'month',v_month,
        'firstDate',v_first,
        'lastDate',v_last,
        'activeVersion',v_version,
        'revision',v_revision,
        'days',coalesce(
            jsonb_agg(item ORDER BY day),
            '[]'::jsonb
        )
    )
    INTO v_result
    FROM day_rows;

    RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_place_classic(p_date date, p_media text, p_expected_id bigint, p_new_id bigint, p_revision text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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

    IF (p_date BETWEEN d AND d+365) IS NOT TRUE THEN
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
        SELECT FROM moven_editorial.repeat_history h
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

    IF p_date<=d+7 THEN
        INSERT INTO moven_editorial.manual_calendar_write_guard(
            backend_pid,transaction_id,
            position_date,media_type,
            previous_id,replacement_id,actor_id
        )
        VALUES(
            pg_backend_pid(),pg_current_xact_id(),
            p_date,p_media,
            prior.tmdb_id,p_new_id,actor
        );
    END IF;

    UPDATE moven_editorial.editorial_calendar
    SET tmdb_id=p_new_id,
        payload=card
    WHERE date=p_date AND media_type=p_media;

    DELETE FROM moven_editorial.manual_calendar_write_guard
    WHERE backend_pid=pg_backend_pid()
      AND transaction_id=pg_current_xact_id();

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
$function$;

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_classic_catalog(p_date date, p_media text, p_search text, p_eligible_only boolean, p_limit integer, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
    v_version bigint;
    v_today date :=
        (statement_timestamp() AT TIME ZONE 'UTC')::date;

    v_position moven_editorial.editorial_calendar%ROWTYPE;

    v_search text;
    v_blocked text;
    v_result jsonb;
BEGIN
    PERFORM moven_editorial.require_admin();

    IF (
        p_date IS NOT NULL
        AND p_media IN ('movie','tv')
        AND p_eligible_only IS NOT NULL
        AND p_limit BETWEEN 1 AND 100
        AND p_offset BETWEEN 0 AND 10000
        AND length(coalesce(p_search,''))<=120
    ) IS NOT TRUE THEN
        RAISE EXCEPTION
            'EDITORIAL_INVALID_CLASSIC_FILTER'
            USING ERRCODE='22023';
    END IF;

    v_version :=
        moven_editorial.active_policy_version();

    v_search :=
        lower(btrim(coalesce(p_search,'')));

    SELECT *
    INTO v_position
    FROM moven_editorial.editorial_calendar
    WHERE date=p_date
      AND media_type=p_media;

    v_blocked:=CASE
        WHEN p_date NOT BETWEEN
            v_today AND v_today+365
            THEN 'EDITORIAL_DATE_PROTECTED'

        WHEN v_position.tmdb_id IS NULL
            THEN 'EDITORIAL_POSITION_MISSING'

        WHEN EXISTS(
            SELECT 1
            FROM moven_editorial.calendar_pins
            WHERE position_date=p_date
              AND media_type=p_media
        )
            THEN 'EDITORIAL_POSITION_PINNED'
    END;

    WITH scores AS MATERIALIZED (
        SELECT *
        FROM moven_editorial.classic_scores()
        WHERE media_type=p_media
    ),
    pool AS MATERIALIZED (
        SELECT
            w.tmdb_id AS id,
            w.media_type,
            w.category AS stored_category,
            w.rating AS stored_rating,
            w.votes AS stored_votes,
            w.release_date AS released,

            coalesce(
                nullif(btrim(w.payload->>'title'),''),
                nullif(btrim(c.payload->>'title'),''),
                nullif(btrim(w.payload->>'originalTitle'),''),
                w.tmdb_id::text
            ) AS title,

            w.payload->>'originalTitle'
                AS original_title,

            coalesce(
                nullif(c.payload->>'poster_path',''),
                nullif(
                    w.payload#>>'{detailSnapshot,poster_path}',
                    ''
                )
            ) AS poster_path,

            coalesce(
                nullif(c.payload->>'backdrop_path',''),
                nullif(w.payload->>'backdrop',''),
                nullif(
                    w.payload#>>'{detailSnapshot,backdrop_path}',
                    ''
                )
            ) AS backdrop_path,

            s.rating AS confirmed_rating,
            s.votes AS confirmed_votes,

            NOT EXISTS(
                SELECT 1
                FROM moven_editorial.editorial_calendar x
                WHERE x.media_type=w.media_type
                  AND x.tmdb_id=w.tmdb_id
            ) AS in_reserve

        FROM moven_editorial.editorial_works w

        LEFT JOIN moven_editorial.catalog_cards c
          USING(media_type,tmdb_id)

        LEFT JOIN scores s
          USING(media_type,tmdb_id)

        WHERE w.media_type=p_media
          AND (
            v_search=''
            OR strpos(
                lower(concat_ws(
                    ' ',
                    w.payload->>'title',
                    w.payload->>'originalTitle',
                    c.payload->>'title'
                )),
                v_search
            )>0
          )
    ),
    assessed AS MATERIALIZED (
        SELECT p.*,
            CASE
                WHEN v_blocked IS NOT NULL
                    THEN v_blocked

                WHEN p.id=v_position.tmdb_id
                    THEN 'EDITORIAL_SAME_WORK'

                WHEN p.confirmed_rating IS NULL
                    THEN 'EDITORIAL_CANDIDATE_UNAVAILABLE'

                WHEN moven_editorial.classic_check(
                    p_media,p.id,v_position.category,
                    v_version,
                    p.confirmed_rating,p.confirmed_votes
                ) IS NOT TRUE
                    THEN 'EDITORIAL_CLASSIC_NOT_ELIGIBLE'

                WHEN EXISTS(
                    SELECT 1
                    FROM moven_editorial.editorial_calendar c
                    WHERE c.media_type=p_media
                      AND c.tmdb_id=p.id
                      AND abs(c.date-p_date)<365
                ) OR EXISTS(
                    SELECT 1
                    FROM moven_editorial.repeat_history h
                    WHERE h.media_type=p_media
                      AND h.tmdb_id=p.id
                      AND abs(h.date-p_date)<365
                )
                    THEN 'EDITORIAL_EARLY_REPEAT'
            END AS reason

        FROM pool p
    ),
    classified AS MATERIALIZED (
        SELECT a.*,

            a.reason IS NULL AS eligible,

            CASE WHEN a.reason IS NULL THEN
                moven_editorial.classify_work(
                    p_media,
                    a.confirmed_rating,
                    a.confirmed_votes,
                    v_version
                ) IS DISTINCT FROM v_position.category
            ELSE false
            END AS vote_exception,

            coalesce(
                a.confirmed_rating,a.stored_rating
            ) AS display_rating

        FROM assessed a
    ),
    filtered AS MATERIALIZED (
        SELECT *
        FROM classified
        WHERE NOT p_eligible_only OR eligible
    ),
    page AS (
        SELECT *
        FROM filtered
        ORDER BY eligible DESC,
            vote_exception DESC,
            display_rating DESC NULLS LAST,
            id
        LIMIT p_limit OFFSET p_offset
    )
    SELECT jsonb_build_object(
        'today',v_today,
        'date',p_date,
        'media',p_media,
        'activeVersion',v_version,
        'revision',
            moven_editorial.policy_revision(v_version),
        'expectedId',v_position.tmdb_id,
        'category',v_position.category,
        'currentTitle',v_position.payload->>'title',
        'currentPoster',v_position.payload->>'poster_path',
        'currentBackdrop',v_position.payload->>'backdrop_path',
        'blocked',v_blocked,
        'limit',p_limit,
        'offset',p_offset,

        'summary',(
            SELECT jsonb_build_object(
                'total',count(*),
                'confirmed',count(*) FILTER(
                    WHERE confirmed_rating IS NOT NULL
                ),
                'eligible',count(*) FILTER(
                    WHERE eligible
                ),
                'voteExceptions',count(*) FILTER(
                    WHERE vote_exception
                )
            )
            FROM classified
        ),

        'filtered',(
            SELECT count(*) FROM filtered
        ),

        'items',coalesce((
            SELECT jsonb_agg(
                jsonb_build_object(
                    'tmdbId',id,
                    'mediaType',media_type,
                    'title',title,
                    'originalTitle',original_title,
                    'posterPath',poster_path,
                    'backdropPath',backdrop_path,
                    'releaseDate',released,
                    'storedCategory',stored_category,
                    'storedRating',stored_rating,
                    'storedVotes',stored_votes,
                    'confirmedRating',confirmed_rating,
                    'confirmedVotes',confirmed_votes,
                    'inReserve',in_reserve,
                    'eligible',eligible,
                    'voteException',vote_exception,
                    'reason',reason
                )
                ORDER BY eligible DESC,
                    vote_exception DESC,
                    display_rating DESC NULLS LAST,
                    id
            )
            FROM page
        ),'[]'::jsonb)
    )
    INTO v_result;

    RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_classic_preview(p_date date, p_media text, p_new_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE v bigint; c moven_editorial.editorial_calendar%ROWTYPE; d date:=(statement_timestamp() AT TIME ZONE 'UTC')::date;
  score numeric; n bigint; problem text;
BEGIN
 PERFORM moven_editorial.require_admin();
 v:=moven_editorial.active_policy_version();
 SELECT * INTO c FROM moven_editorial.editorial_calendar WHERE date=p_date AND media_type=p_media;
 SELECT s.rating,s.votes INTO score,n FROM moven_editorial.classic_scores() s WHERE s.media_type=p_media AND s.tmdb_id=p_new_id;
 problem:=CASE
 WHEN (p_date BETWEEN d AND d+365) IS NOT TRUE THEN 'EDITORIAL_DATE_PROTECTED'
 WHEN c.tmdb_id IS NULL THEN 'EDITORIAL_POSITION_MISSING'
 WHEN EXISTS(SELECT FROM moven_editorial.calendar_pins WHERE position_date=p_date AND media_type=p_media) THEN 'EDITORIAL_POSITION_PINNED'
 WHEN c.tmdb_id=p_new_id THEN 'EDITORIAL_SAME_WORK'
 WHEN score IS NULL THEN 'EDITORIAL_CANDIDATE_UNAVAILABLE'
 WHEN NOT moven_editorial.classic_check(p_media,p_new_id,c.category,v,score,n) THEN 'EDITORIAL_CLASSIC_NOT_ELIGIBLE'
 WHEN EXISTS(SELECT FROM moven_editorial.editorial_calendar WHERE media_type=p_media AND tmdb_id=p_new_id AND abs(date-p_date)<365)
   OR EXISTS(SELECT FROM moven_editorial.repeat_history WHERE media_type=p_media AND tmdb_id=p_new_id AND abs(date-p_date)<365)
 THEN 'EDITORIAL_EARLY_REPEAT' END;
 RETURN jsonb_build_object('date',p_date,'media',p_media,'id',p_new_id,'expectedId',c.tmdb_id,
 'category',c.category,'rating',score,'votes',n,'eligible',problem IS NULL,'reason',problem,
 'revision',moven_editorial.policy_revision(v));
END;
$function$;


CREATE OR REPLACE FUNCTION moven_refresh_api.calendar_inputs_without_pins()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 WITH ref AS (SELECT (statement_timestamp() AT TIME ZONE 'UTC')::date AS d)
 SELECT jsonb_build_object(
   'today',d, 'revision',moven_editorial.calendar_token(),
    'policy',moven_editorial.active_policy(),
   'candidates',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'media',media_type,'id',tmdb_id,'category',moven_editorial.active_category(
        w.media_type,p.rating,p.votes
    ),'rating',p.rating,'votes',p.votes,
      'release',release_date,'genres',payload->'genres','countries',payload->'countries'
   ) ORDER BY media_type,tmdb_id) FROM moven_editorial.editorial_works w JOIN moven_editorial.rating_pool() p USING(media_type,tmdb_id)),'[]'::jsonb),
   'calendar',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'media',media_type,'id',tmdb_id,'date',date,'category',category
   ) ORDER BY date,media_type) FROM moven_editorial.editorial_calendar),'[]'::jsonb),
   'history',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'media',media_type,'id',tmdb_id,'date',date
   ) ORDER BY date,media_type,tmdb_id) FROM moven_editorial.repeat_history WHERE date >= d-365),'[]'::jsonb)
 ) FROM ref;
$function$;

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

CREATE OR REPLACE FUNCTION moven_editorial.calendar_token_without_policy()
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT md5(jsonb_build_array(
 (SELECT jsonb_agg(jsonb_build_array(media_type,tmdb_id,rating,votes) ORDER BY media_type,tmdb_id)
 FROM moven_editorial.rating_pool()),
    (SELECT jsonb_agg(jsonb_build_array(media_type,tmdb_id,xmin::text) ORDER BY media_type,tmdb_id)
       FROM moven_editorial.editorial_works),
    (SELECT jsonb_agg(jsonb_build_array(date,media_type,xmin::text) ORDER BY date,media_type)
       FROM moven_editorial.editorial_calendar),
    (SELECT jsonb_agg(jsonb_build_array(date,media_type,xmin::text) ORDER BY date,media_type)
       FROM moven_editorial.editorial_history),
    (SELECT jsonb_agg(
        jsonb_build_array(date,media_type,tmdb_id)
        ORDER BY date,media_type,tmdb_id
    ) FROM moven_editorial.repeat_history)
 )::text);
$function$;
