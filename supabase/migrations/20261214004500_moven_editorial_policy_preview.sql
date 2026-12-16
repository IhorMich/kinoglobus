BEGIN;

CREATE FUNCTION moven_editorial.policy_rating_pool(
    p_version bigint
)
RETURNS TABLE(
    media_type text,
    tmdb_id bigint,
    rating numeric,
    votes bigint
)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $pool$
    WITH events AS (
        SELECT o.media_type,o.tmdb_id,
               o.rating,o.votes,
               r.finished_at,r.run_id,
               false AS unavailable
        FROM moven_editorial.editorial_refresh_observations o
        JOIN moven_editorial.editorial_refresh_runs r
            USING(run_id)
        WHERE r.status='succeeded'

        UNION ALL

        SELECT u.media_type,u.tmdb_id,
               NULL::numeric,NULL::bigint,
               r.finished_at,r.run_id,
               true
        FROM moven_editorial.editorial_refresh_unavailable u
        JOIN moven_editorial.editorial_refresh_runs r
            USING(run_id)
        WHERE r.status='succeeded'
    ),
    latest AS (
        SELECT DISTINCT ON (e.media_type,e.tmdb_id)
            e.*
        FROM events e
        ORDER BY e.media_type,e.tmdb_id,
                 e.finished_at DESC,e.run_id DESC,
                 e.unavailable DESC
    )
    SELECT w.media_type,w.tmdb_id,l.rating,l.votes
    FROM moven_editorial.editorial_works w
    JOIN latest l USING(media_type,tmdb_id)
    WHERE NOT l.unavailable
      AND moven_editorial.classify_work(
          w.media_type,l.rating,l.votes,p_version
      ) IS NOT NULL;
$pool$;

ALTER FUNCTION moven_editorial.policy_rating_pool(bigint)
    OWNER TO postgres;

REVOKE ALL ON FUNCTION
    moven_editorial.policy_rating_pool(bigint)
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;

CREATE FUNCTION public.moven_editorial_admin_policy_preview()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $preview$
DECLARE
    s moven_editorial.policy_state%ROWTYPE;
    d date := (statement_timestamp()
               AT TIME ZONE 'UTC')::date;
BEGIN
    PERFORM moven_editorial.require_admin();

    SELECT * INTO STRICT s
    FROM moven_editorial.policy_state
    WHERE singleton;

    IF s.draft_version IS NULL THEN
        RAISE EXCEPTION 'EDITORIAL_DRAFT_REQUIRED';
    END IF;

    RETURN jsonb_build_object(
        'today',d,
        'revision',moven_editorial.calendar_token(),
        'activeVersion',s.active_version,
        'policy',moven_editorial.policy_document(
            s.draft_version
        ),
        'candidates',COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'media',w.media_type,
                'id',w.tmdb_id,
                'category',moven_editorial.classify_work(
                    w.media_type,p.rating,p.votes,
                    s.draft_version
                ),
                'rating',p.rating,
                'votes',p.votes,
                'release',w.release_date,
                'genres',w.payload->'genres',
                'countries',w.payload->'countries'
            ) ORDER BY w.media_type,w.tmdb_id)
            FROM moven_editorial.editorial_works w
            JOIN moven_editorial.policy_rating_pool(
                s.draft_version
            ) p USING(media_type,tmdb_id)
        ),'[]'::jsonb),
        'calendar',COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'media',media_type,
                'id',tmdb_id,
                'date',date,
                'category',category
            ) ORDER BY date,media_type)
            FROM moven_editorial.editorial_calendar
        ),'[]'::jsonb),
        'history',COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'media',media_type,
                'id',tmdb_id,
                'date',date
            ) ORDER BY date,media_type)
            FROM moven_editorial.editorial_history
            WHERE date>=d-365
        ),'[]'::jsonb)
    );
END;
$preview$;

ALTER FUNCTION
    public.moven_editorial_admin_policy_preview()
OWNER TO postgres;

REVOKE ALL ON FUNCTION
    public.moven_editorial_admin_policy_preview()
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
    public.moven_editorial_admin_policy_preview()
TO authenticated;

COMMIT;
