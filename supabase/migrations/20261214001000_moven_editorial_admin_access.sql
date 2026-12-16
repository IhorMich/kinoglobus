BEGIN;

CREATE TABLE moven_editorial.admin_members (
    user_id uuid PRIMARY KEY
        REFERENCES auth.users(id) ON DELETE CASCADE,
    enabled boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE moven_editorial.admin_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id uuid NOT NULL,
    action text NOT NULL CHECK (length(action) BETWEEN 1 AND 100),
    before_state jsonb,
    after_state jsonb,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE moven_editorial.admin_members
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE moven_editorial.admin_audit
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON moven_editorial.admin_members,
    moven_editorial.admin_audit
FROM PUBLIC, anon, authenticated,
    service_role, moven_editorial_worker;

REVOKE ALL ON SEQUENCE moven_editorial.admin_audit_id_seq
FROM PUBLIC, anon, authenticated,
    service_role, moven_editorial_worker;

CREATE FUNCTION moven_editorial.require_admin()
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := auth.uid();
BEGIN
    IF actor IS NULL OR NOT EXISTS (
        SELECT 1
        FROM moven_editorial.admin_members
        WHERE user_id = actor AND enabled
    ) THEN
        RAISE EXCEPTION 'EDITORIAL_ADMIN_REQUIRED'
            USING ERRCODE = '42501';
    END IF;

    RETURN actor;
END;
$$;

CREATE FUNCTION moven_editorial.protect_admin_audit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'EDITORIAL_ADMIN_AUDIT_IMMUTABLE';
END;
$$;

CREATE TRIGGER editorial_admin_audit_immutable
BEFORE UPDATE OR DELETE OR TRUNCATE
ON moven_editorial.admin_audit
FOR EACH STATEMENT
EXECUTE FUNCTION moven_editorial.protect_admin_audit();

CREATE FUNCTION public.moven_editorial_admin_status()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid;
BEGIN
    actor := moven_editorial.require_admin();

    RETURN jsonb_build_object(
        'authorized', true,
        'userId', actor,
        'daily', (
            SELECT to_jsonb(c) - 'singleton'
            FROM moven_editorial.daily_config c
            WHERE singleton
        ),
        'latestDailyRun', (
            SELECT jsonb_build_object(
                'day', r.run_day,
                'status', r.status,
                'attempt', r.attempt,
                'finishedAt', r.finished_at,
                'outcome', r.outcome
            )
            FROM moven_editorial.daily_runs r
            ORDER BY r.run_day DESC
            LIMIT 1
        )
    );
END;
$$;

REVOKE ALL ON FUNCTION
    moven_editorial.require_admin(),
    moven_editorial.protect_admin_audit(),
    public.moven_editorial_admin_status()
FROM PUBLIC, anon, authenticated,
    service_role, moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
    public.moven_editorial_admin_status()
TO authenticated;

-- Internal permission for administrative SECURITY DEFINER RPCs.
GRANT EXECUTE ON FUNCTION
    moven_editorial.require_admin()
TO postgres;

GRANT USAGE ON SCHEMA moven_editorial TO postgres;

GRANT SELECT, INSERT ON moven_editorial.admin_audit TO postgres;

GRANT USAGE ON SEQUENCE
    moven_editorial.admin_audit_id_seq TO postgres;

COMMIT;
