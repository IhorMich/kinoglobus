BEGIN;
CREATE TABLE moven_editorial.calendar_replacements (
    change_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    position_date date NOT NULL,
    media_type text NOT NULL,
    category text NOT NULL,
    previous_id bigint NOT NULL,
    replacement_id bigint NOT NULL,
    previous_payload jsonb NOT NULL,
    replacement_payload jsonb NOT NULL,
    source_revision text NOT NULL
);
ALTER TABLE moven_editorial.calendar_replacements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moven_editorial.calendar_replacements FROM PUBLIC, anon, authenticated,
    service_role, moven_editorial_worker;

CREATE OR REPLACE FUNCTION moven_refresh_api.commit_calendar(p_today date,p_entries jsonb,p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    r record;
    current_row moven_editorial.editorial_calendar%ROWTYPE;
    n integer := 0;
    outcome jsonb;
BEGIN
    IF NOT pg_try_advisory_xact_lock(714209,7) THEN RAISE EXCEPTION 'EDITORIAL_EXTENSION_BUSY'; END IF;
    LOCK TABLE moven_editorial.editorial_calendar,moven_editorial.editorial_history
       IN SHARE ROW EXCLUSIVE MODE NOWAIT;
    LOCK TABLE moven_editorial.editorial_works IN SHARE MODE NOWAIT;
    IF p_token IS DISTINCT FROM moven_editorial.calendar_token() THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_INPUT';
    END IF;
    IF p_today IS DISTINCT FROM (clock_timestamp() AT TIME ZONE 'UTC')::date THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_DATE';
    END IF;
    IF jsonb_typeof(p_entries) IS DISTINCT FROM 'array' OR jsonb_array_length(p_entries)>28 THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_BATCH';
    END IF;
    IF EXISTS (SELECT FROM jsonb_to_recordset(p_entries) AS x(media text,date date,id bigint)
               GROUP BY media,date HAVING count(*)>1) THEN
        RAISE EXCEPTION 'EDITORIAL_DUPLICATE_POSITION';
    END IF;
    FOR r IN SELECT * FROM jsonb_to_recordset(p_entries)
        AS x(media text,date date,id bigint,category text,payload jsonb,
             "previousId" bigint,"scanStart" date,"scanEnd" date)
        WHERE x."previousId" IS NOT NULL
    LOOP
        IF (r.date BETWEEN p_today+8 AND p_today+365) IS NOT TRUE THEN
            RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED';
        END IF;
        SELECT * INTO current_row FROM moven_editorial.editorial_calendar
        WHERE media_type=r.media AND date=r.date;
        IF NOT FOUND OR current_row.tmdb_id IS DISTINCT FROM r."previousId"
           OR current_row.category IS DISTINCT FROM r.category THEN
            RAISE EXCEPTION 'EDITORIAL_REPLACEMENT_CONFLICT';
        END IF;
        IF NOT EXISTS (
            SELECT FROM moven_editorial.editorial_works incoming
            JOIN moven_editorial.editorial_works prior ON prior.media_type=incoming.media_type
            WHERE incoming.media_type=r.media AND incoming.tmdb_id=r.id AND prior.tmdb_id=r."previousId"
              AND incoming.category=r.category AND prior.category=r.category
              AND r."scanStart"<=r."scanEnd" AND r."scanEnd"<=p_today
              AND incoming.release_date BETWEEN r."scanStart" AND r."scanEnd"
              AND prior.release_date<r."scanStart"
              AND incoming.release_date BETWEEN p_today-7 AND p_today-1
              AND prior.release_date<p_today-7
        ) OR EXISTS (
            SELECT FROM moven_editorial.editorial_calendar c
            WHERE c.media_type=r.media AND c.tmdb_id=r.id AND c.date>=p_today
        ) OR EXISTS (
            SELECT FROM jsonb_to_recordset(p_entries) AS b(media text,id bigint)
            WHERE b.media=r.media AND b.id=r."previousId"
        ) THEN
            RAISE EXCEPTION 'EDITORIAL_INVALID_PRIORITY';
        END IF;
        INSERT INTO moven_editorial.calendar_replacements
            (position_date,media_type,category,previous_id,replacement_id,previous_payload,replacement_payload,source_revision)
        VALUES (r.date,r.media,r.category,r."previousId",r.id,current_row.payload,r.payload,p_token);
        DELETE FROM moven_editorial.editorial_calendar WHERE date=r.date AND media_type=r.media;
        n:=n+1;
    END LOOP;
    -- The existing writer rechecks identity, localized payloads, repeats, date protection and quotas.
    outcome:=moven_editorial.apply_calendar_extension(p_today,p_entries);
    RETURN outcome || jsonb_build_object('replaced',n);
END;
$$;
REVOKE ALL ON FUNCTION moven_refresh_api.commit_calendar(date,jsonb,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION moven_refresh_api.commit_calendar(date,jsonb,text)
 TO moven_editorial_worker;
COMMIT;
