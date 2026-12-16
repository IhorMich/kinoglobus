'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

async function setup() {
    const { runEditorialRefresh } = await import(
        '../supabase/functions/_shared/editorial-refresh-worker.mjs'
    );

    const state = {
        claims: 0,
        requests: 0,
        eligible: [],
        observations: [],
        finishes: []
    };

    const db = {
        async claim() {
            state.claims++;
            return {
                runId:
                    '11111111-1111-4111-8111-111111111111',
                leaseToken:
                    '22222222-2222-4222-8222-222222222222',
                attempt: 1,
                scheduledFor: '2026-12-11T00:00:00Z'
            };
        },

        async heartbeat() { return true; },

        async getScanWindow() {
            return {
                startDate: '2026-12-04',
                endDate: '2026-12-10'
            };
        },

        async listExistingWorks() { return []; },

        async recordObservation(data) {
            state.observations.push(data.observation);
            return true;
        },

        async finish(data) {
            state.finishes.push(data);
            return true;
        }
    };

    const empty = async () => {
        state.requests++;

        return {
            page: 1,
            total_pages: 0,
            total_results: 0,
            results: []
        };
    };

    const client = {
        getRequestCount: () => state.requests,
        getChanges: empty,
        discoverReleases: empty,

        async discoverEligible(media, options, page = 1) {
            state.requests++;
            state.eligible.push(media);

            return {
                page,
                total_pages: 1,
                total_results: 1,
                results: [{
                    id: media === 'movie' ? 100 : 200,
                    vote_average: 8.5,
                    vote_count: 5000
                }]
            };
        },

        async *paginate(loadPage) {
            const response = await loadPage(1);
            yield response.results;
        },

        async getDetails(media, id) {
            state.requests++;

            return {
                media_type: media,
                tmdb_id: id,
                rating: 8.5,
                votes: 5000,
                release_date: '2000-01-01',
                payload: {
                    id,
                    vote_average: 8.5,
                    vote_count: 5000
                }
            };
        }
    };

    const run = (overrides = {}) =>
        runEditorialRefresh({
            db,
            client,
            now: () => Date.parse(
                '2026-12-11T12:00:00Z'
            ),
            ...overrides
        });

    return { db, client, state, run };
}

test('01 Eligible discovery enabled by default', async () => {
    const { run, state } = await setup();

    const result = await run();

    assert.equal(result.status, 'succeeded');
    assert.equal(state.eligible.length, 2);
});

test('02 Movie and TV scanned independently', async () => {
    const { run, state } = await setup();

    await run();

    assert.deepEqual(
        state.eligible.sort(),
        ['movie', 'tv']
    );
});

test('03 Historical candidates observed', async () => {
    const { run, state } = await setup();

    const result = await run();

    assert.equal(result.candidateCount, 2);
    assert.equal(result.observationCount, 2);

    assert.deepEqual(
        state.observations.map(
            o => `${o.media_type}:${o.tmdb_id}`
        ).sort(),
        ['movie:100', 'tv:200']
    );
});

test('04 Successful completion and accounting', async () => {
    const { run, state } = await setup();

    const result = await run();

    assert.equal(result.status, 'succeeded');
    assert.equal(state.finishes.length, 1);
    assert.equal(state.finishes[0].success, true);

    assert.equal(
        state.finishes[0].requestCount,
        state.requests
    );

    assert.equal(
        result.requestCount,
        state.requests
    );
});

test('05 Missing eligible method fails before claim', async () => {
    const { run, client, state } = await setup();

    delete client.discoverEligible;

    await assert.rejects(
        run(),
        error => error.code === 'INVALID_TMDB_CLIENT'
    );

    assert.equal(state.claims, 0);
    assert.equal(state.requests, 0);
});

test('06 Explicit legacy mode preserved', async () => {
    const { run, client, state } = await setup();

    delete client.discoverEligible;

    const result = await run({
        includeEligibleDiscovery: false
    });

    assert.equal(result.status, 'succeeded');
    assert.equal(state.eligible.length, 0);
});

test('07 Invalid discovery flag rejected', async () => {
    const { run, state } = await setup();

    await assert.rejects(
        run({includeEligibleDiscovery: 'true'}),
        error => error.code === 'INVALID_WORKER_CONFIG'
    );

    assert.equal(state.claims, 0);
    assert.equal(state.requests, 0);
});

test('08 Incomplete discovery prevents success', async () => {
    const { run, client, state } = await setup();

    const original = client.discoverEligible;

    client.discoverEligible = async (...args) => {
        if (args[0] === 'tv') {
            throw new Error('Synthetic TV failure');
        }

        return original(...args);
    };

    const result = await run();

    assert.equal(result.status, 'failed');
    assert.equal(state.observations.length, 0);
    assert.equal(state.finishes.length, 1);
    assert.equal(state.finishes[0].success, false);
});
