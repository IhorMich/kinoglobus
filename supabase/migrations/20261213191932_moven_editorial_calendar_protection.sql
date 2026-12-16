CREATE FUNCTION moven_editorial.protect_history()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $$
BEGIN
    RAISE EXCEPTION 'EDITORIAL_HISTORY_IMMUTABLE'
        USING ERRCODE = '22023';
END;
$$;

CREATE TRIGGER editorial_history_immutable
BEFORE UPDATE OR DELETE OR TRUNCATE
ON moven_editorial.editorial_history
FOR EACH STATEMENT
EXECUTE FUNCTION moven_editorial.protect_history();

CREATE FUNCTION moven_editorial.protect_calendar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $$
DECLARE
    today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.date <= today + 7
           OR NEW.date <= today + 7 THEN
            RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED'
                USING ERRCODE = '22023';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD.date < today AND EXISTS (
        SELECT 1
        FROM moven_editorial.editorial_history h
        WHERE h.date = OLD.date
          AND h.media_type = OLD.media_type
          AND h.tmdb_id = OLD.tmdb_id
          AND h.payload = OLD.payload
    ) THEN
        RETURN OLD;
    END IF;

    IF OLD.date <= today + 7 THEN
        RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED'
            USING ERRCODE = '22023';
    END IF;

    RETURN OLD;
END;
$$;

CREATE TRIGGER editorial_calendar_protected
BEFORE UPDATE OR DELETE
ON moven_editorial.editorial_calendar
FOR EACH ROW
EXECUTE FUNCTION moven_editorial.protect_calendar();

CREATE FUNCTION moven_editorial.protect_calendar_truncate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $$
BEGIN
    RAISE EXCEPTION 'EDITORIAL_CALENDAR_TRUNCATE_FORBIDDEN'
        USING ERRCODE = '22023';
END;
$$;

CREATE TRIGGER editorial_calendar_no_truncate
BEFORE TRUNCATE ON moven_editorial.editorial_calendar
FOR EACH STATEMENT
EXECUTE FUNCTION moven_editorial.protect_calendar_truncate();

REVOKE ALL ON FUNCTION
    moven_editorial.protect_history()
FROM PUBLIC, anon, authenticated, service_role,
     moven_editorial_worker;

REVOKE ALL ON FUNCTION
    moven_editorial.protect_calendar()
FROM PUBLIC, anon, authenticated, service_role,
     moven_editorial_worker;

REVOKE ALL ON FUNCTION
    moven_editorial.protect_calendar_truncate()
FROM PUBLIC, anon, authenticated, service_role,
     moven_editorial_worker;

CREATE FUNCTION moven_editorial.archive_elapsed_calendar()
RETURNS integer
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $$
DECLARE
    today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
    archived integer;
BEGIN
    LOCK TABLE moven_editorial.editorial_calendar
        IN SHARE ROW EXCLUSIVE MODE;

    LOCK TABLE moven_editorial.editorial_history
        IN SHARE ROW EXCLUSIVE MODE;

    INSERT INTO moven_editorial.editorial_history
        (date, media_type, tmdb_id, payload)
    SELECT date, media_type, tmdb_id, payload
    FROM moven_editorial.editorial_calendar
    WHERE date < today
    ON CONFLICT (date, media_type) DO NOTHING;

    IF EXISTS (
        SELECT 1
        FROM moven_editorial.editorial_calendar c
        LEFT JOIN moven_editorial.editorial_history h
          ON h.date = c.date
         AND h.media_type = c.media_type
        WHERE c.date < today
          AND (
              h.tmdb_id IS DISTINCT FROM c.tmdb_id
              OR h.payload IS DISTINCT FROM c.payload
          )
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_ARCHIVE_CONFLICT';
    END IF;

    DELETE FROM moven_editorial.editorial_calendar
    WHERE date < today;

    GET DIAGNOSTICS archived = ROW_COUNT;

    RETURN archived;
END;
$$;

CREATE FUNCTION moven_editorial.prevent_early_repeat()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $$
DECLARE
    today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
    IF NEW.date <= today + 7 THEN
        RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED'
            USING ERRCODE = '22023';
    END IF;

    PERFORM 1
    FROM moven_editorial.editorial_works
    WHERE media_type = NEW.media_type
      AND tmdb_id = NEW.tmdb_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EDITORIAL_WORK_NOT_FOUND';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM moven_editorial.editorial_history h
        WHERE h.media_type = NEW.media_type
          AND h.tmdb_id = NEW.tmdb_id
          AND abs(h.date - NEW.date) < 365
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_REPEAT_TOO_EARLY'
            USING ERRCODE = '22023';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF EXISTS (
            SELECT 1
            FROM moven_editorial.editorial_calendar c
            WHERE c.media_type = NEW.media_type
              AND c.tmdb_id = NEW.tmdb_id
              AND abs(c.date - NEW.date) < 365
              AND (c.date, c.media_type)
                  <> (OLD.date, OLD.media_type)
        ) THEN
            RAISE EXCEPTION 'EDITORIAL_REPEAT_TOO_EARLY'
                USING ERRCODE = '22023';
        END IF;
    ELSE
        IF EXISTS (
            SELECT 1
            FROM moven_editorial.editorial_calendar c
            WHERE c.media_type = NEW.media_type
              AND c.tmdb_id = NEW.tmdb_id
              AND abs(c.date - NEW.date) < 365
        ) THEN
            RAISE EXCEPTION 'EDITORIAL_REPEAT_TOO_EARLY'
                USING ERRCODE = '22023';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER editorial_calendar_repeat_guard
BEFORE INSERT OR UPDATE OF date, media_type, tmdb_id
ON moven_editorial.editorial_calendar
FOR EACH ROW
EXECUTE FUNCTION moven_editorial.prevent_early_repeat();

REVOKE ALL ON FUNCTION
    moven_editorial.archive_elapsed_calendar()
FROM PUBLIC, anon, authenticated, service_role,
     moven_editorial_worker;

REVOKE ALL ON FUNCTION
    moven_editorial.prevent_early_repeat()
FROM PUBLIC, anon, authenticated, service_role,
     moven_editorial_worker;
