BEGIN;

CREATE FUNCTION moven_editorial.refresh_plan_window(
    p_covered_through date,
    p_reconciled_through date,
    p_reference_at timestamptz
)
RETURNS TABLE(
    scan_start_date date,
    scan_end_date date,
    refresh_mode text
)
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    last_complete_day date;
    effective_coverage date;
    first_day date;
    final_day date;
    selected_mode text;
BEGIN
    IF p_reference_at IS NULL
       OR NOT isfinite(p_reference_at)
       OR (
           p_covered_through IS NOT NULL
           AND NOT isfinite(p_covered_through)
       )
       OR (
           p_reconciled_through IS NOT NULL
           AND NOT isfinite(p_reconciled_through)
       )
    THEN
        RAISE EXCEPTION 'INVALID_RECOVERY_REFERENCE'
            USING ERRCODE = '22023';
    END IF;

    last_complete_day :=
        (p_reference_at AT TIME ZONE 'UTC')::date - 1;

    effective_coverage := GREATEST(
        p_covered_through,
        p_reconciled_through
    );

    IF effective_coverage > last_complete_day THEN
        RAISE EXCEPTION 'COVERAGE_IN_FUTURE'
            USING ERRCODE = '22023';
    END IF;

    IF effective_coverage = last_complete_day THEN
        RETURN;
    END IF;

    IF effective_coverage IS NULL THEN
        first_day := last_complete_day - 6;
    ELSE
        first_day := effective_coverage + 1;
    END IF;

    final_day := LEAST(
        last_complete_day,
        first_day + 365
    );

    selected_mode := CASE
        WHEN first_day < last_complete_day - 12
            THEN 'recovery'
        ELSE 'incremental'
    END;

    RETURN QUERY
        SELECT first_day, final_day, selected_mode;
END;
$function$;

REVOKE ALL ON FUNCTION
    moven_editorial.refresh_plan_window(
        date, date, timestamptz
    )
FROM PUBLIC, anon, authenticated,
     service_role, moven_editorial_worker;

COMMENT ON FUNCTION
    moven_editorial.refresh_plan_window(
        date, date, timestamptz
    )
IS 'Plans incremental or recovery windows without modifying historical coverage.';

COMMIT;
