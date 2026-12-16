
ALTER TABLE moven_editorial.calendar_pins
ADD CONSTRAINT calendar_pins_editorial_evidence_required
CHECK (NOT is_editorial OR editorial_evidence IS NOT NULL);

CREATE FUNCTION moven_editorial.admin_ru_title(p jsonb)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path=pg_catalog,pg_temp
AS $title$
    SELECT coalesce(
        nullif(btrim(t->'data'->>'title'),''),
        nullif(btrim(t->'data'->>'name'),'')
    )
    FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(
            p#>'{translations,translations}'
        )='array'
        THEN p#>'{translations,translations}'
        ELSE '[]'::jsonb END
    ) t
    WHERE t->>'iso_639_1'='ru'
      AND coalesce(
          nullif(btrim(t->'data'->>'title'),''),
          nullif(btrim(t->'data'->>'name'),'')
      ) IS NOT NULL
    ORDER BY (t->>'iso_3166_1'='RU') DESC NULLS LAST
    LIMIT 1;
$title$;

CREATE FUNCTION moven_editorial.admin_display_title(p jsonb)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path=pg_catalog,pg_temp
AS $title$
    SELECT coalesce(
        moven_editorial.admin_ru_title(p),
        nullif(btrim(p->>'original_title'),''),
        nullif(btrim(p->>'original_name'),''),
        nullif(btrim(p->>'title'),''),
        nullif(btrim(p->>'name'),'')
    );
$title$;

ALTER FUNCTION moven_editorial.admin_ru_title(jsonb)
OWNER TO postgres;

ALTER FUNCTION moven_editorial.admin_display_title(jsonb)
OWNER TO postgres;

REVOKE ALL ON FUNCTION
    moven_editorial.admin_ru_title(jsonb),
    moven_editorial.admin_display_title(jsonb)
FROM PUBLIC,anon,authenticated,service_role;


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
                    moven_editorial.admin_ru_title(c.payload),
                    nullif(btrim(w.payload#>>'{localized,ru,title}'),''),
                    nullif(btrim(c.payload->>'original_title'),''),
                    nullif(btrim(c.payload->>'original_name'),''),
                    nullif(btrim(w.payload->>'originalTitle'),''),
                    nullif(btrim(c.payload->>'title'),''),
                    nullif(btrim(cc.payload->>'title'),''),
                    nullif(btrim(w.payload->>'title'),'')
                ),
                'originalTitle',coalesce(
                    nullif(btrim(c.payload->>'original_title'),''),
                    nullif(btrim(c.payload->>'original_name'),''),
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
                'isClassic', coalesce(p.is_classic,false),
                'isEditorial', coalesce(p.is_editorial,false),
                'editorialReason', p.editorial_reason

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

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
    v_today date := (now() AT TIME ZONE 'UTC')::date;
    v_result jsonb;
BEGIN
    PERFORM moven_editorial.require_admin();

    WITH days AS (
        SELECT v_today + n AS day
        FROM generate_series(0,7) AS g(n)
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
                    moven_editorial.admin_ru_title(c.payload),
                    nullif(btrim(w.payload#>>'{localized,ru,title}'),''),
                    nullif(btrim(c.payload->>'original_title'),''),
                    nullif(btrim(c.payload->>'original_name'),''),
                    nullif(btrim(w.payload->>'originalTitle'),''),
                    nullif(btrim(c.payload->>'title'),''),
                    nullif(btrim(cc.payload->>'title'),''),
                    nullif(btrim(w.payload->>'title'),'')
                ),
                'originalTitle',coalesce(
                    nullif(btrim(c.payload->>'original_title'),''),
                    nullif(btrim(c.payload->>'original_name'),''),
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
                'isClassic', coalesce(p.is_classic,false),
                'isEditorial', coalesce(p.is_editorial,false),
                'editorialReason', p.editorial_reason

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

        WHERE c.date BETWEEN v_today AND v_today + 7
    ),
    day_rows AS (
        SELECT
            d.day,
            jsonb_build_object(
                'date', d.day,
                'movie', m.item,
                'tv', t.item
            ) AS item
        FROM days d
        LEFT JOIN cards m
          ON m.date = d.day
         AND m.media_type = 'movie'
        LEFT JOIN cards t
          ON t.date = d.day
         AND t.media_type = 'tv'
    )
    SELECT jsonb_build_object(
        'date', v_today,
        'today', (
            SELECT item
            FROM day_rows
            WHERE day = v_today
        ),
        'nextSevenDays', (
            SELECT jsonb_agg(item ORDER BY day)
            FROM day_rows
            WHERE day > v_today
        )
    )
    INTO v_result;

    RETURN v_result;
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
 SELECT w.tmdb_id AS id,coalesce(
        nullif(btrim(w.payload#>>'{localized,ru,title}'),''),
        nullif(btrim(w.payload->>'originalTitle'),''),
        nullif(btrim(w.payload->>'title'),''),
        w.tmdb_id::text
    ) AS title,
    w.payload->>'originalTitle' AS "originalTitle",
    coalesce(
      nullif(cc.payload->>'poster_path',''),
      nullif(w.payload#>>'{detailSnapshot,poster_path}','')
    ) AS "posterPath",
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

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_reserve_catalog(
    p_media text,
    p_category text,
    p_status text,
    p_search text,
    p_min_rating numeric,
    p_limit integer,
    p_offset integer
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
    v_version bigint;
    v_search text;
    v_result jsonb;
BEGIN
    PERFORM moven_editorial.require_admin();

    IF (
        p_media IN ('movie','tv')
        AND (p_category IS NULL
             OR p_category IN ('E','D'))
        AND (p_status IS NULL OR p_status IN (
            'READY',
            'UNVERIFIED',
            'UNAVAILABLE',
            'BELOW_POLICY',
            'MISSING_METADATA',
            'NOT_READY'
        ))
        AND (
            p_min_rating IS NULL
            OR p_min_rating BETWEEN 0 AND 10
        )
        AND p_limit BETWEEN 1 AND 100
        AND p_offset BETWEEN 0 AND 10000
        AND length(coalesce(p_search,''))<=120
    ) IS NOT TRUE THEN
        RAISE EXCEPTION
            'EDITORIAL_INVALID_RESERVE_FILTER'
            USING ERRCODE='22023';
    END IF;

    v_version :=
        moven_editorial.active_policy_version();

    v_search := lower(btrim(coalesce(p_search,'')));

    WITH scores AS MATERIALIZED (
        SELECT *
        FROM moven_editorial.classic_scores()
        WHERE media_type=p_media
    ),
    ready AS MATERIALIZED (
        SELECT *
        FROM moven_editorial.policy_ready_pool(v_version)
        WHERE media_type=p_media
    ),
    events AS (
        SELECT o.tmdb_id,r.finished_at,r.run_id,
            false AS unavailable
        FROM moven_editorial.editorial_refresh_observations o
        JOIN moven_editorial.editorial_refresh_runs r
          USING(run_id)
        WHERE r.status='succeeded'
          AND o.media_type=p_media

        UNION ALL

        SELECT u.tmdb_id,r.finished_at,r.run_id,
            true AS unavailable
        FROM moven_editorial.editorial_refresh_unavailable u
        JOIN moven_editorial.editorial_refresh_runs r
          USING(run_id)
        WHERE r.status='succeeded'
          AND u.media_type=p_media
    ),
    latest AS MATERIALIZED (
        SELECT DISTINCT ON (tmdb_id)
            tmdb_id,finished_at,unavailable
        FROM events
        ORDER BY tmdb_id,
            finished_at DESC,run_id DESC,
            unavailable DESC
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
        nullif(btrim(w.payload#>>'{localized,ru,title}'),''),
        nullif(btrim(w.payload->>'originalTitle'),''),
        nullif(btrim(w.payload->>'title'),''),
        w.tmdb_id::text
    ) AS title,

            w.payload->>'originalTitle' AS original_title,

            nullif(c.payload->>'title','')
                AS cached_title,

            w.payload->>'title' AS stored_title,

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

            CASE WHEN s.tmdb_id IS NOT NULL THEN
                moven_editorial.classify_work(
                    p_media,s.rating,s.votes,v_version
                )
            END AS confirmed_category,

            (
                jsonb_typeof(w.payload->'detailSnapshot')
                    ='object'
                OR c.tmdb_id IS NOT NULL
            ) IS TRUE AS metadata,

            s.tmdb_id IS NOT NULL AS observed,

            coalesce(l.unavailable,false)
                AS unavailable,

            r.tmdb_id IS NOT NULL AS in_ready_pool,

            l.finished_at AS checked_at

        FROM moven_editorial.editorial_reserve w

        LEFT JOIN moven_editorial.catalog_cards c
          USING(media_type,tmdb_id)

        LEFT JOIN scores s
          USING(media_type,tmdb_id)

        LEFT JOIN ready r
          USING(media_type,tmdb_id)

        LEFT JOIN latest l
          ON l.tmdb_id=w.tmdb_id

        WHERE w.media_type=p_media
    ),
    assessed AS MATERIALIZED (
        SELECT p.*,
            coalesce(
                confirmed_rating,stored_rating
            ) AS display_rating,

            CASE
                WHEN unavailable THEN 'UNAVAILABLE'
                WHEN NOT observed THEN 'UNVERIFIED'
                WHEN confirmed_category IS NULL
                    THEN 'BELOW_POLICY'
                WHEN NOT metadata
                    THEN 'MISSING_METADATA'
                WHEN in_ready_pool THEN 'READY'
                ELSE 'NOT_READY'
            END AS status

        FROM pool p
    ),
    filtered AS MATERIALIZED (
        SELECT *
        FROM assessed a
        WHERE (
            p_category IS NULL
            OR a.stored_category=p_category
        )
        AND (
            p_status IS NULL
            OR a.status=p_status
        )
        AND (
            p_min_rating IS NULL
            OR a.display_rating>=p_min_rating
        )
        AND (
            v_search=''
            OR strpos(
                lower(concat_ws(
                    ' ',
                    a.title,
                    a.original_title,
                    a.cached_title,
                    a.stored_title
                )),
                v_search
            )>0
        )
    ),
    page AS (
        SELECT *
        FROM filtered
        ORDER BY display_rating DESC NULLS LAST,id
        LIMIT p_limit OFFSET p_offset
    )
    SELECT jsonb_build_object(
        'media',p_media,
        'activeVersion',v_version,
        'revision',
            moven_editorial.policy_revision(v_version),
        'categoryFilterBasis','stored',
        'limit',p_limit,
        'offset',p_offset,

        'summary',(
            SELECT jsonb_build_object(
                'total',count(*),
                'storedE',count(*) FILTER(
                    WHERE stored_category='E'
                ),
                'storedD',count(*) FILTER(
                    WHERE stored_category='D'
                ),
                'confirmed',count(*) FILTER(
                    WHERE observed
                ),
                'ready',count(*) FILTER(
                    WHERE status='READY'
                ),
                'unverified',count(*) FILTER(
                    WHERE status='UNVERIFIED'
                ),
                'unavailable',count(*) FILTER(
                    WHERE status='UNAVAILABLE'
                ),
                'belowPolicy',count(*) FILTER(
                    WHERE status='BELOW_POLICY'
                ),
                'missingMetadata',count(*) FILTER(
                    WHERE NOT metadata
                ),
                'missingMetadataStatus',count(*) FILTER(
                    WHERE status='MISSING_METADATA'
                ),
                'notReady',count(*) FILTER(
                    WHERE status='NOT_READY'
                ),
                'posters',count(*) FILTER(
                    WHERE poster_path IS NOT NULL
                ),
                'backdrops',count(*) FILTER(
                    WHERE backdrop_path IS NOT NULL
                )
            )
            FROM assessed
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
                    'confirmedCategory',confirmed_category,
                    'confirmedRating',confirmed_rating,
                    'confirmedVotes',confirmed_votes,
                    'displayRating',display_rating,
                    'metadata',metadata,
                    'observed',observed,
                    'status',status,
                    'checkedAt',checked_at
                )
                ORDER BY display_rating DESC NULLS LAST,id
            )
            FROM page
        ),'[]'::jsonb)
    )
    INTO v_result;

    RETURN v_result;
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
        nullif(btrim(w.payload#>>'{localized,ru,title}'),''),
        nullif(btrim(w.payload->>'originalTitle'),''),
        nullif(btrim(w.payload->>'title'),''),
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
                    w.payload#>>'{localized,ru,title}',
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
        'currentTitle',coalesce(
                (
                    SELECT nullif(
                        btrim(w.payload#>>'{localized,ru,title}'),''
                    )
                    FROM moven_editorial.editorial_works w
                    WHERE w.media_type=p_media
                      AND w.tmdb_id=v_position.tmdb_id
                ),
                v_position.payload->>'title'
            ),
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

CREATE OR REPLACE FUNCTION public.moven_editorial_admin_history(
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
 'previousTitle',moven_editorial.admin_display_title(c.previous_payload),
 'previousOriginalTitle',c.previous_payload->>'original_title',
 'replacementTitle',moven_editorial.admin_display_title(c.replacement_payload),
 'replacementOriginalTitle',c.replacement_payload->>'original_title',
 'previousCategory',c.previous_payload->>'editorialCategory','policyVersion',c.origin_policy) AS info
 FROM moven_editorial.calendar_replacements c WHERE p_feed='changes'
 AND (p_before IS NULL OR c.change_id<p_before) AND (p_media IS NULL OR c.media_type=p_media)
 AND (p_kind IS NULL OR c.origin=p_kind)
 UNION ALL
 SELECT a.id,a.created_at,a.action,a.actor_id,a.after_state->>'media',
 CASE
 WHEN a.action='calendar.editorial' THEN
 jsonb_build_object(
    'date',a.after_state->>'date',
    'previousId',a.after_state->'previousId',
    'replacementId',a.after_state->'replacementId',
    'previousTitle',moven_editorial.admin_display_title(r.previous_payload),
    'replacementTitle',moven_editorial.admin_display_title(r.replacement_payload),
    'previousOriginalTitle',r.previous_payload->>'original_title',
    'replacementOriginalTitle',r.replacement_payload->>'original_title',
    'category',a.after_state->>'category',
    'rating',a.after_state->'rating',
    'votes',a.after_state->'votes',
    'exception',a.after_state->'exception',
    'reason',coalesce(
        a.after_state->>'reason',
        a.after_state->>'editorialReason'
    ),
    'previousReason',a.after_state#>>'{previousEditorialPin,reason}',
    'pinned',a.after_state->'pinned'
 )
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
 FROM moven_editorial.admin_audit a
 LEFT JOIN LATERAL (
    SELECT c.previous_payload,c.replacement_payload
    FROM moven_editorial.calendar_replacements c
    WHERE a.action='calendar.editorial'
      AND c.actor_id=a.actor_id
      AND c.position_date::text=a.after_state->>'date'
      AND c.media_type=a.after_state->>'media'
      AND c.previous_id::text=a.after_state->>'previousId'
      AND c.replacement_id::text=a.after_state->>'replacementId'
      AND c.changed_at<=a.created_at
    ORDER BY c.change_id DESC
    LIMIT 1
 ) r ON true
 WHERE p_feed='actions'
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
