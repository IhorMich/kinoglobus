BEGIN;

CREATE FUNCTION moven_editorial.refresh_scan_window(
    p_covered_through date,
    p_reference_at timestamptz
)
RETURNS TABLE (
    scan_start_date date,
    scan_end_date date
)
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    last_complete_day date;
    first_day date;
    final_day date;
BEGIN
    IF p_reference_at IS NULL
       OR NOT isfinite(p_reference_at)
       OR (
           p_covered_through IS NOT NULL
           AND NOT isfinite(p_covered_through)
       )
    THEN
        RAISE EXCEPTION 'INVALID_SCAN_REFERENCE'
            USING ERRCODE = '22023';
    END IF;

    last_complete_day :=
        (p_reference_at AT TIME ZONE 'UTC')::date - 1;

    IF p_covered_through IS NULL THEN
        first_day := last_complete_day - 6;
    ELSE
        IF p_covered_through > last_complete_day THEN
            RAISE EXCEPTION 'COVERAGE_IN_FUTURE'
                USING ERRCODE = '22023';
        END IF;

        IF p_covered_through = last_complete_day THEN
            RETURN;
        END IF;

        first_day := p_covered_through + 1;
    END IF;

    final_day := LEAST(
        last_complete_day,
        first_day + 365
    );

    RETURN QUERY
        SELECT first_day, final_day;
END;
$function$;

REVOKE ALL ON FUNCTION
    moven_editorial.refresh_scan_window(date, timestamptz)
FROM PUBLIC, anon, authenticated,
     service_role, moven_editorial_worker;

COMMENT ON FUNCTION
    moven_editorial.refresh_scan_window(date, timestamptz)
IS
    'Calculates the next contiguous completed UTC date window.
     Does not modify or certify scan coverage.';

COMMIT;
