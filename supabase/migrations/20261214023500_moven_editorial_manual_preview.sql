
CREATE FUNCTION public.moven_editorial_admin_tmdb_context(
    p_date date,
    p_media text,
    p_expected_id bigint,
    p_new_id bigint,
    p_revision text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $function$
DECLARE
    d date := (statement_timestamp() AT TIME ZONE 'UTC')::date;
    v bigint;
    c moven_editorial.editorial_calendar%ROWTYPE;
BEGIN
    PERFORM moven_editorial.require_admin();

    IF (p_date BETWEEN d AND d+365) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_DATE_PROTECTED';
    END IF;

    IF (p_media IN ('movie','tv')
        AND p_new_id>0
        AND p_expected_id>0) IS NOT TRUE THEN
        RAISE EXCEPTION 'EDITORIAL_INVALID_SELECTION';
    END IF;

    v:=moven_editorial.active_policy_version();

    IF p_revision IS DISTINCT FROM
        moven_editorial.policy_revision(v) THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_INPUT';
    END IF;

    SELECT * INTO c
    FROM moven_editorial.editorial_calendar
    WHERE date=p_date AND media_type=p_media;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EDITORIAL_POSITION_MISSING';
    END IF;

    IF c.tmdb_id IS DISTINCT FROM p_expected_id THEN
        RAISE EXCEPTION 'EDITORIAL_STALE_POSITION';
    END IF;

    IF c.tmdb_id=p_new_id THEN
        RAISE EXCEPTION 'EDITORIAL_SAME_WORK';
    END IF;

    IF EXISTS(
        SELECT FROM moven_editorial.calendar_pins
        WHERE position_date=p_date
          AND media_type=p_media
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_POSITION_PINNED';
    END IF;

    IF EXISTS(
        SELECT FROM moven_editorial.editorial_calendar
        WHERE media_type=p_media
          AND tmdb_id=p_new_id
          AND abs(date-p_date)<365
    ) OR EXISTS(
        SELECT FROM moven_editorial.repeat_history
        WHERE media_type=p_media
          AND tmdb_id=p_new_id
          AND abs(date-p_date)<365
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_EARLY_REPEAT';
    END IF;

    RETURN jsonb_build_object(
        'today',d,
        'date',p_date,
        'media',p_media,
        'expectedId',p_expected_id,
        'id',p_new_id,
        'category',c.category,
        'revision',moven_editorial.policy_revision(v),
        'policy',moven_editorial.policy_document(v),
        'alreadyInCatalog',EXISTS(
            SELECT FROM moven_editorial.editorial_works
            WHERE media_type=p_media
              AND tmdb_id=p_new_id
        )
    );
END;
$function$;

ALTER FUNCTION public.moven_editorial_admin_tmdb_context(
    date,text,bigint,bigint,text
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.moven_editorial_admin_tmdb_context(
    date,text,bigint,bigint,text
) FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION public.moven_editorial_admin_tmdb_context(
    date,text,bigint,bigint,text
) TO authenticated;
