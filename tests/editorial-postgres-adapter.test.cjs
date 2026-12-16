const test = require('node:test');
const assert = require('node:assert/strict');

const modulePromise = import(
    '../supabase/functions/_shared/editorial-postgres-adapter.mjs'
);

const identity = {
    runId: '11111111-1111-4111-8111-111111111111',
    leaseToken: '22222222-2222-4222-8222-222222222222'
};

const claimRow = {
    claimed_run_id: identity.runId,
    claimed_lease_token: identity.leaseToken,
    claimed_scheduled_for: '2026-12-11T12:00:00Z',
    claimed_attempt: 1
};

function code(expected) {
    return error => error.code === expected;
}

function observation(media = 'movie') {
    return {
        media_type: media,
        tmdb_id: 123,
        rating: 8.2,
        votes: 4000,
        release_date: '2026-12-05',
        payload: {
            id: 123,
            vote_average: 8.2,
            vote_count: 4000,
            ...(media === 'movie'
                ? { release_date: '2026-12-05' }
                : { first_air_date: '2026-12-05' })
        }
    };
}

async function setup(handler) {
    const {
        createEditorialPostgresAdapter
    } = await modulePromise;

    const calls = [];

    const db = createEditorialPostgresAdapter({
        query: async (sql, params) => {
            calls.push({ sql, params });

            return handler
                ? handler(sql, params, calls.length)
                : { rows: [{ accepted: true }] };
        }
    });

    return { db, calls };
}

test('01 Invalid transport rejected', async () => {
    const {
        createEditorialPostgresAdapter
    } = await modulePromise;

    assert.throws(
        () => createEditorialPostgresAdapter({}),
        code('INVALID_DATABASE_TRANSPORT')
    );
});

test('02 Idle claim returns null', async () => {
    const { db, calls } = await setup(
        () => ({ rows: [] })
    );

    assert.equal(await db.claim(), null);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, []);
    assert.match(calls[0].sql, /moven_refresh_api\.claim\(\)/);
});

test('03 Valid claim normalized', async () => {
    const { db } = await setup(
        () => ({ rows: [claimRow] })
    );

    assert.deepEqual(await db.claim(), {
        ...identity,
        scheduledFor: '2026-12-11T12:00:00.000Z',
        attempt: 1
    });
});

test('04 Driver Date and integer string supported', async () => {
    const { db } = await setup(() => ({
        rows: [{
            ...claimRow,
            claimed_scheduled_for: new Date(
                '2026-12-11T13:00:00+01:00'
            ),
            claimed_attempt: '2'
        }]
    }));

    const result = await db.claim();

    assert.equal(result.attempt, 2);
    assert.equal(
        result.scheduledFor,
        '2026-12-11T12:00:00.000Z'
    );
});

test('05 Multiple claims rejected', async () => {
    const { db } = await setup(
        () => ({ rows: [claimRow, claimRow] })
    );

    await assert.rejects(
        db.claim(),
        code('INVALID_DATABASE_CLAIM_COUNT')
    );
});

test('06 Invalid claim identity rejected', async () => {
    const { db } = await setup(() => ({
        rows: [{
            ...claimRow,
            claimed_run_id: 'invalid'
        }]
    }));

    await assert.rejects(
        db.claim(),
        code('INVALID_DATABASE_IDENTITY')
    );
});

test('07 Invalid claim timestamp rejected', async () => {
    const { db } = await setup(() => ({
        rows: [{
            ...claimRow,
            claimed_scheduled_for: 'invalid'
        }]
    }));

    await assert.rejects(
        db.claim(),
        code('INVALID_DATABASE_TIMESTAMP')
    );
});

test('08 Invalid attempt rejected', async () => {
    const { db } = await setup(() => ({
        rows: [{
            ...claimRow,
            claimed_attempt: 4
        }]
    }));

    await assert.rejects(
        db.claim(),
        code('INVALID_DATABASE_INTEGER')
    );
});

test('09 Heartbeat uses parameterized SQL', async () => {
    const { db, calls } = await setup();

    assert.equal(await db.heartbeat(identity), true);

    assert.deepEqual(calls[0].params, [
        identity.runId,
        identity.leaseToken
    ]);

    assert.match(calls[0].sql, /\$1::uuid/);
    assert.match(calls[0].sql, /\$2::uuid/);

    assert.ok(
        !calls[0].sql.includes(identity.leaseToken)
    );
});

test('10 Rejected heartbeat preserved', async () => {
    const { db } = await setup(
        () => ({ rows: [{ accepted: false }] })
    );

    assert.equal(
        await db.heartbeat(identity),
        false
    );
});

test('11 Invalid identity rejected before SQL', async () => {
    const { db, calls } = await setup();

    await assert.rejects(
        db.heartbeat({
            ...identity,
            leaseToken: "'; SELECT 1; --"
        }),
        code('INVALID_DATABASE_IDENTITY')
    );

    assert.equal(calls.length, 0);
});

test('12 Nonboolean response rejected', async () => {
    const { db } = await setup(
        () => ({ rows: [{ accepted: 't' }] })
    );

    await assert.rejects(
        db.heartbeat(identity),
        code('INVALID_DATABASE_BOOLEAN')
    );
});

test('13 Empty boolean response rejected', async () => {
    const { db } = await setup(
        () => ({ rows: [] })
    );

    await assert.rejects(
        db.heartbeat(identity),
        code('INVALID_DATABASE_BOOLEAN')
    );
});

test('14 Invalid response envelope rejected', async () => {
    const { db } = await setup(() => ({}));

    await assert.rejects(
        db.claim(),
        code('INVALID_DATABASE_RESPONSE')
    );
});

test('15 Database errors sanitized', async () => {
    const { db } = await setup(() => {
        throw new Error('synthetic-secret-password');
    });

    await assert.rejects(db.claim(), error => {
        assert.equal(
            error.code,
            'DATABASE_QUERY_FAILED'
        );

        assert.ok(
            !String(error).includes(
                'synthetic-secret-password'
            )
        );

        return true;
    });
});

test('16 Catalog lease checked atomically', async () => {
    const { db, calls } = await setup(
        () => ({
                rows: [
                    { media_type: 'movie', tmdb_id: '123' },
                    { media_type: 'tv', tmdb_id: '123' }
                ]
            })
    );

    assert.deepEqual(
        await db.listExistingWorks(identity),
        [
            { media_type: 'movie', tmdb_id: 123 },
            { media_type: 'tv', tmdb_id: 123 }
        ]
    );

    assert.equal(calls.length, 1);
    assert.match(calls[0].sql, /moven_refresh_api\.catalog/);
    assert.deepEqual(calls[0].params, [
        identity.runId,
        identity.leaseToken
    ]);
    assert.match(calls[0].sql, /\$1::uuid/);
    assert.match(calls[0].sql, /\$2::uuid/);
});

test('17 Protected catalog rejection stops reading', async () => {
    const { db, calls } = await setup(() => {
        throw new Error('catalog access rejected');
    });

    await assert.rejects(
        db.listExistingWorks(identity),
        code('DATABASE_QUERY_FAILED')
    );

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, [
        identity.runId,
        identity.leaseToken
    ]);
});

test('18 Duplicate catalog identities rejected', async () => {
    const { db } = await setup(
        () => ({
                rows: [
                    { media_type: 'movie', tmdb_id: 123 },
                    { media_type: 'movie', tmdb_id: '123' }
                ]
            })
    );

    await assert.rejects(
        db.listExistingWorks(identity),
        code('DUPLICATE_DATABASE_IDENTITY')
    );
});

test('19 Unsafe BIGINT rejected', async () => {
    const { db } = await setup(
        () => ({
                rows: [{
                    media_type: 'movie',
                    tmdb_id: '9007199254740993'
                }]
            })
    );

    await assert.rejects(
        db.listExistingWorks(identity),
        code('INVALID_DATABASE_INTEGER')
    );
});

test('20 Invalid catalog media rejected', async () => {
    const { db } = await setup(
        () => ({
                rows: [{
                    media_type: 'person',
                    tmdb_id: 123
                }]
            })
    );

    await assert.rejects(
        db.listExistingWorks(identity),
        code('INVALID_DATABASE_MEDIA')
    );
});

test('21 Movie observation parameters correct', async () => {
    const { db, calls } = await setup();

    const value = observation();

    assert.equal(
        await db.recordObservation({
            ...identity,
            observation: value
        }),
        true
    );

    assert.deepEqual(calls[0].params, [
        identity.runId,
        identity.leaseToken,
        'movie',
        123,
        8.2,
        4000,
        '2026-12-05',
        JSON.stringify(value.payload)
    ]);

    assert.match(
        calls[0].sql,
        /moven_refresh_api\.record_observation/
    );

    assert.match(calls[0].sql, /\$8::text::jsonb/);
});

test('22 TV observation parameters correct', async () => {
    const { db, calls } = await setup();

    await db.recordObservation({
        ...identity,
        observation: observation('tv')
    });

    assert.equal(calls[0].params[2], 'tv');
    assert.equal(
        calls[0].params[6],
        '2026-12-05'
    );
});

test('23 Observation mismatch rejected before SQL', async () => {
    const { db, calls } = await setup();

    for (const patch of [
        { rating: 9.9 },
        { votes: 9999 },
        { release_date: '2026-12-06' }
    ]) {
        await assert.rejects(
            db.recordObservation({
                ...identity,
                observation: {
                    ...observation(),
                    ...patch
                }
            }),
            code('OBSERVATION_PAYLOAD_MISMATCH')
        );
    }

    assert.equal(calls.length, 0);
});

test('24 Missing observation rejected', async () => {
    const { db, calls } = await setup();

    await assert.rejects(
        db.recordObservation(identity),
        code('INVALID_OBSERVATION')
    );

    assert.equal(calls.length, 0);
});

test('25 Unknown release date preserved', async () => {
    const { db, calls } = await setup();

    const value = observation();

    value.release_date = null;
    value.payload.release_date = '';

    await db.recordObservation({
        ...identity,
        observation: value
    });

    assert.equal(calls[0].params[6], null);
});

test('26 Observation rejection preserved', async () => {
    const { db } = await setup(
        () => ({ rows: [{ accepted: false }] })
    );

    assert.equal(
        await db.recordObservation({
            ...identity,
            observation: observation()
        }),
        false
    );
});

test('27 Successful completion parameters correct', async () => {
    const { db, calls } = await setup();

    assert.equal(await db.finish({
        ...identity,
        success: true,
        requestCount: 6,
        errorCode: null
    }), true);

    assert.deepEqual(calls[0].params, [
        identity.runId,
        identity.leaseToken,
        true,
        6,
        null
    ]);

    assert.match(calls[0].sql, /moven_refresh_api\.finish/);
});

test('28 Failed completion parameters correct', async () => {
    const { db, calls } = await setup();

    await db.finish({
        ...identity,
        success: false,
        requestCount: 3,
        errorCode: 'TMDB_HTTP_503'
    });

    assert.deepEqual(calls[0].params.slice(2), [
        false,
        3,
        'TMDB_HTTP_503'
    ]);
});

test('29 Invalid completion status rejected', async () => {
    const { db, calls } = await setup();

    await assert.rejects(
        db.finish({
            ...identity,
            success: 'true',
            requestCount: 1,
            errorCode: null
        }),
        code('INVALID_COMPLETION_STATUS')
    );

    assert.equal(calls.length, 0);
});

test('30 Invalid request counts rejected', async () => {
    const { db, calls } = await setup();

    for (const count of [
        -1, 1.5, 2147483648, '3', null
    ]) {
        await assert.rejects(
            db.finish({
                ...identity,
                success: true,
                requestCount: count,
                errorCode: null
            }),
            code('INVALID_REQUEST_COUNT')
        );
    }

    assert.equal(calls.length, 0);
});

test('31 Invalid completion error codes rejected', async () => {
    const { db, calls } = await setup();

    for (const [success, errorCode] of [
        [true, 'UNEXPECTED_ERROR'],
        [false, null],
        [false, 'invalid error'],
        [false, 'X'.repeat(65)]
    ]) {
        await assert.rejects(
            db.finish({
                ...identity,
                success,
                requestCount: 1,
                errorCode
            }),
            code('INVALID_COMPLETION_ERROR')
        );
    }

    assert.equal(calls.length, 0);
});

test('32 Ambiguous completion not retried by adapter', async () => {
    const { db, calls } = await setup(() => {
        throw new Error('connection lost');
    });

    await assert.rejects(
        db.finish({
            ...identity,
            success: true,
            requestCount: 6,
            errorCode: null
        }),
        code('DATABASE_QUERY_FAILED')
    );

    assert.equal(calls.length, 1);
});


test('33 All methods use protected API exclusively', async () => {
    const { db, calls } = await setup(sql => {
        if (sql.includes('moven_refresh_api.claim(')) {
            return { rows: [claimRow] };
        }

        if (sql.includes('moven_refresh_api.catalog(')) {
            return {
                rows: [{ media_type: 'movie', tmdb_id: 123 }]
            };
        }

        return { rows: [{ accepted: true }] };
    });

    await db.claim();
    await db.heartbeat(identity);
    await db.listExistingWorks(identity);

    await db.recordObservation({
        ...identity,
        observation: observation()
    });

    await db.finish({
        ...identity,
        success: true,
        requestCount: 1,
        errorCode: null
    });

    assert.equal(calls.length, 5);

    const methods = [
        'claim', 'heartbeat', 'catalog',
        'record_observation', 'finish'
    ];

    calls.forEach((call, index) => {
        assert.ok(call.sql.includes(
            'moven_refresh_api.' + methods[index] + '('
        ));
        assert.ok(!call.sql.includes('moven_editorial.'));
    });
});

test('34 Invalid catalog identity never reaches SQL', async () => {
    const { db, calls } = await setup();

    await assert.rejects(
        db.listExistingWorks({
            ...identity,
            leaseToken: 'invalid'
        }),
        code('INVALID_DATABASE_IDENTITY')
    );

    assert.equal(calls.length, 0);
});

test('35 Empty protected catalog response preserved', async () => {
    const { db, calls } = await setup(
        () => ({ rows: [] })
    );

    assert.deepEqual(
        await db.listExistingWorks(identity),
        []
    );

    assert.equal(calls.length, 1);
});

test('36 Protected catalog errors sanitized', async () => {
    const { db } = await setup(() => {
        throw new Error('synthetic-secret-credential');
    });

    await assert.rejects(
        db.listExistingWorks(identity),
        error => {
            assert.equal(error.code, 'DATABASE_QUERY_FAILED');
            assert.ok(!String(error).includes(
                'synthetic-secret-credential'
            ));
            return true;
        }
    );
});


test('37 Extended API receives Retry-After', async () => {
    const { db, calls } = await setup();

    assert.equal(await db.finish({
        ...identity,
        success: false,
        requestCount: 3,
        errorCode: 'TMDB_HTTP_429',
        retryAfter: 7200
    }), true);

    assert.match(
        calls[0].sql,
        /moven_refresh_api\.finish_with_retry\(/
    );

    assert.deepEqual(calls[0].params, [
        identity.runId,
        identity.leaseToken,
        false,
        3,
        'TMDB_HTTP_429',
        7200
    ]);
});

test('38 Invalid Retry-After rejected before query', async () => {
    const { db, calls } = await setup();

    for (const retryAfter of [
        -1, 1.5, '7200', Infinity,
        Number.MAX_SAFE_INTEGER + 1
    ]) {
        await assert.rejects(db.finish({
            ...identity,
            success: false,
            requestCount: 3,
            errorCode: 'TMDB_HTTP_429',
            retryAfter
        }), code('INVALID_RETRY_AFTER'));
    }

    assert.equal(calls.length, 0);
});

test('39 Successful completion rejects Retry-After', async () => {
    const { db, calls } = await setup();

    await assert.rejects(db.finish({
        ...identity,
        success: true,
        requestCount: 3,
        errorCode: null,
        retryAfter: 7200
    }), code('INVALID_RETRY_AFTER'));

    assert.equal(calls.length, 0);
});

test('40 Zero Retry-After uses extended API', async () => {
    const { db, calls } = await setup();

    await db.finish({
        ...identity,
        success: false,
        requestCount: 3,
        errorCode: 'TMDB_HTTP_429',
        retryAfter: 0
    });

    assert.match(calls[0].sql, /finish_with_retry/);
    assert.equal(calls[0].params[5], 0);
});


test('41 Protected scan window uses exact lease identity', async () => {
    const { db, calls } = await setup(() => ({
        rows: [{
            scan_start_date: '2026-11-20',
            scan_end_date: '2026-12-10'
        }]
    }));

    assert.deepEqual(await db.getScanWindow(identity), {
        startDate: '2026-11-20',
        endDate: '2026-12-10'
    });

    assert.equal(calls.length, 1);
    assert.match(
        calls[0].sql,
        /moven_refresh_api\.scan_window\(/
    );

    assert.deepEqual(calls[0].params, [
        identity.runId,
        identity.leaseToken
    ]);
});

test('42 Missing or duplicate scan windows rejected', async () => {
    const row = {
        scan_start_date: '2026-12-04',
        scan_end_date: '2026-12-10'
    };

    for (const rows of [[], [row, row]]) {
        const { db } = await setup(() => ({ rows }));

        await assert.rejects(
            db.getScanWindow(identity),
            code('INVALID_SCAN_WINDOW')
        );
    }
});

test('43 Invalid scan window dates rejected', async () => {
    for (const row of [
        {
            scan_start_date: '2026-02-30',
            scan_end_date: '2026-03-05'
        },
        {
            scan_start_date: '2026-12-11',
            scan_end_date: '2026-12-10'
        },
        {
            scan_start_date: '2025-01-01',
            scan_end_date: '2026-12-10'
        },
        {
            scan_start_date: null,
            scan_end_date: '2026-12-10'
        }
    ]) {
        const { db } = await setup(() => ({
            rows: [row]
        }));

        await assert.rejects(
            db.getScanWindow(identity),
            code('INVALID_SCAN_WINDOW')
        );
    }
});

test('44 Invalid scan identity never reaches SQL', async () => {
    const { db, calls } = await setup();

    await assert.rejects(
        db.getScanWindow({
            ...identity,
            leaseToken: 'invalid'
        }),
        code('INVALID_DATABASE_IDENTITY')
    );

    assert.equal(calls.length, 0);
});

test('45 Maximum recovery window accepted', async () => {
    const { db } = await setup(() => ({
        rows: [{
            scan_start_date: '2024-01-01',
            scan_end_date: '2024-12-31'
        }]
    }));

    assert.deepEqual(await db.getScanWindow(identity), {
        startDate: '2024-01-01',
        endDate: '2024-12-31'
    });
});

test('46 Scan window API errors sanitized', async () => {
    const { db } = await setup(() => {
        throw new Error('synthetic-secret-credential');
    });

    await assert.rejects(
        db.getScanWindow(identity),
        error => {
            assert.equal(error.code, 'DATABASE_QUERY_FAILED');
            assert.ok(!String(error).includes(
                'synthetic-secret-credential'
            ));
            return true;
        }
    );
});


test('47 Scan plan uses exact protected API and lease', async () => {
    const { db, calls } = await setup(() => ({
        rows: [{
            scan_start_date: '2026-12-04',
            scan_end_date: '2026-12-10',
            refresh_mode: 'incremental'
        }]
    }));

    assert.deepEqual(await db.getScanPlan(identity), {
        startDate: '2026-12-04',
        endDate: '2026-12-10',
        refreshMode: 'incremental'
    });

    assert.equal(calls.length, 1);

    assert.match(
        calls[0].sql,
        /moven_refresh_api\.scan_plan\(/
    );

    assert.deepEqual(calls[0].params, [
        identity.runId,
        identity.leaseToken
    ]);
});

test('48 Recovery mode and maximum window preserved', async () => {
    const { db } = await setup(() => ({
        rows: [{
            scan_start_date: '2024-01-01',
            scan_end_date: '2024-12-31',
            refresh_mode: 'recovery'
        }]
    }));

    assert.deepEqual(await db.getScanPlan(identity), {
        startDate: '2024-01-01',
        endDate: '2024-12-31',
        refreshMode: 'recovery'
    });
});

test('49 Invalid or missing refresh modes rejected', async () => {
    for (const refresh_mode of [
        undefined, null, '', 'unknown',
        'RECOVERY', 1, true, {}
    ]) {
        const { db } = await setup(() => ({
            rows: [{
                scan_start_date: '2026-12-04',
                scan_end_date: '2026-12-10',
                refresh_mode
            }]
        }));

        await assert.rejects(
            db.getScanPlan(identity),
            code('INVALID_REFRESH_MODE')
        );
    }
});

test('50 Missing or duplicate scan plans rejected', async () => {
    const row = {
        scan_start_date: '2026-12-04',
        scan_end_date: '2026-12-10',
        refresh_mode: 'incremental'
    };

    for (const rows of [[], [row, row]]) {
        const { db } = await setup(() => ({ rows }));

        await assert.rejects(
            db.getScanPlan(identity),
            code('INVALID_SCAN_WINDOW')
        );
    }
});

test('51 Invalid scan plan dates rejected', async () => {
    for (const [start, end] of [
        ['2026-02-30', '2026-03-05'],
        ['2026-12-11', '2026-12-10'],
        ['2025-01-01', '2026-12-10'],
        [null, '2026-12-10'],
        ['2026-12-04', null],
        ['2024-01-01', '2025-01-01']
    ]) {
        const { db } = await setup(() => ({
            rows: [{
                scan_start_date: start,
                scan_end_date: end,
                refresh_mode: 'recovery'
            }]
        }));

        await assert.rejects(
            db.getScanPlan(identity),
            code('INVALID_SCAN_WINDOW')
        );
    }
});

test('52 Invalid scan plan identity never reaches SQL', async () => {
    const { db, calls } = await setup();

    for (const invalid of [
        { ...identity, runId: 'invalid' },
        { ...identity, leaseToken: 'invalid' }
    ]) {
        await assert.rejects(
            db.getScanPlan(invalid),
            code('INVALID_DATABASE_IDENTITY')
        );
    }

    assert.equal(calls.length, 0);
});

test('53 Scan plan database errors remain sanitized', async () => {
    const { db } = await setup(() => {
        throw new Error('synthetic-secret-credential');
    });

    await assert.rejects(
        db.getScanPlan(identity),
        error => {
            assert.equal(
                error.code,
                'DATABASE_QUERY_FAILED'
            );

            assert.ok(!String(error).includes(
                'synthetic-secret-credential'
            ));

            return true;
        }
    );
});

test('54 Legacy scan window contract remains unchanged', async () => {
    const { db, calls } = await setup(() => ({
        rows: [{
            scan_start_date: '2026-12-04',
            scan_end_date: '2026-12-10',
            refresh_mode: 'incremental'
        }]
    }));

    assert.deepEqual(await db.getScanWindow(identity), {
        startDate: '2026-12-04',
        endDate: '2026-12-10'
    });

    assert.deepEqual(await db.getScanPlan(identity), {
        startDate: '2026-12-04',
        endDate: '2026-12-10',
        refreshMode: 'incremental'
    });

    assert.match(
        calls[0].sql,
        /moven_refresh_api\.scan_window\(/
    );

    assert.match(
        calls[1].sql,
        /moven_refresh_api\.scan_plan\(/
    );

    assert.equal(calls.length, 2);
});
