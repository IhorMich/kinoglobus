BEGIN;
-- This marker lives only as long as the administrative pin.
ALTER TABLE moven_editorial.calendar_pins ADD COLUMN is_classic boolean NOT NULL DEFAULT false;

CREATE FUNCTION moven_editorial.classic_check(m text, k bigint, lvl text, ver bigint, score numeric, n bigint)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $quality$
DECLARE w moven_editorial.editorial_works%ROWTYPE; card jsonb; floor_rating numeric; img jsonb; bg text;
BEGIN
 IF m IS NULL OR m NOT IN ('movie','tv') OR k IS NULL OR lvl IS NULL OR lvl NOT IN ('E','D')
    OR score IS NULL OR score NOT BETWEEN 0 AND 10 OR n IS NULL OR n<0 THEN RETURN false; END IF;
 floor_rating := (moven_editorial.policy_document(ver)->m->lvl->>'rating')::numeric;
 IF floor_rating IS NULL OR score<floor_rating OR
    (lvl='D' AND moven_editorial.classify_work(m,score,n,ver)='E') THEN RETURN false; END IF;
 SELECT * INTO w FROM moven_editorial.editorial_works WHERE media_type=m AND tmdb_id=k;
 IF NOT FOUND THEN RETURN false; END IF;
 img:=w.image_evidence;
 bg:=coalesce(img->>'backdrop',img->>'path');
 -- Accept only matching, positive evidence. Reject ambiguous dual keys.
 IF (bg ~ '^/[^/]+$'
    AND (NOT (img ? 'path') OR (img->>'path'=bg AND img->>'source'='tmdb'))
    AND (NOT (img ? 'backdrop') OR (img->>'backdrop'=bg AND img->>'media'=m AND img->>'id'=k::text AND img ? 'status'))
    AND (NOT (img ? 'id') OR img->>'id'=k::text)
    AND (NOT (img ? 'media') OR img->>'media'=m)
    AND (NOT (img ? 'status') OR img->>'status'='HD')
    AND (img ? 'path' OR img ? 'backdrop')) IS NOT TRUE THEN RETURN false; END IF;
 IF (w.release_date<=(statement_timestamp() AT TIME ZONE 'UTC')::date
   AND w.payload->'adult'='false'::jsonb AND w.payload->'id'=to_jsonb(k)
   AND w.payload->>'media'=m AND w.payload->>'release'=w.release_date::text
   AND w.image_evidence->'width'>='1280'::jsonb AND w.image_evidence->'height'>='720'::jsonb
   AND jsonb_typeof(w.image_evidence->'width')='number' AND jsonb_typeof(w.image_evidence->'height')='number'
   AND bg=w.payload->>'backdrop'
   AND (m='movie' OR (k<>4498 AND coalesce(w.payload->>'contentType',w.payload#>>'{detailSnapshot,type}') IN ('Scripted','Miniseries'))))
   IS NOT TRUE THEN RETURN false; END IF;
 card:=moven_editorial.policy_card_payload(w.payload,m,k,lvl,score,n);
 IF (card->'id'=to_jsonb(k) AND card->>'media_type'=m AND card->'adult'='false'::jsonb
   AND card->>'poster_path' ~ '^/[^/]+$' AND card->>'backdrop_path' ~ '^/[^/]+$'
   AND card->>'backdrop_path'=bg
   AND btrim(card->>'original_title')<>'' AND btrim(card->>'original_language')<>''
   AND card->>(CASE WHEN m='movie' THEN 'release_date' ELSE 'first_air_date' END)=w.release_date::text
   AND jsonb_typeof(card#>'{translations,translations}')='array') IS NOT TRUE THEN RETURN false; END IF;
 RETURN jsonb_array_length(card#>'{translations,translations}')=8 AND
 (SELECT count(DISTINCT t->>'iso_639_1')=8 FROM jsonb_array_elements(card#>'{translations,translations}') x(t)
 WHERE t->>'iso_639_1' IN ('de','en','es','fr','it','pl','ru','uk')
 AND jsonb_typeof(t#>'{data,overview}')='string' AND t#>>'{data,overview}' ~ '[^[:space:]]'
 AND t#>>'{data,overview}'=w.payload->'localized'->(t->>'iso_639_1')->>'overview');
EXCEPTION WHEN raise_exception OR data_exception THEN RETURN false;
END;
$quality$;
REVOKE ALL ON FUNCTION moven_editorial.classic_check(text,bigint,text,bigint,numeric,bigint)
 FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;

CREATE FUNCTION moven_editorial.classic_scores()
RETURNS TABLE(
    media_type text,
    tmdb_id bigint,
    rating numeric,
    votes bigint
)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $pool$
    WITH events AS (
        SELECT o.media_type,o.tmdb_id,
               o.rating,o.votes,
               r.finished_at,r.run_id,
               false AS unavailable
        FROM moven_editorial.editorial_refresh_observations o
        JOIN moven_editorial.editorial_refresh_runs r
            USING(run_id)
        WHERE r.status='succeeded'

        UNION ALL

        SELECT u.media_type,u.tmdb_id,
               NULL::numeric,NULL::bigint,
               r.finished_at,r.run_id,
               true
        FROM moven_editorial.editorial_refresh_unavailable u
        JOIN moven_editorial.editorial_refresh_runs r
            USING(run_id)
        WHERE r.status='succeeded'
    ),
    latest AS (
        SELECT DISTINCT ON (e.media_type,e.tmdb_id)
            e.*
        FROM events e
        ORDER BY e.media_type,e.tmdb_id,
                 e.finished_at DESC,e.run_id DESC,
                 e.unavailable DESC
    )
    SELECT w.media_type,w.tmdb_id,l.rating,l.votes
    FROM moven_editorial.editorial_works w
    JOIN latest l USING(media_type,tmdb_id)
    WHERE NOT l.unavailable
;
$pool$;

ALTER FUNCTION moven_editorial.classic_scores()
    OWNER TO postgres;

REVOKE ALL ON FUNCTION
    moven_editorial.classic_scores()
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;


-- Only pinned dates can carry an exception into a draft. Ordinary discovery and daily selection never read this pool.
CREATE FUNCTION moven_editorial.rebalance_pool(ver bigint)
RETURNS TABLE(media_type text,tmdb_id bigint,rating numeric,votes bigint,classic_date date,slot text)
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $plans$
 WITH fixed AS MATERIALIZED (
 SELECT p.media_type,p.tmdb_id,p.position_date,c.category
 FROM moven_editorial.calendar_pins p JOIN moven_editorial.editorial_calendar c
 ON c.media_type=p.media_type AND c.date=p.position_date AND c.tmdb_id=p.tmdb_id
 WHERE p.is_classic AND p.position_date BETWEEN
 (statement_timestamp() AT TIME ZONE 'UTC')::date+8 AND (statement_timestamp() AT TIME ZONE 'UTC')::date+365
 )
 SELECT r.media_type,r.tmdb_id,r.rating,r.votes,NULL::date,
 moven_editorial.classify_work(r.media_type,r.rating,r.votes,ver)
 FROM moven_editorial.policy_ready_pool(ver) r
 WHERE NOT EXISTS(SELECT FROM fixed f WHERE f.media_type=r.media_type AND f.tmdb_id=r.tmdb_id)
 UNION ALL
 SELECT f.media_type,f.tmdb_id,s.rating,s.votes,f.position_date,f.category
 FROM fixed f JOIN moven_editorial.classic_scores() s USING(media_type,tmdb_id)
 WHERE moven_editorial.classic_check(f.media_type,f.tmdb_id,f.category,ver,s.rating,s.votes);
$plans$;
REVOKE ALL ON FUNCTION moven_editorial.rebalance_pool(bigint) FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;

ALTER FUNCTION moven_editorial.policy_revision(bigint) RENAME TO policy_revision_before_classics;
CREATE FUNCTION moven_editorial.policy_revision(p_version bigint)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $rev$
 SELECT md5(jsonb_build_array(moven_editorial.policy_revision_before_classics(p_version),
 (SELECT jsonb_agg(jsonb_build_array(s.media_type,s.tmdb_id,s.rating,s.votes) ORDER BY s.media_type,s.tmdb_id)
 FROM moven_editorial.classic_scores() s),
 (SELECT jsonb_agg(jsonb_build_array(p.position_date,p.media_type,p.tmdb_id) ORDER BY p.position_date,p.media_type)
 FROM moven_editorial.calendar_pins p WHERE p.is_classic))::text);
$rev$;
REVOKE ALL ON FUNCTION moven_editorial.policy_revision(bigint) FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;

CREATE FUNCTION public.moven_editorial_admin_classic_preview(p_date date,p_media text,p_new_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $previewclassic$
DECLARE v bigint; c moven_editorial.editorial_calendar%ROWTYPE; d date:=(statement_timestamp() AT TIME ZONE 'UTC')::date;
  score numeric; n bigint; problem text;
BEGIN
 PERFORM moven_editorial.require_admin();
 v:=moven_editorial.active_policy_version();
 SELECT * INTO c FROM moven_editorial.editorial_calendar WHERE date=p_date AND media_type=p_media;
 SELECT s.rating,s.votes INTO score,n FROM moven_editorial.classic_scores() s WHERE s.media_type=p_media AND s.tmdb_id=p_new_id;
 problem:=CASE
 WHEN (p_date BETWEEN d+8 AND d+365) IS NOT TRUE THEN 'EDITORIAL_DATE_PROTECTED'
 WHEN c.tmdb_id IS NULL THEN 'EDITORIAL_POSITION_MISSING'
 WHEN EXISTS(SELECT FROM moven_editorial.calendar_pins WHERE position_date=p_date AND media_type=p_media) THEN 'EDITORIAL_POSITION_PINNED'
 WHEN c.tmdb_id=p_new_id THEN 'EDITORIAL_SAME_WORK'
 WHEN score IS NULL THEN 'EDITORIAL_CANDIDATE_UNAVAILABLE'
 WHEN NOT moven_editorial.classic_check(p_media,p_new_id,c.category,v,score,n) THEN 'EDITORIAL_CLASSIC_NOT_ELIGIBLE'
 WHEN EXISTS(SELECT FROM moven_editorial.editorial_calendar WHERE media_type=p_media AND tmdb_id=p_new_id AND abs(date-p_date)<365)
   OR EXISTS(SELECT FROM moven_editorial.editorial_history WHERE media_type=p_media AND tmdb_id=p_new_id AND abs(date-p_date)<365)
 THEN 'EDITORIAL_EARLY_REPEAT' END;
 RETURN jsonb_build_object('date',p_date,'media',p_media,'id',p_new_id,'expectedId',c.tmdb_id,
 'category',c.category,'rating',score,'votes',n,'eligible',problem IS NULL,'reason',problem,
 'revision',moven_editorial.policy_revision(v));
END;
$previewclassic$;
REVOKE ALL ON FUNCTION public.moven_editorial_admin_classic_preview(date,text,bigint) FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;
GRANT EXECUTE ON FUNCTION public.moven_editorial_admin_classic_preview(date,text,bigint) TO authenticated;



CREATE FUNCTION public.moven_editorial_admin_place_classic(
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
        source_revision
    )
    VALUES(
        p_date,p_media,category_new,
        prior.tmdb_id,p_new_id,
        prior.payload,card,p_revision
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

ALTER FUNCTION public.moven_editorial_admin_place_classic(
    date,text,bigint,bigint,text
) OWNER TO postgres;

REVOKE ALL ON FUNCTION
    public.moven_editorial_admin_place_classic(
        date,text,bigint,bigint,text
    )
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
    public.moven_editorial_admin_place_classic(
        date,text,bigint,bigint,text
    )
TO authenticated;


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
        IF expected IS DISTINCT FROM r.category AND NOT EXISTS (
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
            ) ORDER BY date,media_type)
            FROM moven_editorial.editorial_history
            WHERE date>=d-365
        ),'[]'::jsonb)
    );
END;
$preview$;



COMMIT;
