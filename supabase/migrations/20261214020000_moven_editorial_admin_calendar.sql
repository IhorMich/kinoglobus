CREATE FUNCTION public.moven_editorial_admin_calendar(
    p_month date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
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
                        v_today+8 AND v_today+365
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

REVOKE ALL ON FUNCTION
    public.moven_editorial_admin_calendar(date)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.moven_editorial_admin_calendar(date)
TO authenticated;
