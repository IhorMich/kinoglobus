const test = require('node:test');
const assert = require('node:assert/strict');

const loaded = Promise.all([
    import('../supabase/functions/_shared/editorial-refresh-worker.mjs'),
    import('../supabase/functions/_shared/editorial-tmdb-client.mjs')
]);

async function setup(options = {}) {
    const [
        { runEditorialRefresh },
        { TmdbError }
    ] = await loaded;

    const calls = [];
    const finishes = [];
    const observations = [];

    let clock = Date.parse(
        '2026-12-11T12:00:00Z'
    );

    let requests = 0;
    let heartbeats = 0;

    const plan = {
        startDate: '2026-11-01',
        endDate: '2026-12-10',
        refreshMode: 'recovery',
        referenceDay: '2026-12-11',
        ...options.plan
    };

    function midnight() {
        clock = Date.parse(
            '2026-12-12T00:00:00Z'
        );
    }

    const db = {
        async claim() {
            if (options.idle) return null;

            return {
                runId:
                    '11111111-1111-4111-8111-111111111111',
                leaseToken:
                    '22222222-2222-4222-8222-222222222222',
                scheduledFor:
                    '2026-12-11T10:00:00Z',
                attempt: 1
            };
        },

        async heartbeat() {
            heartbeats++;

            if (
                options.midnightAt === 'finalHeartbeat' &&
                heartbeats === 2
            ) {
                midnight();
            }

            return !(
                options.loseLease &&
                heartbeats === 1
            );
        },

        async getScanWindow() {
            throw new Error(
                'Legacy API must not be used'
            );
        },

        async getScanPlanWithReference() {
            if (options.planFailure) {
                throw new TmdbError(
                    'DATABASE_QUERY_FAILED'
                );
            }

            return plan;
        },

        async listExistingWorks() {
            return [
                { media_type: 'movie', tmdb_id: 3 },
                { media_type: 'tv', tmdb_id: 3 }
            ];
        },

        async recordObservation(input) {
            if (options.rejectObservation) {
                return false;
            }

            observations.push(input.observation);

            if (
                options.midnightAt === 'record'
            ) {
                midnight();
            }

            return true;
        },

        async finish(input) {
            finishes.push(input);

            if (options.ambiguousFinish) {
                throw new Error(
                    'Synthetic connection loss'
                );
            }

            return !options.rejectFinish;
        }
    };

    async function request(
        source, media, start, end, page
    ) {
        requests++;

        calls.push({
            source, media, start, end, page
        });

        if (options.failSource === source) {
            throw new TmdbError(
                'TMDB_NETWORK_ERROR'
            );
        }

        if (
            options.midnightAt === 'discovery'
        ) {
            midnight();
        }

        return {
            page,
            total_pages: 1,
            results: [{
                id: source === 'changed' ? 2 : 1
            }]
        };
    }

    const client = {
        getRequestCount: () => requests,

        getChanges: (...args) =>
            request('changed', ...args),

        discoverReleases: (...args) =>
            request('new_release', ...args),

        async *paginate(loadPage) {
            const response = await loadPage(1);
            yield response.results;
        },

        async getDetails(media, id) {
            requests++;

            calls.push({
                source: 'details', media, id
            });

            if (options.failDetails === id) {
                throw new TmdbError(
                    'TMDB_NETWORK_ERROR'
                );
            }

            if (
                options.midnightAt === 'details'
            ) {
                midnight();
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
                    vote_count: 4000
                }
            };
        }
    };

    return {
        calls,
        finishes,
        observations,

        run: () => runEditorialRefresh({
            db,
            client,
            includeEligibleDiscovery: false,
            now: () => clock,
            maxCandidates:
                options.maxCandidates ?? 10000
        })
    };
}

function assertFailure(context, result, code) {
    assert.equal(result.status, 'failed');
    assert.equal(result.errorCode, code);

    assert.equal(context.finishes.length, 1);
    assert.equal(
        context.finishes[0].success,
        false
    );

    assert.equal(
        context.finishes[0].errorCode,
        code
    );
}

test('01 Complete recovery succeeds', async () => {
    const ctx = await setup();
    const result = await ctx.run();

    assert.equal(result.status, 'succeeded');
    assert.equal(result.candidateCount, 6);
    assert.equal(result.observationCount, 6);
    assert.equal(ctx.observations.length, 6);
    assert.equal(ctx.finishes.length, 1);
    assert.equal(ctx.finishes[0].success, true);

    assert.equal(
        result.recoveryPlan.unavailableHistory.days,
        27
    );
});

test('02 Only available change history queried', async () => {
    const ctx = await setup();
    await ctx.run();

    const changes = ctx.calls.filter(
        item => item.source === 'changed'
    );

    assert.ok(changes.length > 0);

    assert.ok(changes.every(
        item => item.start >= '2026-11-28' &&
                item.end <= '2026-12-10'
    ));
});

test('03 Full historical release discovery', async () => {
    const ctx = await setup();
    await ctx.run();

    for (const media of ['movie', 'tv']) {
        const releases = ctx.calls.filter(
            item =>
                item.source === 'new_release' &&
                item.media === media
        );

        assert.equal(
            releases[0].start, '2026-11-01'
        );

        assert.equal(
            releases.at(-1).end, '2026-12-10'
        );
    }
});

test('04 Entire unavailable history handled', async () => {
    const ctx = await setup({
        plan: {
            startDate: '2026-10-01',
            endDate: '2026-10-31'
        }
    });

    const result = await ctx.run();

    assert.equal(result.status, 'succeeded');

    assert.equal(
        result.recoveryPlan.availableChanges,
        null
    );

    assert.equal(
        ctx.calls.filter(
            item => item.source === 'changed'
        ).length,
        0
    );
});

test('05 Server incremental mode succeeds', async () => {
    const ctx = await setup({
        plan: {
            startDate: '2026-12-04',
            refreshMode: 'incremental'
        }
    });

    const result = await ctx.run();

    assert.equal(result.status, 'succeeded');

    assert.equal(
        result.recoveryPlan.unavailableHistory,
        null
    );
});

test('06 Stale server reference rejected', async () => {
    const ctx = await setup({
        plan: {
            referenceDay: '2026-12-10',
            endDate: '2026-12-09'
        }
    });

    const result = await ctx.run();

    assertFailure(
        ctx, result,
        'REFRESH_REFERENCE_DAY_EXPIRED'
    );

    assert.equal(ctx.calls.length, 0);
});

test('07 Midnight during discovery stops run', async () => {
    const ctx = await setup({
        midnightAt: 'discovery'
    });

    assertFailure(
        ctx, await ctx.run(),
        'REFRESH_REFERENCE_DAY_EXPIRED'
    );

    assert.equal(ctx.observations.length, 0);
});

test('08 Midnight during details stops run', async () => {
    const ctx = await setup({
        midnightAt: 'details'
    });

    assertFailure(
        ctx, await ctx.run(),
        'REFRESH_REFERENCE_DAY_EXPIRED'
    );

    assert.equal(ctx.observations.length, 0);
});

test('09 Midnight during observation write stops run', async () => {
    const ctx = await setup({
        midnightAt: 'record'
    });

    assertFailure(
        ctx, await ctx.run(),
        'REFRESH_REFERENCE_DAY_EXPIRED'
    );

    assert.equal(ctx.observations.length, 1);
});

test('10 Midnight at final heartbeat prevents success', async () => {
    const ctx = await setup({
        midnightAt: 'finalHeartbeat'
    });

    assertFailure(
        ctx, await ctx.run(),
        'REFRESH_REFERENCE_DAY_EXPIRED'
    );

    assert.equal(ctx.observations.length, 6);
});

test('11 Release discovery failure recorded', async () => {
    const ctx = await setup({
        failSource: 'new_release'
    });

    assertFailure(
        ctx, await ctx.run(),
        'TMDB_NETWORK_ERROR'
    );
});

test('12 Change Lists failure recorded', async () => {
    const ctx = await setup({
        failSource: 'changed'
    });

    assertFailure(
        ctx, await ctx.run(),
        'TMDB_NETWORK_ERROR'
    );
});

test('13 Partial observations cannot succeed', async () => {
    const ctx = await setup({
        failDetails: 2
    });

    assertFailure(
        ctx, await ctx.run(),
        'TMDB_NETWORK_ERROR'
    );

    assert.ok(ctx.observations.length > 0);
    assert.ok(ctx.observations.length < 6);
});

test('14 Lost lease prevents network', async () => {
    const ctx = await setup({
        loseLease: true
    });

    const result = await ctx.run();

    assert.equal(result.status, 'lease_lost');
    assert.equal(ctx.calls.length, 0);
    assert.equal(ctx.finishes.length, 0);
});

test('15 Rejected observation prevents completion', async () => {
    const ctx = await setup({
        rejectObservation: true
    });

    const result = await ctx.run();

    assert.equal(result.status, 'lease_lost');
    assert.equal(ctx.finishes.length, 0);
});

test('16 Server plan failure prevents network', async () => {
    const ctx = await setup({
        planFailure: true
    });

    assertFailure(
        ctx, await ctx.run(),
        'DATABASE_QUERY_FAILED'
    );

    assert.equal(ctx.calls.length, 0);
});

test('17 Invalid mode rejected before network', async () => {
    const ctx = await setup({
        plan: { refreshMode: 'unknown' }
    });

    assertFailure(
        ctx, await ctx.run(),
        'INVALID_REFRESH_MODE'
    );

    assert.equal(ctx.calls.length, 0);
});

test('18 Ambiguous completion not repeated', async () => {
    const ctx = await setup({
        ambiguousFinish: true
    });

    const result = await ctx.run();

    assert.equal(
        result.status, 'completion_unknown'
    );

    assert.equal(ctx.finishes.length, 1);
});

test('19 Rejected completion never reported successful', async () => {
    const ctx = await setup({
        rejectFinish: true
    });

    const result = await ctx.run();

    assert.equal(result.status, 'lease_lost');
    assert.equal(ctx.finishes.length, 1);
});

test('20 Disabled scheduler remains idle', async () => {
    const ctx = await setup({ idle: true });
    const result = await ctx.run();

    assert.equal(result.status, 'idle');
    assert.equal(ctx.calls.length, 0);
    assert.equal(ctx.finishes.length, 0);
});

test('21 Lease token excluded from result', async () => {
    const ctx = await setup();
    const result = await ctx.run();

    assert.equal(result.status, 'succeeded');

    assert.ok(!JSON.stringify(result).includes(
        '22222222-2222-4222-8222-222222222222'
    ));
});

test('22 Candidate budget prevents partial success', async () => {
    const ctx = await setup({
        maxCandidates: 2
    });

    assertFailure(
        ctx, await ctx.run(),
        'TMDB_CANDIDATE_LIMIT'
    );

    assert.equal(ctx.observations.length, 0);
});
