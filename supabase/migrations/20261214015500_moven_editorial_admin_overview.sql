CREATE FUNCTION public.moven_editorial_admin_overview()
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

REVOKE ALL ON FUNCTION
    public.moven_editorial_admin_overview()
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.moven_editorial_admin_overview()
TO authenticated;
