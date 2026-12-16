BEGIN;

CREATE TABLE moven_editorial.calendar_pins (
    position_date date NOT NULL,
    media_type text NOT NULL
        CHECK (media_type IN ('movie','tv')),
    tmdb_id bigint NOT NULL CHECK (tmdb_id>0),
    pinned_by uuid NOT NULL,
    pinned_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),
    PRIMARY KEY(position_date,media_type),
    FOREIGN KEY(media_type,tmdb_id)
        REFERENCES moven_editorial.editorial_works(
            media_type,tmdb_id
        ) ON DELETE RESTRICT
);

ALTER TABLE moven_editorial.calendar_pins
OWNER TO postgres;

ALTER TABLE moven_editorial.calendar_pins
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON moven_editorial.calendar_pins
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;

CREATE FUNCTION moven_editorial.protect_calendar_pin()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $pin$
BEGIN
    IF OLD.date <
        (clock_timestamp() AT TIME ZONE 'UTC')::date
    THEN
        IF TG_OP='DELETE' THEN
            RETURN OLD;
        END IF;
        RETURN NEW;
    END IF;

    IF EXISTS (
        SELECT
        FROM moven_editorial.calendar_pins p
        WHERE p.position_date=OLD.date
          AND p.media_type=OLD.media_type
    ) THEN
        IF TG_OP='DELETE' THEN
            RAISE EXCEPTION 'EDITORIAL_POSITION_PINNED';
        END IF;

        IF NEW.tmdb_id IS DISTINCT FROM OLD.tmdb_id
           OR NEW.date IS DISTINCT FROM OLD.date
           OR NEW.media_type IS DISTINCT FROM OLD.media_type
        THEN
            RAISE EXCEPTION 'EDITORIAL_POSITION_PINNED';
        END IF;
    END IF;

    IF TG_OP='DELETE' THEN
        RETURN OLD;
    END IF;

    RETURN NEW;
END;
$pin$;

ALTER FUNCTION moven_editorial.protect_calendar_pin()
OWNER TO postgres;

REVOKE ALL ON FUNCTION
    moven_editorial.protect_calendar_pin()
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;

CREATE TRIGGER editorial_calendar_pin_guard
BEFORE DELETE OR UPDATE
ON moven_editorial.editorial_calendar
FOR EACH ROW
EXECUTE FUNCTION moven_editorial.protect_calendar_pin();

COMMIT;
