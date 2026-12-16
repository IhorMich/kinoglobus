const test = require('node:test');
const assert = require('node:assert/strict');

async function setup(options = {}) {
    const { createTmdbClient } = await import(
        '../supabase/functions/_shared/editorial-tmdb-client.mjs'
    );

    const { collectCandidates } = await import(
        '../supabase/functions/_shared/editorial-tmdb-candidates.mjs'
    );

    const calls = [];
    const events = [];

    const client = createTmdbClient({
        token: 'synthetic-test-token',
        maxRequests: options.maxRequests ?? 100,
        fetchImpl: async input => {
            const url = new URL(input);
            const media = url.pathname.includes('/movie')
                ? 'movie'
                : 'tv';

            const eligible = url.searchParams.has(
                'vote_average.gte'
            );

            const source = eligible
                ? 'eligible'
                : url.pathname.endsWith('/changes')
                    ? 'changed'
                    : 'new_release';

            calls.push({
                media,
                source,
                params: url.searchParams
            });

            if (options.fail === `${media}:${source}`) {
                return new Response('{}', {
                    status: 503
                });
            }

            const defaults = {
                new_release: [11, 12],
                changed: [12, 13],
                eligible: [13, 14]
            };

            const ids = options.empty
                ? []
                : defaults[source];

            const results = ids.map(id => ({
                id,
                media_type: media,
                vote_average: 8.5,
                vote_count: 5000
            }));

            return new Response(JSON.stringify({
                page: Number(
                    url.searchParams.get('page') || 1
                ),
                total_pages: 1,
                total_results: results.length,
                results
            }), {
                status: 200,
                headers: {
                    'Content-Type': 'application/json'
                }
            });
        }
    });

    const existingWorks = [
        { media_type: 'movie', tmdb_id: 14 },
        { media_type: 'movie', tmdb_id: 15 },
        { media_type: 'tv', tmdb_id: 15 }
    ];

    const run = overrides => collectCandidates({
        client,
        startDate: '2026-12-01',
        endDate: '2026-12-07',
        existingWorks,
        includeEligibleDiscovery: true,
        onProgress: async event => {
            events.push(event);
        },
        ...overrides
    });

    return { client, calls, events, run };
}

function identities(result) {
    return result.candidates.map(
        item => `${item.media_type}:${item.tmdb_id}`
    ).sort();
}

test('01 All four sources merged', async () => {
    const { run } = await setup();
    const result = await run();

    assert.deepEqual(identities(result), [
        'movie:11', 'movie:12', 'movie:13',
        'movie:14', 'movie:15',
        'tv:11', 'tv:12', 'tv:13',
        'tv:14', 'tv:15'
    ]);
});

test('02 Duplicate identities eliminated', async () => {
    const { run } = await setup();
    const result = await run();
    const ids = identities(result);

    assert.equal(new Set(ids).size, ids.length);
    assert.equal(ids.length, 10);
});

test('03 Movie and TV scanned independently', async () => {
    const { calls, run } = await setup();
    await run();

    const eligible = calls.filter(
        item => item.source === 'eligible'
    );

    assert.deepEqual(
        [...new Set(eligible.map(item => item.media))].sort(),
        ['movie', 'tv']
    );
});

test('04 Movie approved lower threshold', async () => {
    const { calls, run } = await setup();
    await run();

    const call = calls.find(item =>
        item.media === 'movie' &&
        item.source === 'eligible'
    );

    assert.equal(call.params.get('vote_average.gte'), '7.5');
    assert.equal(call.params.get('vote_count.gte'), '2000');
});

test('05 TV approved lower threshold', async () => {
    const { calls, run } = await setup();
    await run();

    const call = calls.find(item =>
        item.media === 'tv' &&
        item.source === 'eligible'
    );

    assert.equal(call.params.get('vote_average.gte'), '7.5');
    assert.equal(call.params.get('vote_count.gte'), '1000');
});

test('06 Historical discovery has no date restriction', async () => {
    const { calls, run } = await setup();
    await run();

    for (const call of calls.filter(
        item => item.source === 'eligible'
    )) {
        for (const key of call.params.keys()) {
            assert.equal(key.includes('release_date'), false);
            assert.equal(key.includes('first_air_date'), false);
        }
    }
});

test('07 Global candidate limit enforced', async () => {
    const { run } = await setup();

    await assert.rejects(
        run({ maxCandidates: 9 })
    );
});

test('08 Exact global candidate limit accepted', async () => {
    const { run } = await setup();

    const result = await run({
        maxCandidates: 10
    });

    assert.equal(result.candidates.length, 10);
});

test('09 Movie eligible failure rejects collection', async () => {
    const { run } = await setup({
        fail: 'movie:eligible'
    });

    await assert.rejects(run());
});

test('10 TV eligible failure rejects collection', async () => {
    const { run } = await setup({
        fail: 'tv:eligible'
    });

    await assert.rejects(run());
});

test('11 Disabled discovery preserves legacy mode', async () => {
    const { calls, run } = await setup();

    const result = await run({
        includeEligibleDiscovery: false
    });

    assert.equal(calls.some(
        item => item.source === 'eligible'
    ), false);

    assert.equal(
        identities(result).includes('tv:14'),
        false
    );
});

test('12 Empty remote results preserve catalog', async () => {
    const { run } = await setup({
        empty: true
    });

    assert.deepEqual(identities(await run()), [
        'movie:14', 'movie:15', 'tv:15'
    ]);
});

test('13 Eligible progress reported for both media', async () => {
    const { events, run } = await setup();
    await run();

    const complete = events.filter(
        event => event.phase === 'eligible_complete'
    );

    assert.deepEqual(
        complete.map(event => event.media_type).sort(),
        ['movie', 'tv']
    );
});

test('14 Progress failure rejects collection', async () => {
    const { run } = await setup();

    await assert.rejects(run({
        onProgress: async event => {
            if (event.source === 'eligible') {
                throw new Error('TEST_PROGRESS_STOP');
            }
        }
    }), /TEST_PROGRESS_STOP/);
});

test('15 Invalid feature flag rejected', async () => {
    const { calls, run } = await setup();

    await assert.rejects(run({
        includeEligibleDiscovery: 'true'
    }));

    assert.equal(calls.length, 0);
});

test('16 HTTP budget remains enforced', async () => {
    const { run } = await setup({
        maxRequests: 4
    });

    await assert.rejects(run());
});

test('17 Eligible discovery statistics returned', async () => {
    const { run } = await setup();
    const result = await run();

    assert.ok(result.statistics.eligibleDiscovery.movie);
    assert.ok(result.statistics.eligibleDiscovery.tv);

    assert.ok(Number.isSafeInteger(
        result.statistics.pagesProcessed
    ));
});

test('18 Request accounting remains consistent', async () => {
    const { client, calls, run } = await setup();
    const result = await run();

    assert.equal(
        client.getRequestCount(),
        calls.length
    );

    assert.equal(
        result.statistics.requestCount,
        calls.length
    );
});
