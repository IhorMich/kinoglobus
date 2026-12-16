'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    runEditorialRefresh
} = require('../supabase/functions/_shared/editorial-refresh-worker.mjs');

const {
    TmdbError
} = require('../supabase/functions/_shared/editorial-tmdb-client.mjs');

const identity = {
    runId: '11111111-1111-4111-8111-111111111111',
    leaseToken: '22222222-2222-4222-8222-222222222222'
};

function setup(options = {}) {
    const state = {
        requests: 0,
        observations: [],
        unavailable: [],
        finishes: []
    };

    const db = {
        claim: async () => ({
            ...identity,
            scheduledFor: '2026-12-11T00:00:00Z',
            attempt: 1
        }),
        heartbeat: async () => true,
        getScanWindow: async () => ({
            startDate: '2026-12-04',
            endDate: '2026-12-10'
        }),
        listExistingWorks: async () => [
            { media_type: 'movie', tmdb_id: 100 },
            { media_type: 'tv', tmdb_id: 200 }
        ],
        recordObservation: async data => {
            state.observations.push(data);
            return true;
        },
        recordUnavailable: async data => {
            state.unavailable.push(data);
            if (options.databaseError) {
                throw new TmdbError(
                    'DATABASE_QUERY_FAILED'
                );
            }
            return !options.rejectUnavailable;
        },
        finish: async data => {
            state.finishes.push(data);
            return true;
        }
    };

    if (options.noUnavailableMethod) {
        delete db.recordUnavailable;
    }

    async function emptyPage() {
        state.requests++;
        if (options.discoveryError) {
            throw new TmdbError('TMDB_HTTP_ERROR', {
                status: 404
            });
        }
        return {
            page: 1,
            total_pages: 0,
            total_results: 0,
            results: []
        };
    }

    const client = {
        getRequestCount: () => state.requests,
        getChanges: emptyPage,
        discoverReleases: emptyPage,
        async *paginate(loadPage) {
            const page = await loadPage(1);
            yield page.results;
        },
        async getDetails(media, id) {
            state.requests++;

            if (
                media === 'movie' ||
                options.allUnavailable
            ) {
                if (options.fakeError) {
                    throw Object.assign(
                        new Error('fake'),
                        { status: 404 }
                    );
                }

                throw new TmdbError(
                    'TMDB_HTTP_ERROR',
                    { status: options.status ?? 404 }
                );
            }

            return {
                media_type: media,
                tmdb_id: id,
                rating: 8.5,
                votes: 4000,
                release_date: '2020-01-01',
                payload: {
                    id,
                    vote_average: 8.5,
                    vote_count: 4000,
                    first_air_date: '2020-01-01'
                }
            };
        }
    };

    return {
        state,
        run: () => runEditorialRefresh({
            db,
            client,
            includeEligibleDiscovery: false,
            now: () => Date.parse(
                '2026-12-11T12:00:00Z'
            )
        })
    };
}


test("Mixed available and unavailable works", async () => {
    const { state, run } = setup();
    const result = await run();

    assert.equal(result.status, 'succeeded');
    assert.equal(result.candidateCount, 2);
    assert.equal(result.observationCount, 1);
    assert.equal(result.unavailableCount, 1);
    assert.equal(state.finishes.length, 1);
    assert.equal(state.finishes[0].success, true);

});

test("Exact unavailable identity and continued processing", async () => {
    const { state, run } = setup();
    await run();

    assert.deepEqual(state.unavailable, [{
        ...identity,
        media_type: 'movie',
        tmdb_id: 100
    }]);

    assert.equal(state.observations.length, 1);
    assert.equal(
        state.observations[0].observation.tmdb_id,
        200
    );

});

test("All candidates explicitly unavailable", async () => {
    const { state, run } = setup({
        allUnavailable: true
    });

    const result = await run();

    assert.equal(result.status, 'succeeded');
    assert.equal(result.observationCount, 0);
    assert.equal(result.unavailableCount, 2);
    assert.equal(state.unavailable.length, 2);

});

test("Rejected unavailable write stops processing", async () => {
    const { state, run } = setup({
        rejectUnavailable: true
    });

    const result = await run();

    assert.equal(result.status, 'lease_lost');
    assert.equal(result.unavailableCount, 0);
    assert.equal(state.finishes.length, 0);

});

test("Database error does not count as recorded", async () => {
    const { state, run } = setup({
        databaseError: true
    });

    const result = await run();

    assert.equal(result.status, 'failed');
    assert.equal(result.unavailableCount, 0);
    assert.equal(result.errorCode, 'DATABASE_QUERY_FAILED');
    assert.equal(state.finishes[0].success, false);

});

for (const status of [401, 403, 429, 500, 503]) {
    test(`HTTP ${status} is not unavailable`, async () => {
        const { state, run } = setup({ status });
        const result = await run();

        assert.equal(result.status, 'failed');
        assert.equal(state.unavailable.length, 0);
        assert.equal(result.unavailableCount, 0);
        assert.equal(state.finishes[0].success, false);
    });
}

test("Discovery HTTP 404 remains a failure", async () => {
    const { state, run } = setup({
        discoveryError: true
    });

    const result = await run();

    assert.equal(result.status, 'failed');
    assert.equal(state.unavailable.length, 0);

});

test("Untrusted error object is not accepted", async () => {
    const { state, run } = setup({
        fakeError: true
    });

    const result = await run();

    assert.equal(result.status, 'failed');
    assert.equal(state.unavailable.length, 0);

});

test("Missing persistence method fails closed", async () => {
    const { state, run } = setup({
        noUnavailableMethod: true
    });

    const result = await run();

    assert.equal(result.status, 'failed');
    assert.equal(
        result.errorCode,
        'INVALID_DATABASE_ADAPTER'
    );
    assert.equal(state.finishes[0].success, false);

});

test("Request accounting and lease confidentiality", async () => {
    const { state, run } = setup();
    const result = await run();

    assert.equal(
        result.requestCount,
        state.requests
    );
    assert.equal(
        state.finishes[0].requestCount,
        state.requests
    );
    assert.equal(
        Object.hasOwn(result, 'leaseToken'),
        false
    );

});

