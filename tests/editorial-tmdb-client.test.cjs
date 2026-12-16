const test = require('node:test');
const assert = require('node:assert/strict');

const modulePromise = import(
    '../supabase/functions/_shared/editorial-tmdb-client.mjs'
);

const movie = {
    id: 123,
    vote_average: 8.2,
    vote_count: 4000,
    release_date: '2026-01-01'
};

const tv = {
    id: 123,
    vote_average: 8.5,
    vote_count: 2000,
    first_air_date: '2026-02-01'
};

function response(data, status = 200, headers = {}) {
    return new Response(
        JSON.stringify(data),
        {
            status,
            headers: {
                'content-type': 'application/json',
                ...headers
            }
        }
    );
}

async function setup(handler, options = {}) {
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
            return handler(url, init);
        }
    });

    return { client, calls };
}

function code(expected) {
    return error => error.code === expected;
}

async function collect(iterator) {
    const result = [];
    for await (const page of iterator) {
        result.push(...page);
    }
    return result;
}

test('01 Movie details normalized', async () => {
    const { client } = await setup(
        () => response(movie)
    );
    const result = await client.getDetails('movie', 123);
    assert.equal(result.media_type, 'movie');
    assert.equal(result.tmdb_id, 123);
    assert.equal(result.rating, 8.2);
    assert.equal(result.votes, 4000);
    assert.equal(result.release_date, '2026-01-01');
    assert.deepEqual(result.payload, movie);
});

test('02 TV details normalized', async () => {
    const { client } = await setup(
        () => response(tv)
    );
    const result = await client.getDetails('tv', 123);
    assert.equal(result.media_type, 'tv');
    assert.equal(result.release_date, '2026-02-01');
    assert.equal(result.rating, 8.5);
});

test('03 Server authorization and fixed origin', async () => {
    const { client, calls } = await setup(
        () => response(movie)
    );
    await client.getDetails('movie', 123);
    assert.equal(
        calls[0].url.origin,
        'https://api.themoviedb.org'
    );
    assert.equal(
        calls[0].url.pathname,
        '/3/movie/123'
    );
    assert.equal(
        calls[0].init.headers.Authorization,
        'Bearer synthetic-test-token'
    );
    assert.equal(
        calls[0].url.searchParams.get('language'),
        'en-US'
    );
    assert.equal(
        calls[0].url.searchParams.has('api_key'),
        false
    );
    assert.equal(calls[0].init.redirect, 'error');
});

test('04 Missing token rejected', async () => {
    const { createTmdbClient } = await modulePromise;
    assert.throws(
        () => createTmdbClient({ token: '' }),
        code('TMDB_TOKEN_MISSING')
    );
});

test('05 Invalid configuration rejected', async () => {
    const { createTmdbClient } = await modulePromise;
    assert.throws(
        () => createTmdbClient({
            token: 'test',
            maxRequests: 0
        }),
        code('INVALID_CLIENT_CONFIG')
    );
});

test('06 Invalid media rejected before network', async () => {
    const { client, calls } = await setup(
        () => response(movie)
    );
    await assert.rejects(
        client.getDetails('person', 123),
        code('INVALID_MEDIA_TYPE')
    );
    assert.equal(calls.length, 0);
});

test('07 Invalid ID rejected before network', async () => {
    const { client, calls } = await setup(
        () => response(movie)
    );
    await assert.rejects(
        client.getDetails('movie', -1),
        code('INVALID_TMDB_ID')
    );
    assert.equal(calls.length, 0);
});

test('08 Mismatched response ID rejected', async () => {
    const { client } = await setup(
        () => response({ ...movie, id: 999 })
    );
    await assert.rejects(
        client.getDetails('movie', 123),
        code('TMDB_ID_MISMATCH')
    );
});

test('09 Mismatched media rejected', async () => {
    const { client } = await setup(
        () => response({ ...movie, media_type: 'tv' })
    );
    await assert.rejects(
        client.getDetails('movie', 123),
        code('TMDB_MEDIA_MISMATCH')
    );
});

test('10 Invalid rating rejected', async () => {
    const { normalizeObservation } = await modulePromise;
    for (const value of [-1, 11, '8.2', null, NaN]) {
        assert.throws(
            () => normalizeObservation(
                'movie', 123,
                { ...movie, vote_average: value }
            ),
            code('INVALID_TMDB_RATING')
        );
    }
});

test('11 Invalid vote count rejected', async () => {
    const { normalizeObservation } = await modulePromise;
    for (const value of [-1, 1.5, '4000', null]) {
        assert.throws(
            () => normalizeObservation(
                'movie', 123,
                { ...movie, vote_count: value }
            ),
            code('INVALID_TMDB_VOTES')
        );
    }
});

test('12 Invalid release date rejected', async () => {
    const { normalizeObservation } = await modulePromise;
    assert.throws(
        () => normalizeObservation(
            'movie', 123,
            { ...movie, release_date: '2026-02-30' }
        ),
        code('INVALID_DATE')
    );
});

test('13 Unknown release date preserved as null', async () => {
    const { normalizeObservation } = await modulePromise;
    for (const value of ['', null, undefined]) {
        assert.equal(
            normalizeObservation(
                'movie', 123,
                { ...movie, release_date: value }
            ).release_date,
            null
        );
    }
});

test('14 Movie Changes endpoint', async () => {
    const { client, calls } = await setup(
        () => response({
            page: 1,
            total_pages: 1,
            results: []
        })
    );
    await client.getChanges(
        'movie', '2026-12-05', '2026-12-11'
    );
    assert.equal(
        calls[0].url.pathname,
        '/3/movie/changes'
    );
    assert.equal(
        calls[0].url.searchParams.get('start_date'),
        '2026-12-05'
    );
});

test('15 TV Changes endpoint', async () => {
    const { client, calls } = await setup(
        () => response({})
    );
    await client.getChanges(
        'tv', '2026-12-05', '2026-12-11', 2
    );
    assert.equal(
        calls[0].url.pathname,
        '/3/tv/changes'
    );
    assert.equal(
        calls[0].url.searchParams.get('page'),
        '2'
    );
});

test('16 Invalid Changes window rejected', async () => {
    const { client, calls } = await setup(
        () => response({})
    );
    await assert.rejects(
        client.getChanges(
            'movie', '2026-01-01', '2026-02-01'
        ),
        code('INVALID_CHANGES_WINDOW')
    );
    assert.equal(calls.length, 0);
});

test('17 Movie Discover parameters', async () => {
    const { client, calls } = await setup(
        () => response({})
    );
    await client.discoverReleases(
        'movie', '2026-12-05', '2026-12-11'
    );
    const url = calls[0].url;
    assert.equal(url.pathname, '/3/discover/movie');
    assert.equal(
        url.searchParams.get('primary_release_date.gte'),
        '2026-12-05'
    );
    assert.equal(
        url.searchParams.get('include_adult'),
        'false'
    );
});

test('18 TV Discover parameters', async () => {
    const { client, calls } = await setup(
        () => response({})
    );
    await client.discoverReleases(
        'tv', '2026-12-05', '2026-12-11'
    );
    assert.equal(
        calls[0].url.searchParams.get('first_air_date.lte'),
        '2026-12-11'
    );
});

test('19 Invalid Discover window rejected', async () => {
    const { client } = await setup(
        () => response({})
    );
    await assert.rejects(
        client.discoverReleases(
            'movie', '2026-12-11', '2026-12-05'
        ),
        code('INVALID_RELEASE_WINDOW')
    );
});

test('20 Invalid page rejected', async () => {
    const { client } = await setup(
        () => response({})
    );
    await assert.rejects(
        client.getChanges(
            'movie', '2026-12-05', '2026-12-11', 501
        ),
        code('INVALID_PAGE')
    );
});

test('21 Complete pagination', async () => {
    const { client } = await setup(
        () => response({})
    );
    const pages = [];
    const result = await collect(client.paginate(
        async page => {
            pages.push(page);
            return {
                page,
                total_pages: 3,
                results: [{ id: page }]
            };
        }
    ));
    assert.deepEqual(pages, [1, 2, 3]);
    assert.deepEqual(
        result.map(item => item.id),
        [1, 2, 3]
    );
});

test('22 Empty pagination', async () => {
    const { client } = await setup(
        () => response({})
    );
    const result = await collect(client.paginate(
        async page => ({
            page,
            total_pages: 0,
            results: []
        })
    ));
    assert.deepEqual(result, []);
});

test('23 Pagination budget enforced', async () => {
    const { client } = await setup(
        () => response({}),
        { maxPages: 2 }
    );
    await assert.rejects(
        collect(client.paginate(async page => ({
            page,
            total_pages: 3,
            results: [{ id: 1 }]
        }))),
        code('TMDB_PAGE_BUDGET_EXHAUSTED')
    );
});

test('24 Changed page count rejected', async () => {
    const { client } = await setup(
        () => response({})
    );
    await assert.rejects(
        collect(client.paginate(async page => ({
            page,
            total_pages: page === 1 ? 2 : 3,
            results: [{ id: page }]
        }))),
        code('TMDB_PAGINATION_CHANGED')
    );
});

test('25 Incorrect page number rejected', async () => {
    const { client } = await setup(
        () => response({})
    );
    await assert.rejects(
        collect(client.paginate(async () => ({
            page: 99,
            total_pages: 1,
            results: []
        }))),
        code('INVALID_PAGINATION_RESPONSE')
    );
});

test('26 Incomplete intermediate page rejected', async () => {
    const { client } = await setup(
        () => response({})
    );
    await assert.rejects(
        collect(client.paginate(async page => ({
            page,
            total_pages: 2,
            results: []
        }))),
        code('TMDB_INCOMPLETE_PAGE')
    );
});

test('27 Request budget enforced', async () => {
    const { client, calls } = await setup(
        () => response(movie),
        { maxRequests: 1 }
    );
    await client.getDetails('movie', 123);
    await assert.rejects(
        client.getDetails('movie', 123),
        code('TMDB_REQUEST_BUDGET_EXHAUSTED')
    );
    assert.equal(calls.length, 1);
    assert.equal(client.getRequestCount(), 1);
});

test('28 HTTP 401 classified as permanent', async () => {
    const { client } = await setup(
        () => response({}, 401)
    );
    await assert.rejects(
        client.getDetails('movie', 123),
        error => error.code === 'TMDB_HTTP_401'
            && error.retryable === false
    );
});

test('29 HTTP 403 classified as permanent', async () => {
    const { client } = await setup(
        () => response({}, 403)
    );
    await assert.rejects(
        client.getDetails('movie', 123),
        error => error.code === 'TMDB_HTTP_403'
            && error.retryable === false
    );
});

test('30 HTTP 404 classified as permanent', async () => {
    const { client } = await setup(
        () => response({}, 404)
    );
    await assert.rejects(
        client.getDetails('movie', 123),
        error => error.code === 'TMDB_HTTP_404'
            && error.retryable === false
    );
});

test('31 HTTP 429 and Retry-After', async () => {
    const { client } = await setup(
        () => response({}, 429, {
            'retry-after': '30'
        })
    );
    await assert.rejects(
        client.getDetails('movie', 123),
        error => error.code === 'TMDB_HTTP_429'
            && error.retryable === true
            && error.retryAfter === 30
    );
});

test('32 HTTP 503 classified as retryable', async () => {
    const { client } = await setup(
        () => response({}, 503)
    );
    await assert.rejects(
        client.getDetails('movie', 123),
        error => error.code === 'TMDB_HTTP_503'
            && error.retryable === true
    );
});

test('33 Network failure sanitized', async () => {
    const { client } = await setup(
        () => {
            throw new Error('synthetic-sensitive-value');
        }
    );
    await assert.rejects(
        client.getDetails('movie', 123),
        error => error.code === 'TMDB_NETWORK_ERROR'
            && error.retryable === true
            && !error.message.includes(
                'synthetic-sensitive-value'
            )
    );
});

test('34 Request timeout enforced', async () => {
    const { client } = await setup(
        (url, init) => new Promise((resolve, reject) => {
            init.signal.addEventListener(
                'abort',
                () => reject(new Error('aborted')),
                { once: true }
            );
        }),
        { timeoutMs: 20 }
    );
    await assert.rejects(
        client.getDetails('movie', 123),
        error => error.code === 'TMDB_TIMEOUT'
            && error.retryable === true
    );
});

test('35 Invalid JSON rejected', async () => {
    const { client } = await setup(
        () => new Response('{broken', { status: 200 })
    );
    await assert.rejects(
        client.getDetails('movie', 123),
        code('TMDB_INVALID_JSON')
    );
});

test('36 Invalid response structure rejected', async () => {
    const { client } = await setup(
        () => response([])
    );
    await assert.rejects(
        client.getDetails('movie', 123),
        code('INVALID_RESPONSE')
    );
});

test('37 Failed requests consume budget', async () => {
    const { client } = await setup(
        () => response({}, 503)
    );
    await assert.rejects(
        client.getDetails('movie', 123)
    );
    assert.equal(client.getRequestCount(), 1);
});

test('38 HTTP 408 classified as retryable', async () => {
    const { client } = await setup(
        () => response({}, 408)
    );
    await assert.rejects(
        client.getDetails('movie', 123),
        error => error.code === 'TMDB_HTTP_408'
            && error.retryable === true
    );
});
