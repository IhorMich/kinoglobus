const test = require('node:test');
const assert = require('node:assert/strict');

const modulePromise = import(
    '../supabase/functions/_shared/editorial-tmdb-client.mjs'
);

const movie = Object.freeze({
    minRating: 7.5,
    minVotes: 2000
});

const tv = Object.freeze({
    minRating: 7.5,
    minVotes: 1000
});

function code(expected) {
    return error => error.code === expected;
}

async function setup(options = {}) {
    const { createTmdbClient } = await modulePromise;
    const calls = [];

    const client = createTmdbClient({
        token: 'synthetic-test-token',
        ...options,
        fetchImpl: async (url, init) => {
            calls.push({
                url: new URL(url),
                init
            });

            return new Response(JSON.stringify({
                page: 1,
                total_pages: 1,
                total_results: 1,
                results: [{ id: 123 }]
            }), {
                status: 200,
                headers: {
                    'content-type': 'application/json'
                }
            });
        }
    });

    return { client, calls };
}

test('01 Movie discovery uses approved thresholds', async () => {
    const { client, calls } = await setup();
    await client.discoverEligible('movie', movie);

    const url = calls[0].url;

    assert.equal(url.pathname, '/3/discover/movie');
    assert.equal(url.searchParams.get('vote_average.gte'), '7.5');
    assert.equal(url.searchParams.get('vote_count.gte'), '2000');
});

test('02 TV discovery uses approved thresholds', async () => {
    const { client, calls } = await setup();
    await client.discoverEligible('tv', tv);

    const url = calls[0].url;

    assert.equal(url.pathname, '/3/discover/tv');
    assert.equal(url.searchParams.get('vote_average.gte'), '7.5');
    assert.equal(url.searchParams.get('vote_count.gte'), '1000');
});

test('03 Movie discovery has no mandatory date limit', async () => {
    const { client, calls } = await setup();
    await client.discoverEligible('movie', movie);

    const params = calls[0].url.searchParams;

    assert.equal(params.has('primary_release_date.gte'), false);
    assert.equal(params.has('primary_release_date.lte'), false);
});

test('04 TV discovery has no mandatory date limit', async () => {
    const { client, calls } = await setup();
    await client.discoverEligible('tv', tv);

    const params = calls[0].url.searchParams;

    assert.equal(params.has('first_air_date.gte'), false);
    assert.equal(params.has('first_air_date.lte'), false);
});

test('05 Adult content excluded', async () => {
    const { client, calls } = await setup();
    await client.discoverEligible('movie', movie);

    assert.equal(
        calls[0].url.searchParams.get('include_adult'),
        'false'
    );
});

test('06 Vote sorting preserved', async () => {
    const { client, calls } = await setup();
    await client.discoverEligible('movie', movie);

    assert.equal(
        calls[0].url.searchParams.get('sort_by'),
        'vote_count.desc'
    );
});

test('07 Upper vote boundary supported', async () => {
    const { client, calls } = await setup();

    await client.discoverEligible('movie', {
        ...movie,
        maxVotes: 4999
    });

    assert.equal(
        calls[0].url.searchParams.get('vote_count.lte'),
        '4999'
    );
});

test('08 Equal vote boundaries supported', async () => {
    const { client, calls } = await setup();

    await client.discoverEligible('movie', {
        ...movie,
        maxVotes: 2000
    });

    assert.equal(
        calls[0].url.searchParams.get('vote_count.lte'),
        '2000'
    );
});

test('09 Movie date partition supported', async () => {
    const { client, calls } = await setup();

    await client.discoverEligible('movie', {
        ...movie,
        startDate: '1980-01-01',
        endDate: '1989-12-31'
    });

    const params = calls[0].url.searchParams;

    assert.equal(params.get('primary_release_date.gte'), '1980-01-01');
    assert.equal(params.get('primary_release_date.lte'), '1989-12-31');
});

test('10 TV date partition supported', async () => {
    const { client, calls } = await setup();

    await client.discoverEligible('tv', {
        ...tv,
        startDate: '2000-01-01',
        endDate: '2009-12-31'
    });

    const params = calls[0].url.searchParams;

    assert.equal(params.get('first_air_date.gte'), '2000-01-01');
    assert.equal(params.get('first_air_date.lte'), '2009-12-31');
});

test('11 Invalid ratings rejected before HTTP', async () => {
    const { client, calls } = await setup();

    for (const minRating of [-1, 11, NaN, Infinity, '7.5', null]) {
        await assert.rejects(
            client.discoverEligible('movie', {
                ...movie, minRating
            }),
            code('INVALID_DISCOVERY_CRITERIA')
        );
    }

    assert.equal(calls.length, 0);
});

test('12 Invalid vote counts rejected before HTTP', async () => {
    const { client, calls } = await setup();

    for (const minVotes of [-1, 1.5, '2000', NaN, Infinity]) {
        await assert.rejects(
            client.discoverEligible('movie', {
                ...movie, minVotes
            }),
            code('INVALID_DISCOVERY_CRITERIA')
        );
    }

    assert.equal(calls.length, 0);
});

test('13 Reversed vote boundaries rejected', async () => {
    const { client, calls } = await setup();

    await assert.rejects(
        client.discoverEligible('movie', {
            ...movie,
            maxVotes: 1999
        }),
        code('INVALID_DISCOVERY_CRITERIA')
    );

    assert.equal(calls.length, 0);
});

test('14 Invalid calendar date rejected', async () => {
    const { client, calls } = await setup();

    await assert.rejects(
        client.discoverEligible('movie', {
            ...movie,
            startDate: '2026-02-30'
        }),
        code('INVALID_DATE')
    );

    assert.equal(calls.length, 0);
});

test('15 Reversed date boundaries rejected', async () => {
    const { client, calls } = await setup();

    await assert.rejects(
        client.discoverEligible('movie', {
            ...movie,
            startDate: '2026-12-11',
            endDate: '2026-01-01'
        }),
        code('INVALID_RELEASE_WINDOW')
    );

    assert.equal(calls.length, 0);
});

test('16 Invalid media rejected', async () => {
    const { client, calls } = await setup();

    await assert.rejects(
        client.discoverEligible('person', movie),
        code('INVALID_MEDIA_TYPE')
    );

    assert.equal(calls.length, 0);
});

test('17 Invalid page rejected', async () => {
    const { client, calls } = await setup();

    await assert.rejects(
        client.discoverEligible('movie', movie, 501),
        code('INVALID_PAGE')
    );

    assert.equal(calls.length, 0);
});

test('18 Maximum page supported', async () => {
    const { client, calls } = await setup();

    await client.discoverEligible('movie', movie, 500);

    assert.equal(
        calls[0].url.searchParams.get('page'),
        '500'
    );
});

test('19 Fixed origin and authorization preserved', async () => {
    const { client, calls } = await setup();

    await client.discoverEligible('movie', movie);

    assert.equal(
        calls[0].url.origin,
        'https://api.themoviedb.org'
    );

    assert.equal(
        calls[0].init.headers.Authorization,
        'Bearer synthetic-test-token'
    );

    assert.equal(
        calls[0].url.searchParams.has('api_key'),
        false
    );

    assert.equal(calls[0].init.redirect, 'error');
});

test('20 Request budget remains enforced', async () => {
    const { client, calls } = await setup({
        maxRequests: 1
    });

    await client.discoverEligible('movie', movie);

    await assert.rejects(
        client.discoverEligible('tv', tv),
        code('TMDB_REQUEST_BUDGET_EXHAUSTED')
    );

    assert.equal(calls.length, 1);
    assert.equal(client.getRequestCount(), 1);
});

test('21 Eligible discovery supports pagination', async () => {
    const { client } = await setup();

    const results = [];

    for await (const page of client.paginate(
        number => client.discoverEligible(
            'movie', movie, number
        )
    )) {
        results.push(...page);
    }

    assert.deepEqual(results, [{ id: 123 }]);
});

test('22 Legacy methods remain available', async () => {
    const { client } = await setup();

    for (const method of [
        'getDetails',
        'getChanges',
        'discoverReleases',
        'paginate',
        'getRequestCount'
    ]) {
        assert.equal(typeof client[method], 'function');
    }
});
