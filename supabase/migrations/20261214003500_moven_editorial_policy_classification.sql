BEGIN;

CREATE FUNCTION moven_editorial.classify_work(
    p_media text,
    p_rating numeric,
    p_votes bigint,
    p_version bigint
)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE
        WHEN p_media NOT IN ('movie','tv')
          OR p_rating IS NULL
          OR p_rating NOT BETWEEN 0 AND 10
          OR p_votes IS NULL OR p_votes < 0
        THEN NULL

        WHEN p_media = 'movie'
          AND p_rating >= movie_e_rating
          AND p_votes >= movie_e_votes
        THEN 'E'

        WHEN p_media = 'tv'
          AND p_rating >= tv_e_rating
          AND p_votes >= tv_e_votes
        THEN 'E'

        WHEN p_media = 'movie'
          AND p_rating >= movie_d_rating
          AND p_votes >= movie_d_votes
        THEN 'D'

        WHEN p_media = 'tv'
          AND p_rating >= tv_d_rating
          AND p_votes >= tv_d_votes
        THEN 'D'

        ELSE NULL
    END
    FROM moven_editorial.policy_versions
    WHERE id = p_version;
$$;

ALTER FUNCTION moven_editorial.classify_work(
    text,numeric,bigint,bigint
) OWNER TO postgres;

REVOKE ALL ON FUNCTION moven_editorial.classify_work(
    text,numeric,bigint,bigint
) FROM PUBLIC, anon, authenticated, service_role,
       moven_editorial_worker;

CREATE FUNCTION moven_editorial.active_policy_version()
RETURNS bigint
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT active_version
    FROM moven_editorial.policy_state
    WHERE singleton;
$$;

ALTER FUNCTION moven_editorial.active_policy_version()
OWNER TO postgres;

REVOKE ALL ON FUNCTION
moven_editorial.active_policy_version()
FROM PUBLIC, anon, authenticated, service_role,
     moven_editorial_worker;

CREATE FUNCTION moven_editorial.active_category(
    p_media text,
    p_rating numeric,
    p_votes bigint
)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT moven_editorial.classify_work(
        p_media,p_rating,p_votes,
        moven_editorial.active_policy_version()
    );
$$;

ALTER FUNCTION moven_editorial.active_category(
    text,numeric,bigint
) OWNER TO postgres;

REVOKE ALL ON FUNCTION moven_editorial.active_category(
    text,numeric,bigint
) FROM PUBLIC, anon, authenticated, service_role,
       moven_editorial_worker;

CREATE FUNCTION moven_editorial.policy_quota(
    p_media text,
    p_category text
)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE
        WHEN p_media IN ('movie','tv')
         AND p_category IN ('E','D')
        THEN (
            moven_editorial.active_policy()
            ->p_media->p_category->>'slots'
        )::integer
        ELSE NULL
    END;
$$;

ALTER FUNCTION moven_editorial.policy_quota(text,text)
OWNER TO postgres;

REVOKE ALL ON FUNCTION
moven_editorial.policy_quota(text,text)
FROM PUBLIC, anon, authenticated, service_role,
     moven_editorial_worker;

DO $migration$
DECLARE
    definition text;
    modified text;
BEGIN
    SELECT pg_get_functiondef(
        'moven_refresh_api.import_editorial_reserve()'
        ::regprocedure
    ) INTO definition;

    modified := replace(
        definition,
        $old$expected:=CASE
          WHEN rec.rating>=8 AND rec.votes>=(CASE WHEN rec.media_type='movie' THEN 3000 ELSE 1500 END) THEN 'E'
          WHEN rec.rating>=7.5 AND rec.votes>=(CASE WHEN rec.media_type='movie' THEN 2000 ELSE 1000 END) THEN 'D'
        END;$old$,
        $new$expected:=moven_editorial.active_category(
            rec.media_type,rec.rating,rec.votes
        );$new$
    );

    IF modified = definition THEN
        RAISE EXCEPTION 'RESERVE_POLICY_SOURCE_MISMATCH';
    END IF;

    EXECUTE modified;
END;
$migration$;

COMMIT;
