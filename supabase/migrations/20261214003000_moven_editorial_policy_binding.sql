BEGIN;

ALTER TABLE moven_editorial.editorial_refresh_runs
ADD COLUMN policy_version bigint
REFERENCES moven_editorial.policy_versions(id);

UPDATE moven_editorial.editorial_refresh_runs
SET policy_version = (
    SELECT active_version
    FROM moven_editorial.policy_state
    WHERE singleton
);

ALTER TABLE moven_editorial.editorial_refresh_runs
ALTER COLUMN policy_version SET NOT NULL;

CREATE FUNCTION moven_editorial.bind_refresh_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    SELECT active_version INTO STRICT NEW.policy_version
    FROM moven_editorial.policy_state
    WHERE singleton;

    IF NEW.attempt > 1 THEN
        SELECT policy_version INTO STRICT NEW.policy_version
        FROM moven_editorial.editorial_refresh_runs
        WHERE scheduled_for = NEW.scheduled_for
          AND attempt = 1;
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION moven_editorial.bind_refresh_policy()
OWNER TO postgres;

REVOKE ALL ON FUNCTION moven_editorial.bind_refresh_policy()
FROM PUBLIC, anon, authenticated, service_role,
     moven_editorial_worker;

CREATE TRIGGER editorial_refresh_bind_policy
BEFORE INSERT ON moven_editorial.editorial_refresh_runs
FOR EACH ROW
EXECUTE FUNCTION moven_editorial.bind_refresh_policy();

CREATE FUNCTION moven_refresh_api.run_policy(
    p_run uuid,
    p_lease uuid
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT moven_editorial.policy_document(r.policy_version)
    FROM moven_editorial.editorial_refresh_runs r
    WHERE r.run_id = p_run
      AND r.lease_token = p_lease
      AND r.status = 'running'
      AND NOT r.slice_paused
      AND r.heartbeat_at >
          clock_timestamp() - interval '15 minutes';
$$;

ALTER FUNCTION moven_refresh_api.run_policy(uuid,uuid)
OWNER TO postgres;

REVOKE ALL ON FUNCTION moven_refresh_api.run_policy(uuid,uuid)
FROM PUBLIC, anon, authenticated, service_role,
     moven_editorial_worker;

GRANT EXECUTE ON FUNCTION
moven_refresh_api.run_policy(uuid,uuid)
TO moven_editorial_worker;

CREATE FUNCTION moven_editorial.active_policy()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT moven_editorial.policy_document(active_version)
    FROM moven_editorial.policy_state
    WHERE singleton;
$$;

ALTER FUNCTION moven_editorial.active_policy()
OWNER TO postgres;

REVOKE ALL ON FUNCTION moven_editorial.active_policy()
FROM PUBLIC, anon, authenticated, service_role,
     moven_editorial_worker;

DO $migration$
DECLARE
    definition text;
    modified text;
BEGIN
    SELECT pg_get_functiondef(
        'moven_refresh_api.calendar_inputs()'::regprocedure
    ) INTO definition;

    modified := replace(
        definition,
        '''today'',d, ''revision'',moven_editorial.calendar_token(),',
        '''today'',d, ''revision'',moven_editorial.calendar_token(),
         ''policy'',moven_editorial.active_policy(),'
    );

    IF modified = definition THEN
        RAISE EXCEPTION 'CALENDAR_INPUT_SOURCE_MISMATCH';
    END IF;

    EXECUTE modified;
END;
$migration$;

ALTER FUNCTION moven_editorial.calendar_token()
RENAME TO calendar_token_without_policy;

CREATE FUNCTION moven_editorial.calendar_token()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT md5(
        moven_editorial.calendar_token_without_policy()
        || ':' || active_version::text
    )
    FROM moven_editorial.policy_state
    WHERE singleton;
$$;

ALTER FUNCTION moven_editorial.calendar_token()
OWNER TO postgres;

REVOKE ALL ON FUNCTION moven_editorial.calendar_token()
FROM PUBLIC, anon, authenticated, service_role,
     moven_editorial_worker;

COMMIT;
