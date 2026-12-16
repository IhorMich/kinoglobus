import {
    TmdbError,
    normalizeObservation
} from './editorial-tmdb-client.mjs';

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SQL = Object.freeze({
    claim: `
        SELECT
            claimed_run_id,
            claimed_lease_token,
            claimed_scheduled_for,
            claimed_attempt
        FROM moven_refresh_api.claim()
    `,

    heartbeat: `
        SELECT moven_refresh_api.heartbeat(
            $1::uuid,
            $2::uuid
        ) AS accepted
    `,

    scanWindow: `
        SELECT
            scan_start_date::text AS scan_start_date,
            scan_end_date::text AS scan_end_date
        FROM moven_refresh_api.scan_window(
            $1::uuid,
            $2::uuid
        )
    `,

    scanPlan: `
        SELECT
            scan_start_date::text AS scan_start_date,
            scan_end_date::text AS scan_end_date,
            refresh_mode
        FROM moven_refresh_api.scan_plan(
            $1::uuid,
            $2::uuid
        )
    `,

    scanPlanWithReference: `
        SELECT
            scan_start_date::text AS scan_start_date,
            scan_end_date::text AS scan_end_date,
            refresh_mode,
            reference_day::text AS reference_day
        FROM moven_refresh_api.scan_plan_with_reference(
            $1::uuid,
            $2::uuid
        )
    `,

    catalog: `
        SELECT media_type, tmdb_id
        FROM moven_refresh_api.catalog(
            $1::uuid,
            $2::uuid
        )
        ORDER BY media_type, tmdb_id
    `,

    record: `
        SELECT moven_refresh_api.record_observation(
            $1::uuid,
            $2::uuid,
            $3::text,
            $4::bigint,
            $5::numeric,
            $6::bigint,
            $7::date,
            $8::text::jsonb
        ) AS accepted
    `,

    recordUnavailable: `
        SELECT moven_refresh_api.record_unavailable(
            $1::uuid,
            $2::uuid,
            $3::text,
            $4::bigint
        ) AS accepted
    `,

    finish: `
        SELECT moven_refresh_api.finish(
            $1::uuid,
            $2::uuid,
            $3::boolean,
            $4::integer,
            $5::text
        ) AS accepted
    `,

    finishWithRetry: `
        SELECT moven_refresh_api.finish_with_retry(
            $1::uuid,
            $2::uuid,
            $3::boolean,
            $4::integer,
            $5::text,
            $6::bigint
        ) AS accepted
    `
});

function requireIdentity(identity) {
    if (
        !identity ||
        typeof identity.runId !== 'string' ||
        typeof identity.leaseToken !== 'string' ||
        !UUID_PATTERN.test(identity.runId) ||
        !UUID_PATTERN.test(identity.leaseToken)
    ) {
        throw new TmdbError(
            'INVALID_DATABASE_IDENTITY'
        );
    }

    return [
        identity.runId,
        identity.leaseToken
    ];
}

function requireInteger(value, minimum, maximum) {
    if (
        typeof value === 'string' &&
        /^\d+$/.test(value)
    ) {
        value = Number(value);
    }

    if (
        !Number.isSafeInteger(value) ||
        value < minimum ||
        value > maximum
    ) {
        throw new TmdbError(
            'INVALID_DATABASE_INTEGER'
        );
    }

    return value;
}

function requireMedia(value) {
    if (value !== 'movie' && value !== 'tv') {
        throw new TmdbError(
            'INVALID_DATABASE_MEDIA'
        );
    }

    return value;
}

function requireTimestamp(value) {
    if (
        typeof value !== 'string' &&
        !(value instanceof Date)
    ) {
        throw new TmdbError(
            'INVALID_DATABASE_TIMESTAMP'
        );
    }

    const date = new Date(value);

    if (!Number.isFinite(date.getTime())) {
        throw new TmdbError(
            'INVALID_DATABASE_TIMESTAMP'
        );
    }

    return date.toISOString();
}

export function createEditorialPostgresAdapter({
    query
} = {}) {
    if (typeof query !== 'function') {
        throw new TmdbError(
            'INVALID_DATABASE_TRANSPORT'
        );
    }

    async function execute(statement, parameters = []) {
        let result;

        try {
            result = await query(
                statement,
                parameters
            );
        } catch {
            throw new TmdbError(
                'DATABASE_QUERY_FAILED'
            );
        }

        if (!Array.isArray(result?.rows)) {
            throw new TmdbError(
                'INVALID_DATABASE_RESPONSE'
            );
        }

        return result.rows;
    }

    async function accepted(statement, parameters) {
        const rows = await execute(
            statement,
            parameters
        );

        if (
            rows.length !== 1 ||
            typeof rows[0]?.accepted !== 'boolean'
        ) {
            throw new TmdbError(
                'INVALID_DATABASE_BOOLEAN'
            );
        }

        return rows[0].accepted;
    }

    async function claim() {
        const rows = await execute(SQL.claim);

        if (rows.length === 0) return null;

        if (rows.length !== 1) {
            throw new TmdbError(
                'INVALID_DATABASE_CLAIM_COUNT'
            );
        }

        const row = rows[0];

        const identity = {
            runId: row.claimed_run_id,
            leaseToken: row.claimed_lease_token
        };

        requireIdentity(identity);

        return {
            ...identity,
            scheduledFor: requireTimestamp(
                row.claimed_scheduled_for
            ),
            attempt: requireInteger(
                row.claimed_attempt,
                1,
                3
            )
        };
    }

    async function heartbeat(identity) {
        return accepted(
            SQL.heartbeat,
            requireIdentity(identity)
        );
    }

    function validateScanWindow(rows) {

        if (rows.length !== 1) {
            throw new TmdbError(
                'INVALID_SCAN_WINDOW'
            );
        }

        function parseDate(value) {
            if (
                typeof value !== 'string' ||
                !/^\d{4}-\d{2}-\d{2}$/.test(value)
            ) {
                throw new TmdbError(
                    'INVALID_SCAN_WINDOW'
                );
            }

            const timestamp = Date.parse(
                value + 'T00:00:00Z'
            );

            if (
                !Number.isFinite(timestamp) ||
                new Date(timestamp)
                    .toISOString().slice(0, 10) !== value
            ) {
                throw new TmdbError(
                    'INVALID_SCAN_WINDOW'
                );
            }

            return timestamp;
        }

        const startDate = rows[0]?.scan_start_date;
        const endDate = rows[0]?.scan_end_date;

        const days = (
            parseDate(endDate) -
            parseDate(startDate)
        ) / 86400000 + 1;

        if (days < 1 || days > 366) {
            throw new TmdbError(
                'INVALID_SCAN_WINDOW'
            );
        }

        return { startDate, endDate };
    }

    async function getScanWindow(identity) {
        const rows = await execute(
            SQL.scanWindow,
            requireIdentity(identity)
        );

        return validateScanWindow(rows);
    }

    async function getScanPlan(identity) {
        const rows = await execute(
            SQL.scanPlan,
            requireIdentity(identity)
        );

        const window = validateScanWindow(rows);
        const refreshMode = rows[0]?.refresh_mode;

        if (
            refreshMode !== 'incremental' &&
            refreshMode !== 'recovery'
        ) {
            throw new TmdbError(
                'INVALID_REFRESH_MODE'
            );
        }

        return {
            ...window,
            refreshMode
        };
    }

    async function getScanPlanWithReference(identity) {
        const rows = await execute(
            SQL.scanPlanWithReference,
            requireIdentity(identity)
        );

        const window = validateScanWindow(rows);
        const refreshMode = rows[0]?.refresh_mode;

        if (
            refreshMode !== 'incremental' &&
            refreshMode !== 'recovery'
        ) {
            throw new TmdbError(
                'INVALID_REFRESH_MODE'
            );
        }

        const referenceDay = rows[0]?.reference_day;

        if (
            typeof referenceDay !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}$/.test(referenceDay)
        ) {
            throw new TmdbError(
                'INVALID_REFRESH_REFERENCE_DAY'
            );
        }

        const referenceTime = Date.parse(
            referenceDay + 'T00:00:00Z'
        );

        if (
            !Number.isFinite(referenceTime) ||
            new Date(referenceTime)
                .toISOString().slice(0, 10) !== referenceDay
        ) {
            throw new TmdbError(
                'INVALID_REFRESH_REFERENCE_DAY'
            );
        }

        return {
            ...window,
            refreshMode,
            referenceDay
        };
    }

    async function listExistingWorks(identity) {
        const rows = await execute(
            SQL.catalog,
            requireIdentity(identity)
        );

        const seen = new Set();

        return rows.map(row => {
            const media = requireMedia(
                row.media_type
            );

            const id = requireInteger(
                row.tmdb_id,
                1,
                Number.MAX_SAFE_INTEGER
            );

            const key = `${media}:${id}`;

            if (seen.has(key)) {
                throw new TmdbError(
                    'DUPLICATE_DATABASE_IDENTITY'
                );
            }

            seen.add(key);

            return {
                media_type: media,
                tmdb_id: id
            };
        });
    }

    async function recordUnavailable(data) {
        const identity = requireIdentity(data);

        const media = data.media_type;
        const id = data.tmdb_id;

        if (
            (media !== 'movie' && media !== 'tv') ||
            !Number.isSafeInteger(id) ||
            id <= 0
        ) {
            throw new TmdbError(
                'INVALID_UNAVAILABLE_OBSERVATION'
            );
        }

        return accepted(SQL.recordUnavailable, [
            ...identity,
            media,
            id
        ]);
    }

    async function recordObservation(data) {
        const identity = requireIdentity(data);

        const observation = data.observation;

        if (
            !observation ||
            typeof observation !== 'object'
        ) {
            throw new TmdbError(
                'INVALID_OBSERVATION'
            );
        }

        const normalized = normalizeObservation(
            observation.media_type,
            observation.tmdb_id,
            observation.payload
        );

        for (const key of [
            'rating',
            'votes',
            'release_date'
        ]) {
            if (
                observation[key] !==
                normalized[key]
            ) {
                throw new TmdbError(
                    'OBSERVATION_PAYLOAD_MISMATCH'
                );
            }
        }

        return accepted(SQL.record, [
            ...identity,
            normalized.media_type,
            normalized.tmdb_id,
            normalized.rating,
            normalized.votes,
            normalized.release_date,
            JSON.stringify(normalized.payload)
        ]);
    }

    async function finish(data) {
        const identity = requireIdentity(data);

        if (typeof data.success !== 'boolean') {
            throw new TmdbError(
                'INVALID_COMPLETION_STATUS'
            );
        }

        if (
            !Number.isInteger(data.requestCount) ||
            data.requestCount < 0 ||
            data.requestCount > 2147483647
        ) {
            throw new TmdbError(
                'INVALID_REQUEST_COUNT'
            );
        }

        if (data.success) {
            if (data.errorCode !== null) {
                throw new TmdbError(
                    'INVALID_COMPLETION_ERROR'
                );
            }
        } else {
            if (
                typeof data.errorCode !== 'string' ||
                !/^[A-Z0-9_]{1,64}$/.test(
                    data.errorCode
                )
            ) {
                throw new TmdbError(
                    'INVALID_COMPLETION_ERROR'
                );
            }
        }

        const parameters = [
            ...identity,
            data.success,
            data.requestCount,
            data.errorCode
        ];

        const retryAfter = data.retryAfter ?? null;

        if (retryAfter !== null) {
            if (
                data.success ||
                !Number.isSafeInteger(retryAfter) ||
                retryAfter < 0
            ) {
                throw new TmdbError(
                    'INVALID_RETRY_AFTER'
                );
            }

            return accepted(SQL.finishWithRetry, [
                ...parameters,
                retryAfter
            ]);
        }

        return accepted(SQL.finish, parameters);
    }


    async function getRunPolicy(identity) {
        const rows = await execute(
            'SELECT moven_refresh_api.run_policy($1::uuid, $2::uuid) AS policy',
            requireIdentity(identity)
        );

        if (rows.length !== 1 || !rows[0]?.policy) {
            throw new TmdbError('RUN_POLICY_UNAVAILABLE');
        }

        return rows[0].policy;
    }

    async function loadSlice(identity) {
        const [row] = await execute(
            'SELECT moven_refresh_api.load_slice($1::uuid, $2::uuid) AS checkpoint',
            requireIdentity(identity)
        );
        if (!row?.checkpoint) throw new TmdbError('LEASE_LOST');
        return row.checkpoint;
    }

    async function saveSliceResponse(data) {
        return accepted('SELECT moven_refresh_api.save_slice_response($1::uuid, $2::uuid, $3::text, $4::integer, $5::text::jsonb) AS accepted',
            [...requireIdentity(data), data.key, data.status, JSON.stringify(data.payload ?? null)]);
    }

    async function pauseSlice(identity) {
        return accepted('SELECT moven_refresh_api.pause_slice($1::uuid, $2::uuid) AS accepted',
            requireIdentity(identity));
    }

    return Object.freeze({
        getRunPolicy,
        loadSlice,
        saveSliceResponse,
        pauseSlice,
        claim,
        heartbeat,
        getScanWindow,
        getScanPlan,
        getScanPlanWithReference,
        listExistingWorks,
        recordObservation,
        recordUnavailable,
        finish
    });
}
