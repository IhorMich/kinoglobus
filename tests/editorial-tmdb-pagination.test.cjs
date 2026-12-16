const test = require('node:test');
const assert = require('node:assert/strict');

async function client(maxPages = 500) {
    const { createTmdbClient } = await import(
        '../supabase/functions/_shared/editorial-tmdb-client.mjs'
    );

    return createTmdbClient({
        token: 'synthetic-test-token',
        maxPages,
        fetchImpl: async () => {
            throw new Error('UNEXPECTED_NETWORK');
        }
    });
}

function page(number, total, ids, count) {
    return {
        page: number,
        total_pages: total,
        results: ids.map(id => ({ id })),
        ...(count === undefined
            ? {}
            : { total_results: count })
    };
}

async function collect(pages, maxPages = 500) {
    const api = await client(maxPages);
    const result = [];

    for await (
        const items of api.paginate(async number => {
            assert.ok(pages[number - 1]);
            return pages[number - 1];
        })
    ) {
        result.push(...items.map(item => item.id));
    }

    assert.equal(api.getRequestCount(), 0);
    return result;
}

function code(expected) {
    return error => error?.code === expected;
}

test('01 Exact 500-page cap rejected', async () => {
    await assert.rejects(
        collect([page(1, 500, [1])]),
        code('TMDB_PAGE_BUDGET_EXHAUSTED')
    );
});

test('02 More than 500 pages rejected', async () => {
    await assert.rejects(
        collect([page(1, 501, [1])]),
        code('TMDB_PAGE_BUDGET_EXHAUSTED')
    );
});

test('03 Complete 499-page result accepted', async () => {
    const pages = Array.from(
        { length: 499 },
        (_, i) => page(i + 1, 499, [i + 1], 499)
    );

    assert.equal((await collect(pages)).length, 499);
});

test('04 Smaller configured budget enforced', async () => {
    await assert.rejects(
        collect([page(1, 11, [1])], 10),
        code('TMDB_PAGE_BUDGET_EXHAUSTED')
    );
});

test('05 Exact smaller budget accepted', async () => {
    assert.deepEqual(await collect([
        page(1, 2, [1], 2),
        page(2, 2, [2], 2)
    ], 2), [1, 2]);
});

test('06 Complete result count accepted', async () => {
    assert.deepEqual(await collect([
        page(1, 2, [1, 2], 3),
        page(2, 2, [3], 3)
    ]), [1, 2, 3]);
});

test('07 Changed result count rejected', async () => {
    await assert.rejects(collect([
        page(1, 2, [1], 2),
        page(2, 2, [2], 3)
    ]), code('TMDB_PAGINATION_CHANGED'));
});

test('08 Missing later result count rejected', async () => {
    await assert.rejects(collect([
        page(1, 2, [1], 2),
        page(2, 2, [2])
    ]), code('TMDB_PAGINATION_CHANGED'));
});

test('09 Unexpected later result count rejected', async () => {
    await assert.rejects(collect([
        page(1, 2, [1]),
        page(2, 2, [2], 2)
    ]), code('TMDB_PAGINATION_CHANGED'));
});

test('10 Negative result count rejected', async () => {
    await assert.rejects(
        collect([page(1, 1, [1], -1)]),
        code('INVALID_PAGINATION_RESPONSE')
    );
});

test('11 Fractional result count rejected', async () => {
    await assert.rejects(
        collect([page(1, 1, [1], 1.5)]),
        code('INVALID_PAGINATION_RESPONSE')
    );
});

test('12 String result count rejected', async () => {
    await assert.rejects(
        collect([page(1, 1, [1], '1')]),
        code('INVALID_PAGINATION_RESPONSE')
    );
});

test('13 Null result count rejected', async () => {
    await assert.rejects(
        collect([page(1, 1, [1], null)]),
        code('INVALID_PAGINATION_RESPONSE')
    );
});

test('14 Unsafe result count rejected', async () => {
    await assert.rejects(
        collect([page(
            1, 1, [1], Number.MAX_SAFE_INTEGER + 1
        )]),
        code('INVALID_PAGINATION_RESPONSE')
    );
});

test('15 Missing results rejected', async () => {
    await assert.rejects(collect([
        page(1, 2, [1], 3),
        page(2, 2, [2], 3)
    ]), code('TMDB_INCOMPLETE_PAGE'));
});

test('16 Excess results rejected', async () => {
    await assert.rejects(
        collect([page(1, 1, [1, 2], 1)]),
        code('TMDB_INCOMPLETE_PAGE')
    );
});

test('17 Empty final page rejected', async () => {
    await assert.rejects(collect([
        page(1, 2, [1], 2),
        page(2, 2, [], 2)
    ]), code('TMDB_INCOMPLETE_PAGE'));
});

test('18 Empty final page without count rejected', async () => {
    await assert.rejects(collect([
        page(1, 2, [1]),
        page(2, 2, [])
    ]), code('TMDB_INCOMPLETE_PAGE'));
});

test('19 Empty intermediate page rejected', async () => {
    await assert.rejects(collect([
        page(1, 2, [], 1)
    ]), code('TMDB_INCOMPLETE_PAGE'));
});

test('20 Zero-page empty result accepted', async () => {
    assert.deepEqual(
        await collect([page(1, 0, [], 0)]),
        []
    );
});

test('21 One-page zero-count result accepted', async () => {
    assert.deepEqual(
        await collect([page(1, 1, [], 0)]),
        []
    );
});

test('22 Zero pages with positive count rejected', async () => {
    await assert.rejects(
        collect([page(1, 0, [], 1)]),
        code('TMDB_INCOMPLETE_PAGE')
    );
});

test('23 Legacy responses without count supported', async () => {
    assert.deepEqual(await collect([
        page(1, 2, [1]),
        page(2, 2, [2])
    ]), [1, 2]);
});

test('24 Changed page count still rejected', async () => {
    await assert.rejects(collect([
        page(1, 2, [1], 2),
        page(2, 3, [2], 2)
    ]), code('TMDB_PAGINATION_CHANGED'));
});

test('25 Incorrect page number still rejected', async () => {
    await assert.rejects(
        collect([page(2, 1, [1], 1)]),
        code('INVALID_PAGINATION_RESPONSE')
    );
});

test('26 Capped results rejected before yielding', async () => {
    const api = await client();
    let yielded = 0;
    let calls = 0;

    await assert.rejects(async () => {
        for await (
            const items of api.paginate(async n => {
                calls++;
                return page(n, 500, [1], 10000);
            })
        ) {
            yielded += items.length;
        }
    }, code('TMDB_PAGE_BUDGET_EXHAUSTED'));

    assert.equal(calls, 1);
    assert.equal(yielded, 0);
});
