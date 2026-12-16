CREATE FUNCTION public.moven_editorial_admin_classic_catalog(
    p_date date,
    p_media text,
    p_search text,
    p_eligible_only boolean,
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
            v_today+8 AND v_today+365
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
                    FROM moven_editorial.editorial_history h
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

REVOKE ALL ON FUNCTION
    public.moven_editorial_admin_classic_catalog(
        date,text,text,boolean,integer,integer
    )
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.moven_editorial_admin_classic_catalog(
        date,text,text,boolean,integer,integer
    )
TO authenticated;
