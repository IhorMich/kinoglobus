const test = require('node:test');
const assert = require('node:assert/strict');

const modules = Promise.all([
    import('../supabase/functions/_shared/editorial-tmdb-client.mjs'),
    import('../supabase/functions/_shared/editorial-tmdb-candidates.mjs')
]);

function code(expected) {
    return error => error.code === expected;
}

function page(number, ids = [], total = 1) {
    return {
        page: number,
        total_pages: total,
        ...(total === 1 && ids.length === 0
            ? { total_results: 0 }
            : {}),
        results: ids.map(id => ({ id }))
    };
}

async function setup(handler = null, options = {}) {
    const [
        { createTmdbClient },
        { collectCandidates }
    ] = await modules;

    const calls = [];

    const client = createTmdbClient({
        token: 'synthetic-test-token',
        ...options,
        fetchImpl: async (url, init) => {
            const parsed = new URL(url);

            const request = {
                path: parsed.pathname,
                page: Number(
                    parsed.searchParams.get('page')
                ),
                params: parsed.searchParams
            };

            calls.push(request);

            const result = handler
                ? await handler(request)
                : page(request.page);

            return new Response(
                JSON.stringify(result),
                {
                    status: 200,
                    headers: {
                        'content-type': 'application/json'
                    }
                }
            );
        }
    });

    const run = overrides => collectCandidates({
        client,
        startDate: '2026-12-05',
        endDate: '2026-12-11',
        ...overrides
    });

    return { client, calls, run };
}

test('01 Inclusive seven-day window', async () => {
    const [, { createDateWindows }] = await modules;

    assert.deepEqual(
        createDateWindows(
            '2026-12-05', '2026-12-11'
        ),
        [{
            startDate: '2026-12-05',
            endDate: '2026-12-11'
        }]
    );
});

test('02 Multiple windows without gaps', async () => {
    const [, { createDateWindows }] = await modules;

    assert.deepEqual(
        createDateWindows(
            '2026-12-01', '2026-12-15', 7
        ),
        [
            {
                startDate: '2026-12-01',
                endDate: '2026-12-07'
            },
            {
                startDate: '2026-12-08',
                endDate: '2026-12-14'
            },
            {
                startDate: '2026-12-15',
                endDate: '2026-12-15'
            }
        ]
    );
});

test('03 Leap day preserved', async () => {
    const [, { createDateWindows }] = await modules;

    assert.deepEqual(
        createDateWindows(
            '2028-02-28', '2028-03-01', 2
        ),
        [
            {
                startDate: '2028-02-28',
                endDate: '2028-02-29'
            },
            {
                startDate: '2028-03-01',
                endDate: '2028-03-01'
            }
        ]
    );
});

test('04 Invalid calendar date rejected', async () => {
    const [, { createDateWindows }] = await modules;

    assert.throws(
        () => createDateWindows(
            '2026-02-30', '2026-03-01'
        ),
        code('INVALID_DATE')
    );
});

test('05 Reversed interval rejected', async () => {
    const [, { createDateWindows }] = await modules;

    assert.throws(
        () => createDateWindows(
            '2026-12-11', '2026-12-05'
        ),
        code('INVALID_DATE_WINDOW')
    );
});

test('06 Invalid window size rejected', async () => {
    const [, { createDateWindows }] = await modules;

    for (const size of [0, 15, 1.5]) {
        assert.throws(
            () => createDateWindows(
                '2026-12-05',
                '2026-12-11',
                size
            ),
            code('INVALID_DATE_WINDOW')
        );
    }
});

test('07 All four discovery endpoints scanned', async () => {
    const { run, calls } = await setup();

    const result = await run();

    assert.deepEqual(
        calls.map(call => call.path),
        [
            '/3/discover/movie',
            '/3/discover/tv',
            '/3/movie/changes',
            '/3/tv/changes'
        ]
    );

    assert.equal(result.candidates.length, 0);
    assert.equal(result.statistics.windowsCompleted, 4);
    assert.equal(result.statistics.requestCount, 4);
});

test('08 Existing catalog preserved', async () => {
    const { run } = await setup();

    const result = await run({
        existingWorks: [
            { media_type: 'movie', tmdb_id: 123 },
            { media_type: 'tv', tmdb_id: 456 }
        ]
    });

    assert.equal(result.candidates.length, 2);

    assert.ok(result.candidates.every(
        item => item.sources.join() === 'existing'
    ));
});

test('09 Movie and TV identities independent', async () => {
    const { run } = await setup(
        request => page(request.page, [123])
    );

    const result = await run();

    assert.equal(result.candidates.length, 2);

    assert.deepEqual(
        result.candidates.map(item => item.media_type),
        ['movie', 'tv']
    );
});

test('10 Three sources merged without duplicates', async () => {
    const { run } = await setup(
        request => page(request.page, [123, 123])
    );

    const result = await run({
        existingWorks: [
            { media_type: 'movie', tmdb_id: 123 }
        ]
    });

    const movie = result.candidates.find(
        item => item.media_type === 'movie'
    );

    assert.deepEqual(movie.sources, [
        'new_release', 'changed', 'existing'
    ]);

    assert.equal(result.candidates.length, 2);
    assert.equal(result.statistics.existing, 1);
    assert.equal(result.statistics.changed, 2);
    assert.equal(result.statistics.new_release, 2);
    assert.equal(result.statistics.duplicateIdentities, 7);
});

test('11 Deterministic source priority', async () => {
    const { run } = await setup(request => {
        if (request.path === '/3/discover/movie') {
            return page(request.page, [8, 2]);
        }

        if (request.path === '/3/movie/changes') {
            return page(request.page, [3]);
        }

        return page(request.page);
    });

    const result = await run({
        existingWorks: [
            { media_type: 'movie', tmdb_id: 1 }
        ]
    });

    assert.deepEqual(
        result.candidates.map(item => item.tmdb_id),
        [2, 8, 3, 1]
    );
});

test('12 All pagination results collected', async () => {
    const { run } = await setup(request => {
        if (request.path === '/3/discover/movie') {
            return page(
                request.page,
                [request.page],
                3
            );
        }

        return page(request.page);
    });

    const result = await run();

    assert.equal(result.candidates.length, 3);
    assert.equal(result.statistics.pagesProcessed, 6);
    assert.equal(result.statistics.requestCount, 6);
});

test('13 Oversized date window split safely', async () => {
    const { run, calls } = await setup(request => {
        if (request.path !== '/3/discover/movie') {
            return page(request.page);
        }

        const from = request.params.get(
            'primary_release_date.gte'
        );

        const to = request.params.get(
            'primary_release_date.lte'
        );

        if (
            from === '2026-12-05' &&
            to === '2026-12-11'
        ) {
            return page(request.page, [999], 3);
        }

        return page(
            request.page,
            [from === '2026-12-05' ? 101 : 102]
        );
    }, { maxPages: 2 });

    const result = await run();

    assert.equal(result.statistics.windowsSplit, 1);

    assert.deepEqual(
        result.candidates.map(item => item.tmdb_id),
        [101, 102]
    );

    const ranges = calls
        .filter(call =>
            call.path === '/3/discover/movie'
        )
        .map(call => [
            call.params.get('primary_release_date.gte'),
            call.params.get('primary_release_date.lte')
        ]);

    assert.deepEqual(ranges, [
        ['2026-12-05', '2026-12-11'],
        ['2026-12-05', '2026-12-08'],
        ['2026-12-09', '2026-12-11']
    ]);
});

test('14 Single-day overflow fails explicitly', async () => {
    const { run } = await setup(
        request => page(request.page, [123], 3),
        { maxPages: 2 }
    );

    await assert.rejects(
        run({
            startDate: '2026-12-11',
            endDate: '2026-12-11'
        }),
        code('TMDB_SINGLE_DAY_PAGE_LIMIT')
    );
});

test('15 Candidate budget enforced', async () => {
    const { run } = await setup(
        request => page(request.page, [1, 2, 3])
    );

    await assert.rejects(
        run({ maxCandidates: 2 }),
        code('TMDB_CANDIDATE_LIMIT')
    );
});

test('16 Existing catalog budget enforced before network', async () => {
    const { run, calls } = await setup();

    await assert.rejects(
        run({
            maxCandidates: 1,
            existingWorks: [
                { media_type: 'movie', tmdb_id: 1 },
                { media_type: 'movie', tmdb_id: 2 }
            ]
        }),
        code('TMDB_CANDIDATE_LIMIT')
    );

    assert.equal(calls.length, 0);
});

test('17 Invalid candidate identity rejected', async () => {
    const { run } = await setup(
        request => page(request.page, [0])
    );

    await assert.rejects(
        run(),
        code('INVALID_TMDB_ID')
    );
});

test('18 Mismatched media rejected', async () => {
    const { run } = await setup(request => ({
        page: request.page,
        total_pages: 1,
        results: [{ id: 123, media_type: 'tv' }]
    }));

    await assert.rejects(
        run(),
        code('TMDB_MEDIA_MISMATCH')
    );
});

test('19 Invalid existing media rejected', async () => {
    const { run, calls } = await setup();

    await assert.rejects(
        run({
            existingWorks: [
                { media_type: 'person', tmdb_id: 123 }
            ]
        }),
        code('INVALID_MEDIA_TYPE')
    );

    assert.equal(calls.length, 0);
});

test('20 Scan duration limit enforced', async () => {
    const { run, calls } = await setup();

    await assert.rejects(
        run({ maxScanDays: 6 }),
        code('INVALID_COLLECTION_CONFIG')
    );

    assert.equal(calls.length, 0);
});

test('21 HTTP request budget propagated', async () => {
    const { run, calls } = await setup(
        null, { maxRequests: 2 }
    );

    await assert.rejects(
        run(),
        code('TMDB_REQUEST_BUDGET_EXHAUSTED')
    );

    assert.equal(calls.length, 2);
});

test('22 Progress callback receives scan events', async () => {
    const { run } = await setup();

    const events = [];

    await run({
        onProgress: async event => {
            events.push(event);
        }
    });

    assert.equal(
        events.filter(e => e.phase === 'page').length,
        4
    );

    assert.equal(
        events.filter(e => e.phase === 'window').length,
        4
    );

    assert.equal(events.at(-1).requestCount, 4);
});

test('23 Progress callback failure stops collection', async () => {
    const { run, calls } = await setup();

    await assert.rejects(
        run({
            onProgress: async () => {
                throw new Error('LEASE_LOST');
            }
        }),
        /LEASE_LOST/
    );

    assert.equal(calls.length, 1);
});

test('24 Network failure stops incomplete scan', async () => {
    const { run, calls } = await setup(request => {
        if (request.path === '/3/discover/tv') {
            throw new Error('network unavailable');
        }

        return page(request.page, [123]);
    });

    await assert.rejects(
        run(),
        code('TMDB_NETWORK_ERROR')
    );

    assert.equal(calls.length, 2);
});

test('25 Invalid client rejected', async () => {
    const [, { collectCandidates }] = await modules;

    await assert.rejects(
        collectCandidates({ client: {} }),
        code('INVALID_TMDB_CLIENT')
    );
});

test('26 Multiple windows scanned for both media', async () => {
    const { run, calls } = await setup();

    const result = await run({
        startDate: '2026-12-01',
        endDate: '2026-12-15'
    });

    assert.equal(calls.length, 12);
    assert.equal(result.statistics.windowsCompleted, 12);
    assert.equal(result.statistics.requestCount, 12);
});

test('Catalog-scoped changes ignore unrelated identities before the candidate budget', async () => {
    const { run } = await setup(request => {
        if (request.path.endsWith('/changes')) {
            return page(request.page, [10, 10, 10, 11, 12, 13]);
        }
        return page(request.page, request.path === '/3/discover/movie' ? [20] : []);
    });
    const result = await run({
        existingWorks: [{media_type: 'movie', tmdb_id: 10}],
        maxCandidates: 2,
        catalogChangesOnly: true
    });
    assert.deepEqual(result.candidates, [
        {media_type: 'movie', tmdb_id: 20, sources: ['new_release']},
        {media_type: 'movie', tmdb_id: 10, sources: ['changed', 'existing']}
    ]);
});
