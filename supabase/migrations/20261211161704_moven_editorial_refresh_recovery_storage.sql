BEGIN;

ALTER TABLE moven_editorial.editorial_refresh_state
    ADD COLUMN reconciled_through date,
    ADD COLUMN last_recovery_at timestamptz,
    ADD CONSTRAINT editorial_reconciliation_finite
        CHECK (
            reconciled_through IS NULL
            OR isfinite(reconciled_through)
        ),
    ADD CONSTRAINT editorial_recovery_timestamp_finite
        CHECK (
            last_recovery_at IS NULL
            OR isfinite(last_recovery_at)
        ),
    ADD CONSTRAINT editorial_recovery_state_pair
        CHECK (
            (reconciled_through IS NULL)
            =
            (last_recovery_at IS NULL)
        );

ALTER TABLE moven_editorial.editorial_refresh_runs
    ADD COLUMN refresh_mode text
        NOT NULL DEFAULT 'incremental',
    ADD CONSTRAINT editorial_refresh_mode_valid
        CHECK (
            refresh_mode IN (
                'incremental',
                'recovery'
            )
        );

CREATE TABLE moven_editorial.editorial_refresh_gaps (
    gap_id uuid PRIMARY KEY
        DEFAULT gen_random_uuid(),

    run_id uuid NOT NULL
        REFERENCES moven_editorial.editorial_refresh_runs(run_id)
        ON DELETE RESTRICT,

    gap_start_date date NOT NULL,
    gap_end_date date NOT NULL,

    reason text NOT NULL
        DEFAULT 'TMDB_HISTORY_UNAVAILABLE',

    recorded_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),

    CONSTRAINT editorial_refresh_gap_dates_valid
        CHECK (
            isfinite(gap_start_date)
            AND isfinite(gap_end_date)
            AND gap_start_date <= gap_end_date
        ),

    CONSTRAINT editorial_refresh_gap_reason_valid
        CHECK (
            reason = 'TMDB_HISTORY_UNAVAILABLE'
        ),

    CONSTRAINT editorial_refresh_gap_timestamp_finite
        CHECK (isfinite(recorded_at)),

    CONSTRAINT editorial_refresh_gap_unique
        UNIQUE (
            run_id,
            gap_start_date,
            gap_end_date
        )
);

ALTER TABLE moven_editorial.editorial_refresh_gaps
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    moven_editorial.editorial_refresh_gaps
FROM PUBLIC, anon, authenticated,
     service_role, moven_editorial_worker;

COMMENT ON COLUMN
    moven_editorial.editorial_refresh_state.reconciled_through
IS 'Latest date processed by current-state reconciliation; not historical change coverage.';

COMMENT ON COLUMN
    moven_editorial.editorial_refresh_state.last_recovery_at
IS 'Timestamp of the latest successful current-state recovery.';

COMMENT ON COLUMN
    moven_editorial.editorial_refresh_runs.refresh_mode
IS 'Incremental synchronization or current-state recovery.';

COMMENT ON TABLE
    moven_editorial.editorial_refresh_gaps
IS 'Historical periods unavailable from TMDB; reconciliation does not prove historical completeness.';

COMMIT;
