BEGIN;

CREATE TABLE moven_editorial.editorial_refresh_unavailable (
    run_id uuid NOT NULL
        REFERENCES moven_editorial.editorial_refresh_runs(run_id)
        ON DELETE RESTRICT,

    media_type text NOT NULL
        CHECK (media_type IN ('movie', 'tv')),

    tmdb_id bigint NOT NULL
        CHECK (tmdb_id > 0),

    http_status integer NOT NULL
        CHECK (http_status = 404),

    observed_at timestamptz NOT NULL
        DEFAULT clock_timestamp()
        CHECK (isfinite(observed_at)),

    PRIMARY KEY (run_id, media_type, tmdb_id)
);

CREATE INDEX editorial_refresh_unavailable_identity_idx
    ON moven_editorial.editorial_refresh_unavailable
    (media_type, tmdb_id, observed_at DESC);

ALTER TABLE moven_editorial.editorial_refresh_unavailable
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    moven_editorial.editorial_refresh_unavailable
    FROM PUBLIC, anon, authenticated,
         service_role, moven_editorial_worker;

COMMENT ON TABLE
    moven_editorial.editorial_refresh_unavailable
    IS 'Records TMDB detail HTTP 404 observations.
        Does not establish permanent deletion or
        authorize calendar or catalog modification.';

COMMIT;
