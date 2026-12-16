"""Local PostgreSQL integration regression.

Requires the local supabase_db_moven Docker container.
Uses an isolated temporary database and synthetic TMDB responses.
Run explicitly: python3 -B tests/editorial-postgres-integration.py
"""

from pathlib import Path
import subprocess
import json
import uuid
import os

ROOT = Path(__file__).resolve().parents[1]
os.chdir(ROOT)

CONTAINER = "supabase_db_moven"
DATABASE = "moven_integration_" + uuid.uuid4().hex[:12]

def sql(statement, database="postgres"):
    return subprocess.check_output([
        "docker", "exec", "-i", CONTAINER,
        "psql", "-X", "-qAt",
        "-U", "supabase_admin",
        "-d", database,
        "-v", "ON_ERROR_STOP=1"
    ], input=statement, text=True, timeout=30).strip()

def fingerprint(database="postgres"):
    result = {}
    for table in [
        "editorial_works",
        "editorial_calendar",
        "editorial_history",
        "editorial_reserve",
        "editorial_refresh_runs",
        "editorial_refresh_observations",
        "editorial_refresh_state",
        "editorial_refresh_gaps",
        "editorial_refresh_unavailable"
    ]:
        result[table] = sql(f"""
SELECT count(*) || ':' ||
md5(COALESCE(string_agg(
    md5(to_jsonb(t)::text), ''
    ORDER BY md5(to_jsonb(t)::text)
), ''))
FROM moven_editorial.{table} t;
""", database)
    return result

JS = r"""
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
    createEditorialPostgresAdapter
} from './supabase/functions/_shared/editorial-postgres-adapter.mjs';
import {
    createTmdbClient
} from './supabase/functions/_shared/editorial-tmdb-client.mjs';
import {
    runEditorialRefresh
} from './supabase/functions/_shared/editorial-refresh-worker.mjs';

const database = process.env.MOVEN_TEST_DATABASE;
assert.match(database, /^moven_integration_[a-f0-9]{12}$/);

let checks = 0;
let requests = 0;

function pass(name) {
    console.log(`PASS ${++checks}: ${name}`);
}

function execute(sql) {
    return execFileSync('docker', [
        'exec', '-i', 'supabase_db_moven',
        'psql', '-X', '-qAt',
        '-U', 'supabase_admin',
        '-d', database,
        '-v', 'ON_ERROR_STOP=1'
    ], {
        input: sql,
        encoding: 'utf8',
        timeout: 15000,
        stdio: ['pipe', 'pipe', 'pipe']
    }).trim();
}

function literal(value) {
    if (value === null) return 'NULL';
    if (typeof value === 'boolean') {
        return value ? 'TRUE' : 'FALSE';
    }
    if (typeof value === 'number') {
        assert.ok(Number.isFinite(value));
        return String(value);
    }
    assert.equal(typeof value, 'string');
    const hex = Buffer.from(value, 'utf8').toString('hex');
    return `convert_from(decode('${hex}','hex'),'UTF8')`;
}

const methods = new Set();

const db = createEditorialPostgresAdapter({
    query: async (statement, parameters = []) => {
        const match = statement.match(
            /moven_refresh_api\.(claim|heartbeat|catalog|record_observation|record_unavailable|finish|finish_with_retry|scan_window|scan_plan_with_reference|load_slice|save_slice_response|pause_slice)\(/
        );
        assert.ok(match);
        assert.ok(!statement.includes('moven_editorial.'));
        methods.add(match[1]);

        const types = [...statement.matchAll(
            /\$(\d+)::([a-z0-9_]+)/gi
        )];

        assert.equal(types.length, parameters.length);

        const args = parameters.map((value, i) => {
            const type = types.find(
                item => Number(item[1]) === i + 1
            );
            assert.ok(type);
            assert.ok([
                'uuid', 'text', 'bigint', 'numeric',
                'date', 'jsonb', 'boolean',
                'integer', 'int', 'int4', 'int8'
            ].includes(type[2]));
            return `${literal(value)}::${type[2]}`;
        });

        const output = execute(`
BEGIN;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '3s';
SET LOCAL ROLE moven_editorial_worker;
PREPARE moven_query AS
SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
FROM (${statement.trim().replace(/;$/, '')}) t;
EXECUTE moven_query${args.length
    ? '(' + args.join(',') + ')' : ''};
COMMIT;
`);
        return { rows: JSON.parse(output) };
    }
});

function client(fail = false, unavailable = false) {
    return createTmdbClient({
        token: 'synthetic-integration-token',
        fetchImpl: async url => {
            requests++;
            const parsed = new URL(url);
            assert.equal(
                parsed.hostname, 'api.themoviedb.org'
            );

            const detail = parsed.pathname.match(
                /^\/3\/(movie|tv)\/(\d+)$/
            );

            if (
                detail &&
                unavailable &&
                detail[1] === 'movie' &&
                Number(detail[2]) === 987654321
            ) {
                return new Response('{}', {
                    status: 404
                });
            }

            if (detail && fail) {
                return new Response('{}', {
                    status: 503,
                    headers: { 'Retry-After': '7200' }
                });
            }

            const payload = detail ? {
                id: Number(detail[2]),
                vote_average: 8.2,
                vote_count: 4000,
                ...(detail[1] === 'movie'
                    ? { release_date: '2026-12-05' }
                    : { first_air_date: '2026-12-05' })
            } : {
                page: Number(
                    parsed.searchParams.get('page')
                ),
                total_pages: 1,
                total_results: 1,
                results: [{
                    id: 987654321,
                    vote_average: 8.5,
                    vote_count: 4000
                }]
            };

            return new Response(
                JSON.stringify(payload),
                { status: 200 }
            );
        }
    });
}

const idle = await runEditorialRefresh({
    db, client: client()
});
assert.equal(idle.status, 'idle');
assert.equal(requests, 0);
pass('Disabled scheduler makes no HTTP requests');

execute(`
UPDATE moven_editorial.editorial_refresh_state
SET enabled = true,
    next_run_at = clock_timestamp() - interval '1 minute';
`);

let success;
let runId;
let pauses = 0;
for (let invocation = 0; invocation < 10; invocation++) {
    const before = requests;
    success = await runEditorialRefresh({
        db, client: client(), slice: {maxRequests: 3, maxDurationMs: 120000}
    });
    assert.ok(requests - before <= 3);
    runId ??= success.runId;
    assert.equal(success.runId, runId);
    if (success.status !== 'paused') break;
    pauses++;
    // Simulate an interrupted invocation whose lease expired after writing checkpoints.
    if (pauses === 2) {
        execute(`
            UPDATE moven_editorial.editorial_refresh_runs
            SET slice_paused = false, heartbeat_at = clock_timestamp() - interval '16 minutes'
            WHERE run_id = '${runId}';
        `);
    }
}
assert.equal(pauses, 3);
assert.equal(requests, 10);
assert.equal(execute('SELECT count(*) FROM moven_editorial.editorial_refresh_slice_responses;'), '0');
pass('Bounded batches resume the same run without replaying ten TMDB calls');

assert.equal(success.status, 'succeeded');
pass('Worker completes through real PostgreSQL');

assert.equal(success.candidateCount, 4);
pass('Existing and discovered candidates merged');

assert.equal(success.observationCount, 4);
assert.equal(success.requestCount, 10);
assert.equal(
    success.collectionStatistics.eligibleDiscovery.movie
        .uniqueCandidates, 1
);
assert.equal(
    success.collectionStatistics.eligibleDiscovery.tv
        .uniqueCandidates, 1
);
pass('Worker observation and request accounting');

assert.deepEqual(JSON.parse(execute(`
SELECT jsonb_build_object(
    'runs', count(*),
    'status', min(status),
    'requests', sum(request_count),
    'observations', sum(observation_count)
)
FROM moven_editorial.editorial_refresh_runs;
`)), {
    runs: 1,
    status: 'succeeded',
    requests: 10,
    observations: 4
});
pass('Persisted run accounting');

assert.equal(execute(`
SELECT count(*)
FROM moven_editorial.editorial_refresh_observations;
`), '4');
pass('Observations persisted in database');

assert.equal(execute(`
SELECT count(DISTINCT media_type)
FROM moven_editorial.editorial_refresh_observations;
`), '2');
pass('Movie and TV observations stored');

assert.equal(methods.size, 9);
assert.ok(methods.has('scan_plan_with_reference'));
pass('Protected API methods for a resumed run exercised');

const coveredThrough = execute(`
SELECT covered_through::text
FROM moven_editorial.editorial_refresh_state;
`);

assert.equal(coveredThrough, success.window.endDate);
pass('Successful worker advances assigned coverage');

assert.equal(execute(`
SELECT count(*)
FROM moven_editorial.editorial_refresh_runs
WHERE status = 'succeeded'
AND scan_start_date IS NOT NULL
AND scan_end_date IS NOT NULL
AND scan_end_date - scan_start_date = 6;
`), '1');
pass('Initial seven-day window persisted');

const previousRequests = requests;

const next = await runEditorialRefresh({
    db, client: client()
});

assert.equal(next.status, 'idle');
assert.equal(requests, previousRequests);
pass('Successful run cannot immediately repeat');

execute(`
UPDATE moven_editorial.editorial_refresh_state
SET next_run_at = clock_timestamp() - interval '1 second',
    retry_at = NULL,
    covered_through = covered_through - 7;
`);

const coverageBeforeFailure = execute(`
SELECT covered_through::text
FROM moven_editorial.editorial_refresh_state;
`);

const failed = await runEditorialRefresh({
    db, client: client(true)
});

assert.equal(failed.status, 'failed');
pass('HTTP 503 failure handled');

assert.equal(execute(`
SELECT count(*)
FROM moven_editorial.editorial_refresh_runs
WHERE status = 'failed';
`), '1');
pass('Failed run persisted');

assert.equal(execute(`
SELECT retry_at = updated_at + interval '2 hours'
FROM moven_editorial.editorial_refresh_state;
`), 't');
pass('Retry-After deadline persisted exactly');

assert.ok(methods.has('finish_with_retry'));
assert.equal(methods.size, 10);
pass('Protected retry API exercised');

assert.equal(execute(`
SELECT covered_through::text
FROM moven_editorial.editorial_refresh_state;
`), coverageBeforeFailure);
pass('Failed refresh does not advance coverage');

assert.equal(execute(`
SELECT count(*)
FROM moven_editorial.editorial_refresh_observations;
`), '4');
pass('Previous successful observations preserved');

assert.equal(execute(`
SELECT count(*)
FROM moven_editorial.editorial_refresh_runs
WHERE status = 'running';
`), '0');
pass('No abandoned running job');

execute(`
UPDATE moven_editorial.editorial_refresh_state
SET next_run_at = clock_timestamp() - interval '1 minute',
    retry_at = NULL,
    covered_through =
        (clock_timestamp() AT TIME ZONE 'UTC')::date - 40,
    reconciled_through = NULL,
    last_recovery_at = NULL;
`);

const recoveryCoverageBefore = execute(`
SELECT covered_through::text
FROM moven_editorial.editorial_refresh_state;
`);

const recovered = await runEditorialRefresh({
    db, client: client()
});

assert.equal(recovered.status, 'succeeded');
assert.equal(
    recovered.recoveryPlan.refreshMode,
    'recovery'
);
pass('Historical recovery through real PostgreSQL');

assert.equal(
    recovered.recoveryPlan.releaseDiscovery.days,
    39
);
assert.equal(
    recovered.recoveryPlan.availableChanges.days,
    13
);
assert.equal(
    recovered.recoveryPlan.unavailableHistory.days,
    26
);
pass('Historical recovery periods match server plan');

assert.equal(recovered.candidateCount, 4);
assert.equal(recovered.observationCount, 4);
pass('All recovery candidates observed');

const persistedGap = JSON.parse(execute(`
SELECT jsonb_build_object(
    'startDate', gap_start_date::text,
    'endDate', gap_end_date::text,
    'reason', reason
)
FROM moven_editorial.editorial_refresh_gaps
WHERE run_id = '${recovered.runId}'::uuid;
`));

assert.deepEqual(persistedGap, {
    startDate:
        recovered.recoveryPlan.unavailableHistory.startDate,
    endDate:
        recovered.recoveryPlan.unavailableHistory.endDate,
    reason: 'TMDB_HISTORY_UNAVAILABLE'
});
pass('Unavailable history recorded explicitly');

assert.equal(execute(`
SELECT covered_through::text
FROM moven_editorial.editorial_refresh_state;
`), recoveryCoverageBefore);
pass('Verified historical coverage not falsely advanced');

assert.equal(execute(`
SELECT reconciled_through::text
FROM moven_editorial.editorial_refresh_state;
`), recovered.window.endDate);
pass('Reconciled coverage advances correctly');

assert.equal(execute(`
SELECT last_recovery_at IS NOT NULL
FROM moven_editorial.editorial_refresh_state;
`), 't');
pass('Recovery completion timestamp persisted');

assert.equal(execute(`
SELECT count(*)
FROM moven_editorial.editorial_refresh_runs
WHERE status = 'succeeded'
AND refresh_mode = 'recovery';
`), '1');
pass('Successful recovery mode persisted');

assert.equal(execute(`
SELECT count(*)
FROM moven_editorial.editorial_refresh_observations
WHERE run_id = '${recovered.runId}'::uuid;
`), '4');
pass('Recovery observations persisted');

assert.equal(execute(`
SELECT count(*)
FROM moven_editorial.editorial_refresh_runs
WHERE status = 'running';
`), '0');
pass('No abandoned recovery job');


const catalogBeforeUnavailable = execute(`
SELECT md5(COALESCE(string_agg(
    md5(to_jsonb(t)::text), ''
    ORDER BY md5(to_jsonb(t)::text)
), ''))
FROM moven_editorial.editorial_works t;
`);

const calendarBeforeUnavailable = execute(`
SELECT md5(COALESCE(string_agg(
    md5(to_jsonb(t)::text), ''
    ORDER BY md5(to_jsonb(t)::text)
), ''))
FROM moven_editorial.editorial_calendar t;
`);

execute(`
UPDATE moven_editorial.editorial_refresh_state
SET next_run_at = clock_timestamp() - interval '1 second',
    retry_at = NULL,
    reconciled_through =
        (clock_timestamp() AT TIME ZONE 'UTC')::date - 8;
`);

const mixed = await runEditorialRefresh({
    db, client: client(false, true)
});

assert.equal(mixed.status, 'succeeded');
pass('Details HTTP 404 does not abort refresh');

assert.equal(mixed.candidateCount, 4);
assert.equal(mixed.observationCount, 3);
assert.equal(mixed.unavailableCount, 1);
assert.equal(mixed.requestCount, 10);
pass('Mixed result accounting is complete');

assert.deepEqual(JSON.parse(execute(`
SELECT jsonb_build_object(
    'status', status,
    'requests', request_count,
    'observations', observation_count,
    'unavailable', unavailable_count
)
FROM moven_editorial.editorial_refresh_runs
WHERE run_id = '${mixed.runId}'::uuid;
`)), {
    status: 'succeeded',
    requests: 10,
    observations: 3,
    unavailable: 1
});
pass('Mixed counters persisted in PostgreSQL');

assert.deepEqual(JSON.parse(execute(`
SELECT jsonb_agg(jsonb_build_object(
    'media_type', media_type,
    'tmdb_id', tmdb_id,
    'http_status', http_status
))
FROM moven_editorial.editorial_refresh_unavailable
WHERE run_id = '${mixed.runId}'::uuid;
`)), [{
    media_type: 'movie',
    tmdb_id: 987654321,
    http_status: 404
}]);
pass('Exact unavailable identity persisted');

assert.equal(execute(`
SELECT count(*)
FROM moven_editorial.editorial_refresh_observations
WHERE run_id = '${mixed.runId}'::uuid
AND media_type = 'movie'
AND tmdb_id = 987654321;
`), '0');
pass('Unavailable work is not stored as available');

assert.equal(execute(`
SELECT count(*)
FROM moven_editorial.editorial_refresh_observations
WHERE run_id = '${mixed.runId}'::uuid
AND media_type = 'tv'
AND tmdb_id = 987654321;
`), '1');
pass('Same numeric TV identity remains independent');

assert.ok(methods.has('record_unavailable'));
assert.equal(methods.size, 11);
pass('Protected unavailable API exercised');

assert.equal(execute(`
SELECT reconciled_through::text
FROM moven_editorial.editorial_refresh_state;
`), mixed.window.endDate);
pass('Completed mixed refresh advances coverage');

assert.equal(execute(`
SELECT md5(COALESCE(string_agg(
    md5(to_jsonb(t)::text), ''
    ORDER BY md5(to_jsonb(t)::text)
), ''))
FROM moven_editorial.editorial_works t;
`), catalogBeforeUnavailable);

assert.equal(execute(`
SELECT md5(COALESCE(string_agg(
    md5(to_jsonb(t)::text), ''
    ORDER BY md5(to_jsonb(t)::text)
), ''))
FROM moven_editorial.editorial_calendar t;
`), calendarBeforeUnavailable);
pass('Catalog and calendar remain unchanged');

assert.equal(execute(`
SELECT count(*)
FROM moven_editorial.editorial_refresh_runs
WHERE status = 'running';
`), '0');
pass('Mixed refresh leaves no abandoned job');

assert.equal(checks, 39);
console.log(`INTEGRATION TESTS: ${checks}/39 PASS`);
"""

def main():
    assert sql("""
SELECT count(*)
FROM moven_editorial.editorial_refresh_state
WHERE singleton AND NOT enabled;
""") == "1", "Main scheduler must be disabled"

    before = fingerprint()
    created = False

    try:
        sql(f"CREATE DATABASE {DATABASE} TEMPLATE template0;")
        created = True

        dump = subprocess.check_output([
            "docker", "exec", CONTAINER,
            "pg_dump", "-U", "supabase_admin",
            "-d", "postgres",
            "-n", "moven_editorial",
            "-n", "moven_refresh_api",
            "--format=plain"
        ], timeout=60)

        subprocess.run([
            "docker", "exec", "-i", CONTAINER,
            "psql", "-X", "-q",
            "-U", "supabase_admin",
            "-d", DATABASE,
            "-v", "ON_ERROR_STOP=1"
        ], input=dump, check=True, timeout=60)

        assert fingerprint(DATABASE) == before
        migration = next((ROOT / "supabase/migrations").glob("20261213111000*")).read_text()
        sql("SET ROLE postgres;\n" + migration, DATABASE)

        sql("""
BEGIN;
DELETE FROM moven_editorial.editorial_calendar;
DELETE FROM moven_editorial.editorial_history;
DELETE FROM moven_editorial.editorial_refresh_observations;
DELETE FROM moven_editorial.editorial_refresh_gaps;
DELETE FROM moven_editorial.editorial_refresh_unavailable;
DELETE FROM moven_editorial.editorial_refresh_runs;

UPDATE moven_editorial.editorial_refresh_state
SET enabled = false,
    next_run_at = NULL,
    retry_at = NULL,
    last_success_at = NULL,
    covered_through = NULL,
    reconciled_through = NULL,
    last_recovery_at = NULL;

DELETE FROM moven_editorial.editorial_works
WHERE (media_type, tmdb_id) NOT IN (
    SELECT media_type, min(tmdb_id)
    FROM moven_editorial.editorial_works
    GROUP BY media_type
);
COMMIT;
""", DATABASE)

        assert sql("""
SELECT count(*)
FROM moven_editorial.editorial_works;
""", DATABASE) == "2"

        env = dict(os.environ)
        env["MOVEN_TEST_DATABASE"] = DATABASE

        subprocess.run([
            "node", "--input-type=module", "-"
        ], input=JS, text=True, env=env,
           check=True, timeout=90)

    finally:
        if created:
            sql(f"DROP DATABASE {DATABASE} WITH (FORCE);")

        assert sql(f"""
SELECT count(*) FROM pg_database
WHERE datname = '{DATABASE}';
""") == "0"

        assert fingerprint() == before

        print("Temporary database removed: PASS")
        print("Main database fingerprints: MATCH")

if __name__ == "__main__":
    main()
