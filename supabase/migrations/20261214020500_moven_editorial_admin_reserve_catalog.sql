CREATE FUNCTION public.moven_editorial_admin_reserve_catalog(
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
                nullif(btrim(w.payload->>'title'),''),
                nullif(btrim(c.payload->>'title'),''),
                nullif(btrim(w.payload->>'originalTitle'),'')
            ) AS title,

            w.payload->>'originalTitle' AS original_title,

            nullif(c.payload->>'title','')
                AS cached_title,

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
                    a.cached_title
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

REVOKE ALL ON FUNCTION
    public.moven_editorial_admin_reserve_catalog(
        text,text,text,text,numeric,integer,integer
    )
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.moven_editorial_admin_reserve_catalog(
        text,text,text,text,numeric,integer,integer
    )
TO authenticated;
