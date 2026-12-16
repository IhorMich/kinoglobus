BEGIN;
ALTER TABLE moven_editorial.editorial_refresh_runs
ADD COLUMN slice_paused boolean NOT NULL DEFAULT false,
ADD COLUMN slice_reclaims smallint NOT NULL DEFAULT 0 CHECK (slice_reclaims BETWEEN 0 AND 3);

CREATE TABLE moven_editorial.editorial_refresh_slice_responses (
    run_id uuid NOT NULL REFERENCES moven_editorial.editorial_refresh_runs ON DELETE CASCADE,
    key text NOT NULL CHECK (key LIKE '/3/%' AND length(key) <= 2048),
    status integer NOT NULL CHECK (status IN (200, 404)),
    payload jsonb NOT NULL,
    CHECK ((status = 200 AND jsonb_typeof(payload) = 'object')
        OR (status = 404 AND payload = 'null'::jsonb)),
    PRIMARY KEY (run_id, key)
);
ALTER TABLE moven_editorial.editorial_refresh_slice_responses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moven_editorial.editorial_refresh_slice_responses
FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;

CREATE FUNCTION moven_refresh_api.load_slice(p_run uuid, p_lease uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $$
    SELECT jsonb_build_object(
        'responses', coalesce((
            SELECT jsonb_agg(jsonb_build_object('key', x.key, 'status', x.status, 'payload', x.payload))
            FROM moven_editorial.editorial_refresh_slice_responses x WHERE x.run_id = p_run
        ), '[]'),
        'processed', coalesce((
            SELECT jsonb_agg(to_jsonb(work)) FROM (
                SELECT o.media_type, o.tmdb_id, false AS unavailable
                FROM moven_editorial.editorial_refresh_observations o WHERE o.run_id = p_run
                UNION ALL
                SELECT u.media_type, u.tmdb_id, true AS unavailable
                FROM moven_editorial.editorial_refresh_unavailable u WHERE u.run_id = p_run
            ) work
        ), '[]')
    )
    FROM moven_editorial.editorial_refresh_runs r
    WHERE r.run_id = p_run AND r.lease_token = p_lease AND r.status = 'running'
      AND NOT r.slice_paused AND r.heartbeat_at > clock_timestamp() - interval '15 minutes';
$$;

CREATE FUNCTION moven_refresh_api.save_slice_response(
    p_run uuid, p_lease uuid, p_key text, p_status integer, p_payload jsonb
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
    PERFORM 1 FROM moven_editorial.editorial_refresh_runs
    WHERE run_id = p_run AND lease_token = p_lease AND status = 'running'
      AND NOT slice_paused AND heartbeat_at > clock_timestamp() - interval '15 minutes'
    FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO moven_editorial.editorial_refresh_slice_responses (run_id, key, status, payload)
    VALUES (p_run, p_key, p_status, p_payload)
    ON CONFLICT (run_id, key) DO NOTHING;
    IF NOT FOUND AND NOT EXISTS (
        SELECT FROM moven_editorial.editorial_refresh_slice_responses
        WHERE run_id = p_run AND key = p_key AND status = p_status AND payload = p_payload
    ) THEN RAISE EXCEPTION 'Conflicting TMDB checkpoint'; END IF;
    RETURN true;
END;
$$;

CREATE FUNCTION moven_refresh_api.pause_slice(p_run uuid, p_lease uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
    UPDATE moven_editorial.editorial_refresh_runs
    SET slice_paused = true, slice_reclaims = 0, lease_token = gen_random_uuid()
    WHERE run_id = p_run AND lease_token = p_lease AND status = 'running'
      AND NOT slice_paused AND heartbeat_at > clock_timestamp() - interval '15 minutes';
    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION moven_refresh_api.load_slice(uuid,uuid),
    moven_refresh_api.save_slice_response(uuid,uuid,text,integer,jsonb),
    moven_refresh_api.pause_slice(uuid,uuid)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION moven_refresh_api.load_slice(uuid,uuid),
    moven_refresh_api.save_slice_response(uuid,uuid,text,integer,jsonb),
    moven_refresh_api.pause_slice(uuid,uuid)
TO moven_editorial_worker;

CREATE FUNCTION moven_editorial.cleanup_refresh_slice_responses()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
    DELETE FROM moven_editorial.editorial_refresh_slice_responses WHERE run_id = NEW.run_id;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION moven_editorial.cleanup_refresh_slice_responses()
FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;

CREATE TRIGGER editorial_refresh_slice_cleanup
AFTER UPDATE OF status ON moven_editorial.editorial_refresh_runs
FOR EACH ROW WHEN (OLD.status = 'running' AND NEW.status <> 'running')
EXECUTE FUNCTION moven_editorial.cleanup_refresh_slice_responses();

CREATE OR REPLACE FUNCTION moven_editorial.refresh_claim()
 RETURNS TABLE(claimed_run_id uuid, claimed_lease_token uuid, claimed_scheduled_for timestamp with time zone, claimed_attempt integer)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    s moven_editorial.editorial_refresh_state%ROWTYPE;
    r moven_editorial.editorial_refresh_runs%ROWTYPE;
    next_attempt integer;
    window_start date;
    window_end date;
    selected_mode text;
    ts timestamptz;
BEGIN
    SELECT * INTO STRICT s
    FROM moven_editorial.editorial_refresh_state
    WHERE singleton
    FOR UPDATE;

    ts := clock_timestamp();

    IF NOT s.enabled OR s.next_run_at IS NULL THEN
        RETURN;
    END IF;

    SELECT * INTO r
    FROM moven_editorial.editorial_refresh_runs
    WHERE status = 'running'
    FOR UPDATE;

    IF FOUND THEN
        ts := clock_timestamp();

        IF r.slice_paused OR (
            r.heartbeat_at <= ts - interval '15 minutes'
            AND r.slice_reclaims < 3
            AND (r.started_at AT TIME ZONE 'UTC')::date = (ts AT TIME ZONE 'UTC')::date
            AND EXISTS (
                SELECT FROM moven_editorial.editorial_refresh_slice_responses
                WHERE run_id = r.run_id
            )
        ) THEN
            RETURN QUERY
            UPDATE moven_editorial.editorial_refresh_runs n
            SET lease_token = gen_random_uuid(), heartbeat_at = ts, slice_paused = false,
                slice_reclaims = CASE WHEN r.slice_paused THEN 0 ELSE r.slice_reclaims + 1 END
            WHERE n.run_id = r.run_id
            RETURNING n.run_id, n.lease_token, n.scheduled_for, n.attempt;
            RETURN;
        END IF;

        IF r.heartbeat_at > ts - interval '15 minutes' THEN
            RETURN;
        END IF;

        UPDATE moven_editorial.editorial_refresh_runs
        SET status = 'failed',
            finished_at = ts,
            observation_count = (
                SELECT count(*)
                FROM moven_editorial.editorial_refresh_observations o
                WHERE o.run_id = r.run_id
            ),
            unavailable_count = (
                SELECT count(*)
                FROM moven_editorial.editorial_refresh_unavailable u
                WHERE u.run_id = r.run_id
            ),
            error_code = 'LEASE_EXPIRED'
        WHERE run_id = r.run_id;

        IF r.attempt >= 3 THEN
            UPDATE moven_editorial.editorial_refresh_state
            SET next_run_at = CASE
                    WHEN r.scheduled_for + interval '168 hours' > ts
                    THEN r.scheduled_for + interval '168 hours'
                    ELSE ts + interval '168 hours'
                END,
                retry_at = NULL,
                updated_at = ts
            WHERE singleton;
        ELSE
            UPDATE moven_editorial.editorial_refresh_state
            SET retry_at = ts + interval '30 minutes',
                updated_at = ts
            WHERE singleton;
        END IF;

        RETURN;
    END IF;

    IF ts < s.next_run_at
       OR (s.retry_at IS NOT NULL AND ts < s.retry_at)
    THEN
        RETURN;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM moven_editorial.editorial_refresh_runs
        WHERE scheduled_for = s.next_run_at
        AND status = 'succeeded'
    ) THEN
        RAISE EXCEPTION 'Schedule already completed';
    END IF;

    SELECT COALESCE(max(attempt), 0) + 1
    INTO next_attempt
    FROM moven_editorial.editorial_refresh_runs
    WHERE scheduled_for = s.next_run_at;

    IF next_attempt > 3 THEN
        RAISE EXCEPTION 'Retry limit exceeded';
    END IF;

    IF next_attempt > 1 THEN
        SELECT x.scan_start_date, x.scan_end_date,
               x.refresh_mode
        INTO STRICT window_start, window_end,
                    selected_mode
        FROM moven_editorial.editorial_refresh_runs x
        WHERE x.scheduled_for = s.next_run_at
        AND x.attempt = 1;

        IF window_start IS NULL OR window_end IS NULL
           OR selected_mode IS NULL
        THEN
            RAISE EXCEPTION 'Missing retry scan window';
        END IF;

        IF window_start <
            (ts AT TIME ZONE 'UTC')::date - 13
        THEN
            selected_mode := 'recovery';
        END IF;
    ELSE
        SELECT w.scan_start_date, w.scan_end_date,
               w.refresh_mode
        INTO window_start, window_end, selected_mode
        FROM moven_editorial.refresh_plan_window(
            s.covered_through,
            s.reconciled_through,
            ts
        ) w;

        IF NOT FOUND THEN
            UPDATE moven_editorial.editorial_refresh_state
            SET next_run_at = ts + interval '168 hours',
                retry_at = NULL,
                updated_at = ts
            WHERE singleton;

            RETURN;
        END IF;
    END IF;

    RETURN QUERY
    INSERT INTO moven_editorial.editorial_refresh_runs AS n
        (scheduled_for, started_at, heartbeat_at, attempt,
         scan_start_date, scan_end_date,
         refresh_mode)
    VALUES
        (s.next_run_at, ts, ts, next_attempt,
         window_start, window_end, selected_mode)
    RETURNING
        n.run_id,
        n.lease_token,
        n.scheduled_for,
        n.attempt;
END;
$function$;
CREATE OR REPLACE FUNCTION moven_editorial.refresh_dispatch_due()
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    s moven_editorial.editorial_refresh_state%ROWTYPE;
    r moven_editorial.editorial_refresh_runs%ROWTYPE;
    ts timestamptz;
BEGIN
    SELECT * INTO STRICT s
    FROM moven_editorial.editorial_refresh_state
    WHERE singleton;

    IF NOT s.enabled OR s.next_run_at IS NULL THEN
        RETURN false;
    END IF;

    SELECT * INTO r
    FROM moven_editorial.editorial_refresh_runs
    WHERE status = 'running';

    ts := clock_timestamp();

    IF FOUND THEN
        RETURN r.slice_paused OR r.heartbeat_at <=
            ts - interval '15 minutes';
    END IF;

    IF ts < s.next_run_at
       OR (s.retry_at IS NOT NULL
           AND ts < s.retry_at)
    THEN
        RETURN false;
    END IF;

    RETURN true;
END;
$function$;


COMMIT;
