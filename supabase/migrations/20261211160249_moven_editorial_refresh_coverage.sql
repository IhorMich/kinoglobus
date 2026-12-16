BEGIN;

ALTER TABLE moven_editorial.editorial_refresh_state
    ADD COLUMN covered_through date,
    ADD CONSTRAINT editorial_coverage_finite
        CHECK (
            covered_through IS NULL
            OR isfinite(covered_through)
        );

ALTER TABLE moven_editorial.editorial_refresh_runs
    ADD COLUMN scan_start_date date,
    ADD COLUMN scan_end_date date,
    ADD CONSTRAINT editorial_refresh_scan_window
        CHECK (
            (
                scan_start_date IS NULL
                AND scan_end_date IS NULL
            )
            OR
            (
                scan_start_date IS NOT NULL
                AND scan_end_date IS NOT NULL
                AND isfinite(scan_start_date)
                AND isfinite(scan_end_date)
                AND scan_start_date <= scan_end_date
                AND scan_end_date - scan_start_date <= 365
            )
        );

COMMENT ON COLUMN
    moven_editorial.editorial_refresh_state.covered_through
IS
    'Last fully processed UTC scan date. NULL means no verified coverage.';

COMMENT ON COLUMN
    moven_editorial.editorial_refresh_runs.scan_start_date
IS
    'Inclusive UTC start date of the assigned scan window.';

COMMENT ON COLUMN
    moven_editorial.editorial_refresh_runs.scan_end_date
IS
    'Inclusive UTC end date of the assigned scan window.';

COMMIT;
