
ALTER TABLE moven_editorial.calendar_pins
    ADD COLUMN is_editorial boolean NOT NULL DEFAULT false,
    ADD COLUMN editorial_reason text,
    ADD COLUMN editorial_evidence jsonb;

ALTER TABLE moven_editorial.calendar_pins
ADD CONSTRAINT calendar_pins_editorial_check CHECK(
    (
        is_editorial
        AND NOT is_classic
        AND editorial_reason IS NOT NULL
        AND length(btrim(editorial_reason)) BETWEEN 3 AND 240
        AND jsonb_typeof(editorial_evidence)='object'
    )
    OR (
        NOT is_editorial
        AND editorial_reason IS NULL
        AND editorial_evidence IS NULL
    )
);
CREATE FUNCTION public.moven_editorial_admin_place_tmdb(
        p_actor uuid,
        p_date date,
        p_media text,
        p_expected_id bigint,
        p_new_id bigint,
        p_revision text,
        p_work jsonb,
        p_image jsonb,
        p_reason text,
        p_accept_exception boolean
    )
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
    detail jsonb;
    score numeric;
    votes bigint;
    released date;
    normal_category text;
    is_exception boolean;
    old_sub text;
    old_claims text;
    category_new text;
    card jsonb;
    outcome jsonb;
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

    IF (
        length(btrim(p_reason)) BETWEEN 3 AND 240
        AND p_accept_exception IS NOT NULL
    ) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_REASON_REQUIRED';
    END IF;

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


    detail:=p_work->'detailSnapshot';

    IF (
        jsonb_typeof(p_work)='object'
        AND jsonb_typeof(detail)='object'
        AND p_work->'id'=to_jsonb(p_new_id)
        AND p_work->>'media'=p_media
        AND p_work->'adult'='false'::jsonb
        AND detail->'id'=to_jsonb(p_new_id)
        AND detail->'adult'='false'::jsonb
        AND jsonb_typeof(detail->'vote_average')='number'
        AND jsonb_typeof(detail->'vote_count')='number'
        AND jsonb_typeof(p_work->'localized')='object'
        AND jsonb_typeof(p_image)='object'
        AND p_image->>'source'='tmdb'
        AND p_image->>'path'=p_work->>'backdrop'
        AND p_image->>'path'=detail->>'backdrop_path'
        AND p_image->>'path' ~ '^/[A-Za-z0-9_-]+[.](jpg|jpeg|png|webp)$'
        AND jsonb_typeof(p_image->'width')='number'
        AND jsonb_typeof(p_image->'height')='number'
        AND (p_image->>'width')::numeric>=1280
        AND (p_image->>'height')::numeric>=720
        AND jsonb_typeof(p_work->'genres')='array'
        AND jsonb_typeof(p_work->'countries')='array'
        AND (
            p_media='movie'
            OR (
                p_new_id<>4498
                AND detail->>'type' IN ('Scripted','Miniseries')
            )
        )
    ) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_EVIDENCE';
    END IF;

    score:=(detail->>'vote_average')::numeric;
    votes:=(detail->>'vote_count')::bigint;
    released:=(detail->>CASE
        WHEN p_media='movie' THEN 'release_date'
        ELSE 'first_air_date'
    END)::date;

    IF (
        score BETWEEN 0 AND 10
        AND votes>=0
        AND (detail->>'vote_count')::numeric=votes
        AND released<=d
        AND p_work->>'release'=released::text
    ) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_EVIDENCE';
    END IF;

    category_new:=prior.category;

    normal_category:=moven_editorial.classify_work(
        p_media,score,votes,version
    );

    is_exception:=
        normal_category IS DISTINCT FROM category_new;

    IF is_exception AND NOT p_accept_exception THEN
        RAISE EXCEPTION 'EDITORIAL_EXCEPTION_CONFIRMATION_REQUIRED';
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


    card:=moven_editorial.policy_card_from_snapshot(
        p_work,p_media,p_new_id,
        category_new,score,votes
    );

    IF (
        card->'id'=to_jsonb(p_new_id)
        AND card->>'media_type'=p_media
        AND card->'adult'='false'::jsonb
        AND card->>'editorialCategory'=category_new
        AND card->'vote_average'=to_jsonb(score)
        AND card->'vote_count'=to_jsonb(votes)
        AND card->>'poster_path' ~ '^/[A-Za-z0-9_-]+[.](jpg|jpeg|png|webp)$'
        AND card->>'backdrop_path'=p_image->>'path'
        AND btrim(card->>'title')<>''
        AND btrim(card->>'original_title')<>''
        AND btrim(card->>'original_language')<>''
        AND btrim(card->>'overview')<>''
        AND card->>(CASE
            WHEN p_media='movie' THEN 'release_date'
            ELSE 'first_air_date'
        END)=released::text
        AND jsonb_typeof(card#>'{translations,translations}')='array'
    ) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_PAYLOAD';
    END IF;

    IF jsonb_array_length(
        card#>'{translations,translations}'
    )<>8 OR (
        SELECT count(DISTINCT t->>'iso_639_1')
        FROM jsonb_array_elements(
            card#>'{translations,translations}'
        ) x(t)
        WHERE t->>'iso_639_1' IN (
            'de','en','es','fr','it','pl','ru','uk'
        )
        AND jsonb_typeof(t#>'{data,overview}')='string'
        AND t#>>'{data,overview}' ~ '[^[:space:]]'
        AND t#>>'{data,overview}'=
            p_work->'localized'->(t->>'iso_639_1')->>'overview'
    )<>8 THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_TRANSLATIONS';
    END IF;

    INSERT INTO moven_editorial.editorial_works(
        media_type,tmdb_id,category,rating,votes,
        release_date,payload,image_evidence,source_sha256
    )
    VALUES(
        p_media,p_new_id,
        coalesce(normal_category,category_new),
        score,votes,released,p_work,p_image,
        encode(
            sha256(convert_to(
                jsonb_build_object(
                    'work',p_work,'image',p_image
                )::text,'UTF8'
            )),
            'hex'
        )
    )
    ON CONFLICT(media_type,tmdb_id) DO NOTHING;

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


    INSERT INTO moven_editorial.calendar_pins(
        position_date,media_type,tmdb_id,
        pinned_by,is_classic,is_editorial,
        editorial_reason,editorial_evidence
    )
    VALUES(
        p_date,p_media,p_new_id,
        actor,false,true,btrim(p_reason),
        jsonb_build_object(
            'work',p_work,'image',p_image
        )
    );

    outcome:=jsonb_build_object(
        'editorial',true,
        'pinned',true,
        'policyVersion',version,
        'rating',score,
        'votes',votes,
        'exception',is_exception,
        'normalCategory',normal_category,
        'reason',btrim(p_reason),
        'date',p_date,
        'media',p_media,
        'category',category_new,
        'previousId',prior.tmdb_id,
        'replacementId',p_new_id,
        'imageEvidence',p_image,
        'revision',moven_editorial.policy_revision(version)
    );

    INSERT INTO moven_editorial.admin_audit(
        actor_id,action,before_state,after_state
    )
    VALUES(
        actor,'calendar.editorial',
        to_jsonb(prior),outcome
    );

    PERFORM set_config(
        'request.jwt.claim.sub',coalesce(old_sub,''),true
    );

    PERFORM set_config(
        'request.jwt.claims',coalesce(old_claims,''),true
    );

    RETURN outcome;
END;
$function$;
ALTER FUNCTION public.moven_editorial_admin_place_tmdb(uuid,date,text,bigint,bigint,text,jsonb,jsonb,text,boolean) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.moven_editorial_admin_place_tmdb(uuid,date,text,bigint,bigint,text,jsonb,jsonb,text,boolean)
FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION public.moven_editorial_admin_place_tmdb(uuid,date,text,bigint,bigint,text,jsonb,jsonb,text,boolean) TO service_role;
