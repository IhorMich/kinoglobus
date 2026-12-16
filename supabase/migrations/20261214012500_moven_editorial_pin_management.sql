BEGIN;

CREATE FUNCTION public.moven_editorial_admin_set_pin(
    p_date date,
    p_media text,
    p_expected_id bigint,
    p_pinned boolean,
    p_revision text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $pin$
DECLARE
    actor uuid;
    d date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
    version bigint;
    current_id bigint;
    was_pinned boolean;
    outcome jsonb;
BEGIN
    actor := moven_editorial.require_admin();

    IF current_setting('transaction_isolation')
       <> 'read committed' THEN
        RAISE EXCEPTION 'EDITORIAL_ISOLATION_REQUIRED';
    END IF;

    IF NOT pg_try_advisory_xact_lock(714209,7) THEN
        RAISE EXCEPTION 'EDITORIAL_EXTENSION_BUSY';
    END IF;

    LOCK TABLE moven_editorial.editorial_calendar
    IN SHARE ROW EXCLUSIVE MODE NOWAIT;

    LOCK TABLE moven_editorial.calendar_pins
    IN SHARE ROW EXCLUSIVE MODE NOWAIT;

    IF (p_date BETWEEN d+8 AND d+365) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED';
    END IF;

    IF p_media IS NULL
       OR p_media NOT IN ('movie','tv')
       OR p_pinned IS NULL
       OR p_expected_id IS NULL THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_SELECTION';
    END IF;

    SELECT active_version INTO STRICT version
    FROM moven_editorial.policy_state
    WHERE singleton FOR SHARE;

    IF p_revision IS DISTINCT FROM
        moven_editorial.policy_revision(version) THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_INPUT';
    END IF;

    SELECT tmdb_id INTO current_id
    FROM moven_editorial.editorial_calendar
    WHERE date=p_date AND media_type=p_media;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EDITORIAL_POSITION_MISSING';
    END IF;

    IF current_id IS DISTINCT FROM p_expected_id THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_POSITION';
    END IF;

    SELECT EXISTS (
        SELECT FROM moven_editorial.calendar_pins
        WHERE position_date=p_date
          AND media_type=p_media
    ) INTO was_pinned;

    IF p_pinned THEN
        INSERT INTO moven_editorial.calendar_pins(
            position_date,media_type,tmdb_id,pinned_by
        )
        VALUES(p_date,p_media,current_id,actor)
        ON CONFLICT(position_date,media_type)
        DO NOTHING;
    ELSE
        DELETE FROM moven_editorial.calendar_pins
        WHERE position_date=p_date
          AND media_type=p_media;
    END IF;

    outcome := jsonb_build_object(
        'date',p_date,
        'media',p_media,
        'id',current_id,
        'pinned',p_pinned,
        'changed',was_pinned IS DISTINCT FROM p_pinned,
        'revision',moven_editorial.policy_revision(version)
    );

    IF was_pinned IS DISTINCT FROM p_pinned THEN
        INSERT INTO moven_editorial.admin_audit(
            actor_id,action,before_state,after_state
        )
        VALUES(
            actor,
            CASE WHEN p_pinned
                THEN 'calendar.pin'
                ELSE 'calendar.unpin'
            END,
            jsonb_build_object(
                'date',p_date,
                'media',p_media,
                'id',current_id,
                'pinned',was_pinned
            ),
            outcome
        );
    END IF;

    RETURN outcome;
END;
$pin$;

ALTER FUNCTION public.moven_editorial_admin_set_pin(
    date,text,bigint,boolean,text
) OWNER TO postgres;

REVOKE ALL ON FUNCTION
    public.moven_editorial_admin_set_pin(
        date,text,bigint,boolean,text
    )
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
    public.moven_editorial_admin_set_pin(
        date,text,bigint,boolean,text
    )
TO authenticated;

ALTER FUNCTION moven_editorial.calendar_token()
RENAME TO calendar_token_without_pins;

CREATE FUNCTION moven_editorial.calendar_token()
RETURNS text
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $token$
    SELECT md5(jsonb_build_array(
        moven_editorial.calendar_token_without_pins(),
        (
            SELECT jsonb_agg(
                jsonb_build_array(
                    position_date,media_type,tmdb_id,
                    pinned_at
                )
                ORDER BY position_date,media_type
            )
            FROM moven_editorial.calendar_pins
        )
    )::text);
$token$;

ALTER FUNCTION moven_editorial.calendar_token()
OWNER TO postgres;

REVOKE ALL ON FUNCTION
    moven_editorial.calendar_token()
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;

COMMIT;
