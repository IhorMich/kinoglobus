BEGIN;

-- Durable dispatch coordination.
-- No HTTP requests, cron jobs or scheduler activation.

CREATE TABLE moven_editorial.editorial_refresh_dispatch_state (
    singleton boolean PRIMARY KEY DEFAULT true
        CHECK (singleton),

    dispatch_id uuid,

    request_id bigint
        CHECK (request_id > 0),

    dispatched_at timestamptz,

    expires_at timestamptz,

    completed_at timestamptz,

    status text NOT NULL DEFAULT 'idle'
        CHECK (
            status IN (
                'idle',
                'pending',
                'acknowledged',
                'failed',
                'expired'
            )
        ),

    error_code text
        CHECK (
            error_code IS NULL
            OR error_code ~ '^[A-Z0-9_]{1,64}$'
        ),

    updated_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),

    CHECK (isfinite(updated_at)),

    CHECK (
        dispatched_at IS NULL
        OR isfinite(dispatched_at)
    ),

    CHECK (
        expires_at IS NULL
        OR isfinite(expires_at)
    ),

    CHECK (
        completed_at IS NULL
        OR isfinite(completed_at)
    ),

    CHECK (
        expires_at IS NULL
        OR expires_at > dispatched_at
    ),

    CHECK (
        completed_at IS NULL
        OR completed_at >= dispatched_at
    ),

    CONSTRAINT editorial_dispatch_state_consistency
    CHECK (
        (
            status = 'idle'
            AND dispatch_id IS NULL
            AND request_id IS NULL
            AND dispatched_at IS NULL
            AND expires_at IS NULL
            AND completed_at IS NULL
            AND error_code IS NULL
        )
        OR
        (
            status = 'pending'
            AND dispatch_id IS NOT NULL
            AND request_id IS NOT NULL
            AND dispatched_at IS NOT NULL
            AND expires_at IS NOT NULL
            AND completed_at IS NULL
            AND error_code IS NULL
        )
        OR
        (
            status = 'acknowledged'
            AND dispatch_id IS NOT NULL
            AND request_id IS NOT NULL
            AND dispatched_at IS NOT NULL
            AND expires_at IS NOT NULL
            AND completed_at IS NOT NULL
            AND error_code IS NULL
        )
        OR
        (
            status IN ('failed', 'expired')
            AND dispatch_id IS NOT NULL
            AND request_id IS NOT NULL
            AND dispatched_at IS NOT NULL
            AND expires_at IS NOT NULL
            AND completed_at IS NOT NULL
            AND error_code IS NOT NULL
        )
    ),

    CHECK (
        status <> 'expired'
        OR completed_at >= expires_at
    )
);

ALTER TABLE
    moven_editorial.editorial_refresh_dispatch_state
OWNER TO postgres;

ALTER TABLE
    moven_editorial.editorial_refresh_dispatch_state
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    moven_editorial.editorial_refresh_dispatch_state
FROM PUBLIC, anon, authenticated,
     service_role, moven_editorial_worker;

INSERT INTO
    moven_editorial.editorial_refresh_dispatch_state
    (singleton)
VALUES (true);

COMMENT ON TABLE
    moven_editorial.editorial_refresh_dispatch_state
IS 'Durable administrative coordination of the current
refresh dispatch. Contains no credentials or HTTP payloads.
Acknowledgement is not successful completion of a refresh.
refresh_claim remains authoritative.';

COMMIT;
