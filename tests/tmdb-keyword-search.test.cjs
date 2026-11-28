"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");

const {
    loadCatalog
} = require("./helpers/tmdb-mock.cjs");

const {
    createCatalogHttpMock
} = require("./helpers/tmdb-http-routes.cjs");

const {
    ORIGIN,
    API_KEY,
    TOKEN
} = require("./helpers/tmdb-http-mock.cjs");

const catalog = loadCatalog();
const mock = createCatalogHttpMock(catalog);

async function search(options, auth = true) {
    const params = new URLSearchParams(options);

    if (auth) {
        params.set("api_key", API_KEY);
    }

    const response = await mock.dispatch({
        url: `${ORIGIN}/3/search/keyword?${params}`
    });

    return {
        status: response.status,
        data: JSON.parse(response.body)
    };
}

test("Keyword exact match", async () => {
    const result = await search({query: "frontier"});

    assert.equal(result.status, 200);

    assert.deepEqual(result.data, {
        page: 1,
        results: [{id: 960001, name: "frontier"}],
        total_pages: 1,
        total_results: 1
    });
});

test("Keyword prefix match", async () => {
    const result = await search({query: "front"});

    assert.equal(result.status, 200);

    assert.deepEqual(result.data.results, [
        {id: 960001, name: "frontier"}
    ]);
});

test("Keyword substring match", async () => {
    const result = await search({query: "ontier"});

    assert.equal(result.status, 200);

    assert.deepEqual(result.data.results, [
        {id: 960001, name: "frontier"}
    ]);
});

test("Keyword case and whitespace normalization", async () => {
    assert.deepEqual(
        await search({query: "  FRONTIER  "}),
        await search({query: "frontier"})
    );
});

test("Keyword Unicode normalization", async () => {
    assert.deepEqual(
        await search({query: "ＦＲＯＮＴＩＥＲ"}),
        await search({query: "frontier"})
    );
});

test("Keyword deduplication across Movie and TV", async () => {
    const result = await search({query: "friendship"});

    assert.equal(result.status, 200);

    assert.deepEqual(result.data.results, [
        {id: 960003, name: "friendship"}
    ]);
});

test("Keyword unknown query", async () => {
    const result = await search({
        query: "unknown-keyword-999999"
    });

    assert.equal(result.status, 200);

    assert.deepEqual(result.data, {
        page: 1,
        results: [],
        total_pages: 0,
        total_results: 0
    });
});

test("Keyword page beyond available results", async () => {
    const result = await search({
        query: "frontier",
        page: "2"
    });

    assert.equal(result.status, 200);

    assert.deepEqual(result.data, {
        page: 2,
        results: [],
        total_pages: 1,
        total_results: 1
    });
});

test("Keyword invalid queries", async () => {
    for (const options of [
        {},
        {query: ""},
        {query: "   "}
    ]) {
        assert.equal(
            (await search(options)).status,
            400
        );
    }
});

test("Keyword invalid pagination", async () => {
    for (const page of [
        "0", "-1", "1.5", "501", "abc", ""
    ]) {
        assert.equal(
            (await search({
                query: "frontier", page
            })).status,
            400
        );
    }
});

test("Keyword unsupported options", async () => {
    for (const options of [
        {unexpected: "true"},
        {language: "xx-XX"},
        {language: "constructor"},
        {include_adult: "invalid"}
    ]) {
        assert.equal(
            (await search({
                query: "frontier",
                ...options
            })).status,
            400
        );
    }
});

test("Keyword application transport options", async () => {
    const expected = await search({
        query: "frontier"
    });

    for (const language of ["ru-RU", "en-US"]) {
        assert.deepEqual(
            await search({
                query: "frontier",
                language,
                include_adult: "false"
            }),
            expected
        );
    }
});

test("Keyword missing authentication", async () => {
    assert.equal(
        (await search({
            query: "frontier"
        }, false)).status,
        401
    );
});

test("Keyword bearer authentication", async () => {
    const response = await mock.dispatch({
        url: `${ORIGIN}/3/search/keyword?query=frontier`,
        headers: {
            authorization: `Bearer ${TOKEN}`
        }
    });

    assert.equal(response.status, 200);

    assert.deepEqual(
        JSON.parse(response.body),
        (await search({query: "frontier"})).data
    );
});

test("Keyword response isolation", async () => {
    const first = await search({query: "frontier"});

    first.data.results[0].name = "modified";
    first.data.results.push({id: 1, name: "fake"});

    const second = await search({query: "frontier"});

    assert.deepEqual(second.data.results, [
        {id: 960001, name: "frontier"}
    ]);
});

test("Keyword search to Movie Discover", async () => {
    const result = await search({query: "frontier"});

    assert.equal(result.status, 200);

    const id = result.data.results[0].id;

    const rows = catalog.filterDiscover("movie", {
        with_keywords: String(id)
    });

    assert.ok(rows.length > 0);

    for (const row of rows) {
        assert.ok(
            row.details.keywords.keywords.some(
                item => item.id === id
            )
        );
    }
});

test("Keyword search to TV Discover", async () => {
    const result = await search({
        query: "investigation"
    });

    assert.equal(result.status, 200);

    const id = result.data.results[0].id;

    const rows = catalog.filterDiscover("tv", {
        with_keywords: String(id)
    });

    assert.ok(rows.length > 0);

    for (const row of rows) {
        assert.ok(
            row.details.keywords.results.some(
                item => item.id === id
            )
        );
    }
});

test("Keyword ranking and pagination", async () => {
    const syntheticCatalog = {
        getManifest: () => ({defaultPageSize: 2}),

        getEntities: type => type === "movie"
            ? [{
                details: {
                    keywords: {
                        keywords: [
                            {id: 1, name: "darkness"},
                            {id: 2, name: "dark"},
                            {id: 3, name: "after dark"},
                            {id: 4, name: "dark night"}
                        ]
                    }
                }
            }]
            : []
    };

    const isolated = createCatalogHttpMock(
        syntheticCatalog
    );

    const collected = [];

    for (let page = 1; page <= 3; page++) {
        const params = new URLSearchParams({
            api_key: API_KEY,
            query: "dark",
            page: String(page)
        });

        const response = await isolated.dispatch({
            url: `${ORIGIN}/3/search/keyword?${params}`
        });

        assert.equal(response.status, 200);

        const data = JSON.parse(response.body);

        assert.equal(data.page, page);
        assert.equal(data.total_results, 4);
        assert.equal(data.total_pages, 2);

        if (page === 3) {
            assert.deepEqual(data.results, []);
        }

        collected.push(
            ...data.results.map(item => item.id)
        );
    }

    assert.deepEqual(collected, [2, 1, 4, 3]);
});
