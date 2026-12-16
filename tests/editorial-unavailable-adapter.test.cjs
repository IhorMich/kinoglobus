'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    createEditorialPostgresAdapter
} = require('../supabase/functions/_shared/editorial-postgres-adapter.mjs');

const identity = {
    runId: '11111111-1111-4111-8111-111111111111',
    leaseToken: '22222222-2222-4222-8222-222222222222'
};

const input = {
    ...identity,
    media_type: 'movie',
    tmdb_id: 123
};


function setup(handler) {
    const calls = [];

    const db = createEditorialPostgresAdapter({
        query: async (sql, params) => {
            calls.push({ sql, params });

            return handler
                ? handler()
                : { rows: [{ accepted: true }] };
        }
    });

    return { db, calls };
}

test("01 Movie parameters and protected SQL", async () => {
    const { db, calls } = setup();

    assert.equal(
        await db.recordUnavailable(input), true
    );

    assert.deepEqual(calls[0].params, [
        identity.runId,
        identity.leaseToken,
        'movie',
        123
    ]);

    assert.match(
        calls[0].sql,
        /moven_refresh_api\.record_unavailable/
    );

    assert.match(calls[0].sql, /\$4::bigint/);

});

test("02 Independent TV identity", async () => {
    const { db, calls } = setup();

    await db.recordUnavailable({
        ...input,
        media_type: 'tv'
    });

    assert.equal(calls[0].params[2], 'tv');

});

test("03 Lease rejection preserved", async () => {
    const { db } = setup(
        () => ({ rows: [{ accepted: false }] })
    );

    assert.equal(
        await db.recordUnavailable(input), false
    );

});

test("04 Invalid media rejected before SQL", async () => {
    const { db, calls } = setup();

    for (const media of [
        null, undefined, 'person', '', 'MOVIE'
    ]) {
        await assert.rejects(
            db.recordUnavailable({
                ...input,
                media_type: media
            }),
            error => error.code ===
                'INVALID_UNAVAILABLE_OBSERVATION'
        );
    }

    assert.equal(calls.length, 0);

});

test("05 Invalid IDs rejected before SQL", async () => {
    const { db, calls } = setup();

    for (const id of [
        null, undefined, 0, -1, 1.5,
        '123', NaN, Infinity,
        Number.MAX_SAFE_INTEGER + 1
    ]) {
        await assert.rejects(
            db.recordUnavailable({
                ...input,
                tmdb_id: id
            }),
            error => error.code ===
                'INVALID_UNAVAILABLE_OBSERVATION'
        );
    }

    assert.equal(calls.length, 0);

});

test("06 Invalid lease token rejected", async () => {
    const { db, calls } = setup();

    await assert.rejects(
        db.recordUnavailable({
            ...input,
            leaseToken: 'invalid'
        })
    );

    assert.equal(calls.length, 0);

});

test("07 Invalid run identity rejected", async () => {
    const { db, calls } = setup();

    await assert.rejects(
        db.recordUnavailable({
            ...input,
            runId: 'invalid'
        })
    );

    assert.equal(calls.length, 0);

});

test("08 Non-boolean database response rejected", async () => {
    const { db } = setup(() => ({
        rows: [{ accepted: 'true' }]
    }));

    await assert.rejects(
        db.recordUnavailable(input),
        error => error.code ===
            'INVALID_DATABASE_BOOLEAN'
    );

});

test("09 Missing database response rejected", async () => {
    const { db } = setup(() => ({
        rows: []
    }));

    await assert.rejects(
        db.recordUnavailable(input),
        error => error.code ===
            'INVALID_DATABASE_BOOLEAN'
    );

});

test("10 Multiple database rows rejected", async () => {
    const { db } = setup(() => ({
        rows: [
            { accepted: true },
            { accepted: true }
        ]
    }));

    await assert.rejects(
        db.recordUnavailable(input),
        error => error.code ===
            'INVALID_DATABASE_BOOLEAN'
    );

});

test("11 Database error sanitized", async () => {
    const { db } = setup(() => {
        throw new Error('PRIVATE_DATABASE_DETAILS');
    });

    await assert.rejects(
        db.recordUnavailable(input),
        error =>
            error.code === 'DATABASE_QUERY_FAILED' &&
            !error.message.includes(
                'PRIVATE_DATABASE_DETAILS'
            )
    );

});

test("12 Existing adapter methods preserved", async () => {
    const { db } = setup();

    assert.equal(Object.isFrozen(db), true);

    for (const method of [
        'claim',
        'heartbeat',
        'getScanWindow',
        'getScanPlan',
        'getScanPlanWithReference',
        'listExistingWorks',
        'recordObservation',
        'recordUnavailable',
        'finish'
    ]) {
        assert.equal(typeof db[method], 'function');
    }

});
