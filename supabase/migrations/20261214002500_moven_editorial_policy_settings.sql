BEGIN;

CREATE TABLE moven_editorial.policy_versions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    movie_e_rating numeric(3,2) NOT NULL,
    movie_e_votes bigint NOT NULL,
    movie_d_rating numeric(3,2) NOT NULL,
    movie_d_votes bigint NOT NULL,
    tv_e_rating numeric(3,2) NOT NULL,
    tv_e_votes bigint NOT NULL,
    tv_d_rating numeric(3,2) NOT NULL,
    tv_d_votes bigint NOT NULL,
    movie_e_percent integer NOT NULL,
    tv_e_percent integer NOT NULL,
    created_by uuid,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),

    CHECK (movie_e_rating BETWEEN 0 AND 10),
    CHECK (movie_d_rating BETWEEN 0 AND movie_e_rating),
    CHECK (tv_e_rating BETWEEN 0 AND 10),
    CHECK (tv_d_rating BETWEEN 0 AND tv_e_rating),

    CHECK (movie_d_votes >= 0),
    CHECK (movie_e_votes >= movie_d_votes),
    CHECK (tv_d_votes >= 0),
    CHECK (tv_e_votes >= tv_d_votes),

    CHECK (movie_e_percent BETWEEN 1 AND 99),
    CHECK (tv_e_percent BETWEEN 1 AND 99),

    CHECK (
        movie_e_rating > movie_d_rating
        OR movie_e_votes > movie_d_votes
    ),

    CHECK (
        tv_e_rating > tv_d_rating
        OR tv_e_votes > tv_d_votes
    )
);

CREATE TABLE moven_editorial.policy_state (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    active_version bigint NOT NULL
        REFERENCES moven_editorial.policy_versions(id),
    draft_version bigint
        REFERENCES moven_editorial.policy_versions(id),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE moven_editorial.policy_versions OWNER TO postgres;
ALTER TABLE moven_editorial.policy_state OWNER TO postgres;

ALTER TABLE moven_editorial.policy_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE moven_editorial.policy_state ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON
    moven_editorial.policy_versions,
    moven_editorial.policy_state
FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;

REVOKE ALL ON SEQUENCE
    moven_editorial.policy_versions_id_seq
FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;

WITH initial AS (
    INSERT INTO moven_editorial.policy_versions(
        movie_e_rating,movie_e_votes,
        movie_d_rating,movie_d_votes,
        tv_e_rating,tv_e_votes,
        tv_d_rating,tv_d_votes,
        movie_e_percent,tv_e_percent
    )
    VALUES (8,3000,7.5,2000,8,1500,7.5,1000,40,55)
    RETURNING id
)
INSERT INTO moven_editorial.policy_state(active_version)
SELECT id FROM initial;

CREATE FUNCTION moven_editorial.policy_document(p_version bigint)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'version',id,
        'movie',jsonb_build_object(
            'E',jsonb_build_object(
                'rating',movie_e_rating,
                'votes',movie_e_votes,
                'percent',movie_e_percent,
                'slots',round(365*movie_e_percent/100.0)
            ),
            'D',jsonb_build_object(
                'rating',movie_d_rating,
                'votes',movie_d_votes,
                'percent',100-movie_e_percent,
                'slots',365-round(365*movie_e_percent/100.0)
            )
        ),
        'tv',jsonb_build_object(
            'E',jsonb_build_object(
                'rating',tv_e_rating,
                'votes',tv_e_votes,
                'percent',tv_e_percent,
                'slots',round(365*tv_e_percent/100.0)
            ),
            'D',jsonb_build_object(
                'rating',tv_d_rating,
                'votes',tv_d_votes,
                'percent',100-tv_e_percent,
                'slots',365-round(365*tv_e_percent/100.0)
            )
        )
    )
    FROM moven_editorial.policy_versions
    WHERE id=p_version;
$$;

CREATE FUNCTION public.moven_editorial_admin_policy()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM moven_editorial.require_admin();

    RETURN (
        SELECT jsonb_build_object(
            'active',moven_editorial.policy_document(active_version),
            'draft',moven_editorial.policy_document(draft_version)
        )
        FROM moven_editorial.policy_state
        WHERE singleton
    );
END;
$$;

CREATE FUNCTION public.moven_editorial_admin_save_policy(
    p_movie_e_rating numeric,
    p_movie_e_votes bigint,
    p_movie_d_rating numeric,
    p_movie_d_votes bigint,
    p_tv_e_rating numeric,
    p_tv_e_votes bigint,
    p_tv_d_rating numeric,
    p_tv_d_votes bigint,
    p_movie_e_percent integer,
    p_tv_e_percent integer
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid;
    previous jsonb;
    result jsonb;
    version_id bigint;
BEGIN
    actor := moven_editorial.require_admin();

    PERFORM 1 FROM moven_editorial.policy_state
    WHERE singleton FOR UPDATE;

    previous := public.moven_editorial_admin_policy();

    INSERT INTO moven_editorial.policy_versions(
        movie_e_rating,movie_e_votes,
        movie_d_rating,movie_d_votes,
        tv_e_rating,tv_e_votes,
        tv_d_rating,tv_d_votes,
        movie_e_percent,tv_e_percent,
        created_by
    )
    VALUES (
        p_movie_e_rating,p_movie_e_votes,
        p_movie_d_rating,p_movie_d_votes,
        p_tv_e_rating,p_tv_e_votes,
        p_tv_d_rating,p_tv_d_votes,
        p_movie_e_percent,p_tv_e_percent,
        actor
    )
    RETURNING id INTO version_id;

    UPDATE moven_editorial.policy_state
    SET draft_version=version_id,
        updated_at=clock_timestamp()
    WHERE singleton;

    result := public.moven_editorial_admin_policy();

    INSERT INTO moven_editorial.admin_audit(
        actor_id,action,before_state,after_state
    )
    VALUES (
        actor,'policy.save_draft',previous,result
    );

    RETURN result;
END;
$$;

ALTER FUNCTION moven_editorial.policy_document(bigint)
OWNER TO postgres;

ALTER FUNCTION public.moven_editorial_admin_policy()
OWNER TO postgres;

ALTER FUNCTION public.moven_editorial_admin_save_policy(
    numeric,bigint,numeric,bigint,
    numeric,bigint,numeric,bigint,
    integer,integer
) OWNER TO postgres;

REVOKE ALL ON FUNCTION
    moven_editorial.policy_document(bigint),
    public.moven_editorial_admin_policy(),
    public.moven_editorial_admin_save_policy(
        numeric,bigint,numeric,bigint,
        numeric,bigint,numeric,bigint,
        integer,integer
    )
FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
    public.moven_editorial_admin_policy(),
    public.moven_editorial_admin_save_policy(
        numeric,bigint,numeric,bigint,
        numeric,bigint,numeric,bigint,
        integer,integer
    )
TO authenticated;

COMMIT;
