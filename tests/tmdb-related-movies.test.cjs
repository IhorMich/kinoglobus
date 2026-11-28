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
    API_KEY
} = require("./helpers/tmdb-http-mock.cjs");

const catalog = loadCatalog();
const mock = createCatalogHttpMock(catalog);

async function request(
    mode,
    id = 910001,
    options = {},
    instance = mock
) {
    const query = new URLSearchParams({
        api_key: API_KEY,
        ...options
    });

    const response = await instance.dispatch({
        url: `${ORIGIN}/3/movie/${id}/${mode}?${query}`
    });

    return {
        status: response.status,
        data: JSON.parse(response.body)
    };
}

function fixture(
    id,
    genres,
    keywords,
    popularity,
    adult = false
) {
    return {
        id,
        list: {
            id,
            title: `Movie ${id}`,
            genre_ids: genres,
            popularity,
            adult
        },
        details: {
            keywords: {
                keywords: keywords.map(id => ({id}))
            }
        },
        localized: {
            "ru-RU": {title: `Фильм ${id}`},
            "en-US": {title: `Movie ${id}`}
        }
    };
}

const rows = [
    fixture(1, [18, 37], [101], 50),
    fixture(2, [18, 37], [], 20),
    fixture(3, [18], [101], 10),
    fixture(4, [35], [101], 100),
    fixture(5, [35], [], 200),
    fixture(6, [18, 37], [101], 300, true),
    fixture(7, [18], [], 30),
    fixture(8, [18], [], 30),
    fixture(9, [99], [], 1)
];

const isolated = createCatalogHttpMock({
    getEntity: (type, id) =>
        rows.find(row => row.id === id),
    getEntities: () => structuredClone(rows),
    getManifest: () => ({defaultPageSize: 2})
});

for (const mode of ["recommendations", "similar"]) {
    test(`${mode}: real fixture response`, async () => {
        const result = await request(mode);

        assert.equal(result.status, 200);
        assert.equal(result.data.page, 1);
        assert.ok(result.data.total_results > 0);
        assert.ok(Array.isArray(result.data.results));
    });

    test(`${mode}: complete pagination and ranking`, async () => {
        const expected = mode === "recommendations"
            ? [3, 4, 2, 7, 8]
            : [2, 7, 8, 3];

        const collected = [];
        const pages = Math.ceil(expected.length / 2);

        for (let page = 1; page <= pages + 1; page++) {
            const result = await request(
                mode, 1,
                {page: String(page)},
                isolated
            );

            assert.equal(result.status, 200);
            assert.equal(result.data.page, page);
            assert.equal(
                result.data.total_results,
                expected.length
            );
            assert.equal(
                result.data.total_pages,
                pages
            );

            collected.push(
                ...result.data.results.map(row => row.id)
            );

            if (page > pages) {
                assert.deepEqual(result.data.results, []);
            }
        }

        assert.deepEqual(collected, expected);
    });

    test(`${mode}: excludes source and unsafe rows`, async () => {
        const result = await request(
            mode, 1, {}, isolated
        );

        assert.equal(result.status, 200);

        for (const row of result.data.results) {
            assert.notEqual(row.id, 1);
            assert.equal(row.adult, false);
        }

        assert.equal(
            result.data.total_results,
            mode === "recommendations" ? 5 : 4
        );
    });

    test(`${mode}: explicit adult inclusion`, async () => {
        const result = await request(
            mode, 1,
            {include_adult: "true"},
            isolated
        );

        assert.equal(result.status, 200);
        assert.equal(result.data.results[0].id, 6);

        assert.equal(
            result.data.total_results,
            mode === "recommendations" ? 6 : 5
        );
    });

    test(`${mode}: localization`, async () => {
        const ru = await request(
            mode, 1,
            {language: "ru-RU"},
            isolated
        );

        const en = await request(
            mode, 1,
            {language: "en-US"},
            isolated
        );

        assert.equal(ru.status, 200);
        assert.equal(en.status, 200);

        assert.deepEqual(
            ru.data.results.map(row => row.id),
            en.data.results.map(row => row.id)
        );

        for (const row of ru.data.results) {
            assert.equal(row.title, `Фильм ${row.id}`);
        }

        for (const row of en.data.results) {
            assert.equal(row.title, `Movie ${row.id}`);
        }
    });

    test(`${mode}: unknown movie`, async () => {
        assert.equal(
            (await request(mode, 999999999)).status,
            404
        );
    });

    test(`${mode}: empty related result`, async () => {
        const result = await request(
            mode, 9, {}, isolated
        );

        assert.equal(result.status, 200);

        assert.deepEqual(result.data, {
            page: 1,
            results: [],
            total_pages: 0,
            total_results: 0
        });
    });

    test(`${mode}: invalid parameters`, async () => {
        for (const options of [
            {page: "0"},
            {page: "501"},
            {page: "1.5"},
            {page: "abc"},
            {language: "xx-XX"},
            {language: "constructor"},
            {language: "__proto__"},
            {include_adult: "invalid"},
            {unexpected: "true"},
            {append_to_response: "credits"}
        ]) {
            assert.equal(
                (await request(mode, 1, options, isolated))
                    .status,
                400,
                JSON.stringify(options)
            );
        }

        for (const id of [0, "9007199254740992"]) {
            assert.equal(
                (await request(mode, id)).status,
                400
            );
        }
    });

    test(`${mode}: response isolation`, async () => {
        const first = await request(
            mode, 1, {}, isolated
        );

        const expected = structuredClone(first);

        first.data.results[0].title = "modified";
        first.data.results.length = 0;

        assert.deepEqual(
            await request(mode, 1, {}, isolated),
            expected
        );
    });

    test(`${mode}: deterministic repeated requests`, async () => {
        const first = await request(mode);

        for (let i = 0; i < 3; i++) {
            assert.deepEqual(
                await request(mode),
                first
            );
        }
    });
}
