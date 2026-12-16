BEGIN;

CREATE TABLE moven_editorial.editorial_refresh_runs (
    run_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scheduled_for timestamptz NOT NULL UNIQUE,
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    status text NOT NULL DEFAULT 'running'
        CHECK (status IN (
            'running', 'succeeded', 'failed'
        )),
    request_count integer NOT NULL DEFAULT 0
        CHECK (request_count >= 0),
    observation_count integer NOT NULL DEFAULT 0
        CHECK (observation_count >= 0),
    error_code text,
    CHECK (
        (status = 'running' AND finished_at IS NULL)
        OR
        (status <> 'running' AND finished_at IS NOT NULL)
    ),
    CHECK (
        finished_at IS NULL
        OR finished_at >= started_at
    )
);

CREATE UNIQUE INDEX editorial_refresh_single_run_idx
ON moven_editorial.editorial_refresh_runs (status)
WHERE status = 'running';

CREATE TABLE moven_editorial.editorial_refresh_observations (
    run_id uuid NOT NULL
        REFERENCES moven_editorial.editorial_refresh_runs
        (run_id) ON DELETE RESTRICT,
    media_type text NOT NULL
        CHECK (media_type IN ('movie', 'tv')),
    tmdb_id bigint NOT NULL CHECK (tmdb_id > 0),
    rating numeric NOT NULL
        CHECK (rating BETWEEN 0 AND 10),
    votes bigint NOT NULL CHECK (votes >= 0),
    release_date date,
    payload jsonb NOT NULL
        CHECK (jsonb_typeof(payload) = 'object'),
    observed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (run_id, media_type, tmdb_id)
);

CREATE INDEX editorial_refresh_observations_work_idx
ON moven_editorial.editorial_refresh_observations
(media_type, tmdb_id, observed_at DESC);

CREATE TABLE moven_editorial.editorial_refresh_state (
    singleton boolean PRIMARY KEY DEFAULT true
        CHECK (singleton),
    enabled boolean NOT NULL DEFAULT false,
    next_run_at timestamptz,
    last_success_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO moven_editorial.editorial_refresh_state
(singleton, enabled)
VALUES (true, false);

ALTER TABLE moven_editorial.editorial_refresh_runs
ENABLE ROW LEVEL SECURITY;

ALTER TABLE moven_editorial.editorial_refresh_observations
ENABLE ROW LEVEL SECURITY;

ALTER TABLE moven_editorial.editorial_refresh_state
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON
    moven_editorial.editorial_refresh_runs,
    moven_editorial.editorial_refresh_observations,
    moven_editorial.editorial_refresh_state
FROM public, anon, authenticated;

COMMIT;
