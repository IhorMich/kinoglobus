BEGIN;

CREATE FUNCTION moven_editorial.refresh_record_observation(
    p_run_id uuid,
    p_lease_token uuid,
    p_media_type text,
    p_tmdb_id bigint,
    p_rating numeric,
    p_votes bigint,
    p_release_date date,
    p_payload jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    r moven_editorial.editorial_refresh_runs%ROWTYPE;
    existing moven_editorial.editorial_refresh_observations%ROWTYPE;
BEGIN
    SELECT * INTO r
    FROM moven_editorial.editorial_refresh_runs
    WHERE run_id = p_run_id
    AND lease_token = p_lease_token
    AND status = 'running'
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    IF r.heartbeat_at <=
        clock_timestamp() - interval '15 minutes'
    THEN
        RETURN false;
    END IF;

    IF p_media_type IS NULL
       OR p_media_type NOT IN ('movie', 'tv')
       OR p_tmdb_id IS NULL
       OR p_tmdb_id <= 0
       OR p_rating IS NULL
       OR NOT (p_rating BETWEEN 0 AND 10)
       OR p_votes IS NULL
       OR p_votes < 0
       OR p_payload IS NULL
       OR jsonb_typeof(p_payload) <> 'object'
    THEN
        RAISE EXCEPTION 'Invalid TMDB observation'
            USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(p_payload -> 'id')
           IS DISTINCT FROM 'number'
       OR jsonb_typeof(p_payload -> 'vote_average')
           IS DISTINCT FROM 'number'
       OR jsonb_typeof(p_payload -> 'vote_count')
           IS DISTINCT FROM 'number'
    THEN
        RAISE EXCEPTION 'Missing TMDB identity or rating'
            USING ERRCODE = '22023';
    END IF;

    IF (p_payload ->> 'id')::numeric
           IS DISTINCT FROM p_tmdb_id::numeric
       OR (p_payload ->> 'vote_average')::numeric
           IS DISTINCT FROM p_rating
       OR (p_payload ->> 'vote_count')::numeric
           IS DISTINCT FROM p_votes::numeric
    THEN
        RAISE EXCEPTION 'TMDB payload mismatch'
            USING ERRCODE = '22023';
    END IF;

    IF p_payload ? 'media_type'
       AND (p_payload ->> 'media_type')
           IS DISTINCT FROM p_media_type
    THEN
        RAISE EXCEPTION 'TMDB media type mismatch'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO existing
    FROM moven_editorial.editorial_refresh_observations
    WHERE run_id = p_run_id
    AND media_type = p_media_type
    AND tmdb_id = p_tmdb_id;

    IF FOUND THEN
        IF existing.rating IS DISTINCT FROM p_rating
           OR existing.votes IS DISTINCT FROM p_votes
           OR existing.release_date
               IS DISTINCT FROM p_release_date
           OR existing.payload IS DISTINCT FROM p_payload
        THEN
            RAISE EXCEPTION 'Conflicting duplicate observation'
                USING ERRCODE = '22023';
        END IF;

        RETURN true;
    END IF;

    INSERT INTO moven_editorial.editorial_refresh_observations (
        run_id,
        media_type,
        tmdb_id,
        rating,
        votes,
        release_date,
        payload,
        observed_at
    )
    VALUES (
        p_run_id,
        p_media_type,
        p_tmdb_id,
        p_rating,
        p_votes,
        p_release_date,
        p_payload,
        clock_timestamp()
    );

    RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION
    moven_editorial.refresh_record_observation(
        uuid, uuid, text, bigint,
        numeric, bigint, date, jsonb
    )
FROM public, anon, authenticated, service_role;

COMMIT;
