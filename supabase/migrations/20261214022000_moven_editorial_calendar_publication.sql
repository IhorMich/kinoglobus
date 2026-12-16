BEGIN;

CREATE TABLE moven_editorial.calendar_publications (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    start_date date NOT NULL,
    end_date date NOT NULL CHECK (end_date = start_date + 365),
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    entries jsonb NOT NULL CHECK (jsonb_array_length(entries) = 366),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE moven_editorial.calendar_publication_state (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    version_id bigint REFERENCES moven_editorial.calendar_publications(id),
    generation bigint NOT NULL DEFAULT 0 CHECK (generation >= 0),
    held boolean NOT NULL DEFAULT false,
    CHECK ((generation = 0) = (version_id IS NULL))
);
INSERT INTO moven_editorial.calendar_publication_state DEFAULT VALUES;

ALTER TABLE moven_editorial.calendar_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE moven_editorial.calendar_publication_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moven_editorial.calendar_publications, moven_editorial.calendar_publication_state
FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;

CREATE FUNCTION moven_editorial.publish_calendar(p_resume boolean DEFAULT false)
RETURNS bigint
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    state moven_editorial.calendar_publication_state%ROWTYPE;
    first_day date := (statement_timestamp() AT TIME ZONE 'UTC')::date;
    days jsonb;
    invalid_rows integer;
    hash text;
    next_version bigint;
BEGIN
    SELECT * INTO STRICT state FROM moven_editorial.calendar_publication_state
    WHERE singleton FOR UPDATE;

    IF state.held AND p_resume IS NOT TRUE THEN
        RETURN state.generation;
    END IF;

    WITH entries AS (
        SELECT m.date, m.payload AS movie, t.payload AS tv,
               m.tmdb_id AS movie_id, t.tmdb_id AS tv_id
        FROM moven_editorial.editorial_calendar m
        JOIN moven_editorial.editorial_calendar t ON t.date=m.date AND t.media_type='tv'
        WHERE m.media_type='movie' AND m.date BETWEEN first_day AND first_day+365
    )
    SELECT jsonb_agg(jsonb_build_object('date', date, 'movie', movie, 'tv', tv) ORDER BY date),
           count(*) FILTER (WHERE (
               movie->'id'=to_jsonb(movie_id) AND tv->'id'=to_jsonb(tv_id)
               AND movie->>'media_type'='movie' AND tv->>'media_type'='tv'
               AND movie->'adult'='false'::jsonb AND tv->'adult'='false'::jsonb
               AND movie->>'poster_path' ~ '^/[A-Za-z0-9_.-]+$'
               AND tv->>'poster_path' ~ '^/[A-Za-z0-9_.-]+$'
               AND movie->>'backdrop_path' ~ '^/[A-Za-z0-9_.-]+$'
               AND tv->>'backdrop_path' ~ '^/[A-Za-z0-9_.-]+$'
               AND btrim(movie->>'original_title')<>'' AND btrim(tv->>'original_title')<>''
               AND btrim(movie->>'overview')<>'' AND btrim(tv->>'overview')<>''
           ) IS NOT TRUE)
    INTO days, invalid_rows
    FROM entries;

    IF days IS NULL OR jsonb_array_length(days)<>366 OR invalid_rows<>0 THEN
        RAISE EXCEPTION 'EDITORIAL_INCOMPLETE_PUBLICATION';
    END IF;

    hash := encode(sha256(convert_to(days::text,'UTF8')),'hex');
    IF EXISTS (
        SELECT FROM moven_editorial.calendar_publications WHERE id=state.version_id AND fingerprint=hash
    ) THEN
        IF state.held THEN
            UPDATE moven_editorial.calendar_publication_state SET held=false WHERE singleton;
        END IF;
        RETURN state.generation;
    END IF;

    INSERT INTO moven_editorial.calendar_publications(start_date,end_date,fingerprint,entries)
    VALUES (first_day,first_day+365,hash,days) RETURNING id INTO next_version;

    UPDATE moven_editorial.calendar_publication_state
    SET version_id=next_version, generation=generation+1, held=false
    WHERE singleton RETURNING generation INTO state.generation;

    DELETE FROM moven_editorial.calendar_publications
    WHERE id<next_version AND id NOT IN (
        SELECT id FROM moven_editorial.calendar_publications ORDER BY id DESC LIMIT 8
    );
    RETURN state.generation;
END;
$$;

CREATE FUNCTION moven_editorial.rollback_calendar_publication(p_version bigint,p_expected_generation bigint)
RETURNS bigint
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    state moven_editorial.calendar_publication_state%ROWTYPE;
    today date := (statement_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
    SELECT * INTO STRICT state FROM moven_editorial.calendar_publication_state
    WHERE singleton FOR UPDATE;

    IF state.generation IS DISTINCT FROM p_expected_generation THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_PUBLICATION';
    END IF;
    IF state.version_id IS NULL OR p_version>=state.version_id OR NOT EXISTS (
        SELECT FROM moven_editorial.calendar_publications
        WHERE id=p_version AND today BETWEEN start_date AND end_date
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_PUBLICATION_ROLLBACK';
    END IF;

    UPDATE moven_editorial.calendar_publication_state
    SET version_id=p_version, generation=generation+1, held=true
    WHERE singleton RETURNING generation INTO state.generation;
    RETURN state.generation;
END;
$$;

-- The anonymous result contains only the published dates and public card payloads.
CREATE FUNCTION public.moven_editorial_calendar_publication(p_known_generation text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE
        WHEN s.generation::text = p_known_generation THEN
            jsonb_build_object('generation',s.generation::text,'unchanged',true)
        ELSE jsonb_build_object(
            'schemaVersion',1,'generation',s.generation::text,'version',p.id::text,
            'startDate',p.start_date,'endDate',p.end_date,'entries',p.entries
        )
    END
    FROM moven_editorial.calendar_publication_state s
    JOIN moven_editorial.calendar_publications p ON p.id=s.version_id
    WHERE s.singleton
$$;

ALTER FUNCTION moven_editorial.publish_calendar(boolean) OWNER TO postgres;
ALTER FUNCTION moven_editorial.rollback_calendar_publication(bigint,bigint) OWNER TO postgres;
ALTER FUNCTION public.moven_editorial_calendar_publication(text) OWNER TO postgres;
ALTER TABLE moven_editorial.calendar_publications OWNER TO postgres;
ALTER TABLE moven_editorial.calendar_publication_state OWNER TO postgres;
REVOKE ALL ON FUNCTION moven_editorial.publish_calendar(boolean),
    moven_editorial.rollback_calendar_publication(bigint,bigint),
    public.moven_editorial_calendar_publication(text)
FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;
GRANT EXECUTE ON FUNCTION public.moven_editorial_calendar_publication(text) TO anon, authenticated;

SELECT moven_editorial.publish_calendar();
SELECT cron.schedule('moven-editorial-calendar-publication','*/5 * * * *',
    'SELECT moven_editorial.publish_calendar();');

COMMIT;
