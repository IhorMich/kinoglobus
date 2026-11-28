"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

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

const fixtureRoot = path.join(
    __dirname, "fixtures/tmdb"
);

const fixtures = {
    movie: JSON.parse(
        fs.readFileSync(
            path.join(fixtureRoot, "movies.json"),
            "utf8"
        )
    ).movies,

    tv: JSON.parse(
        fs.readFileSync(
            path.join(fixtureRoot, "series.json"),
            "utf8"
        )
    ).series
};

function sorted(ids) {
    return [...ids].sort((a, b) => a - b);
}

function ids(type, options = {}) {
    return sorted(
        catalog.filterDiscover(type, options)
            .map(row => row.id)
    );
}

function keywordIds(type, row) {
    const block = row.details.keywords;

    const values = type === "movie"
        ? block?.keywords
        : block?.results;

    return (values || []).map(item => item.id);
}

// Independent keyword expectation from fixture data.
// Existing non-keyword filters remain the baseline.

function expectedIds(type, predicate, options = {}) {
    const baseline = new Set(ids(type, options));

    return sorted(
        fixtures[type]
            .filter(row =>
                baseline.has(row.id) &&
                predicate(keywordIds(type, row))
            )
            .map(row => row.id)
    );
}

for (const type of ["movie", "tv"]) {
    const a = type === "movie" ? 960001 : 960004;
    const b = type === "movie" ? 960002 : 960006;
    const c = type === "movie" ? 960007 : 960005;
    const unknown = 999999999;

    const cases = [
        [
            "single",
            String(a),
            values => values.includes(a)
        ],
        [
            "AND",
            `${a},${b}`,
            values =>
                values.includes(a) &&
                values.includes(b)
        ],
        [
            "OR",
            `${a}|${b}`,
            values =>
                values.includes(a) ||
                values.includes(b)
        ],
        [
            "mixed",
            `${a},${b}|${c}`,
            values =>
                (
                    values.includes(a) &&
                    values.includes(b)
                ) ||
                values.includes(c)
        ],
        [
            "unknown",
            String(unknown),
            () => false
        ],
        [
            "impossible AND",
            `${a},${unknown}`,
            () => false
        ],
        [
            "duplicate",
            `${a}|${a}`,
            values => values.includes(a)
        ]
    ];

    for (const [name, expression, predicate] of cases) {
        test(`${type}: keyword ${name}`, () => {
            const expected = expectedIds(
                type, predicate
            );

            if (name === "single") {
                assert.ok(expected.length > 0);
            }

            assert.deepEqual(
                ids(type, {
                    with_keywords: expression
                }),
                expected
            );
        });
    }

    test(`${type}: invalid keyword expressions`, () => {
        for (const value of [
            "",
            "0",
            "-1",
            "1.5",
            "abc",
            `${a},`,
            `|${a}`,
            `${a}||${b}`,
            `${a},,${b}`,
            "9007199254740992"
        ]) {
            assert.throws(
                () => ids(type, {
                    with_keywords: value
                }),
                /TMDB fixture:/,
                value
            );
        }
    });

    test(`${type}: duplicate parameter rejected`, () => {
        const params = new URLSearchParams();

        params.append("with_keywords", String(a));
        params.append("with_keywords", String(b));

        assert.throws(
            () => ids(type, params),
            /duplicate discover parameter/
        );
    });

    test(`${type}: keyword and genre intersection`, () => {
        for (const genre of [18, 35, 80, 37]) {
            const options = {
                with_genres: String(genre)
            };

            const expected = expectedIds(
                type,
                values => values.includes(a),
                options
            );

            assert.deepEqual(
                ids(type, {
                    ...options,
                    with_keywords: String(a)
                }),
                expected
            );
        }
    });

    test(`${type}: HTTP keyword pagination`, async () => {
        const mock = createCatalogHttpMock();

        const expected = expectedIds(
            type,
            values => values.includes(a)
        );

        assert.ok(expected.length > 0);

        const pageSize = catalog.getManifest()
            .defaultPageSize;

        const pages = Math.ceil(
            expected.length / pageSize
        );

        for (const language of ["ru-RU", "en-US"]) {
            const collected = [];

            for (let page = 1; page <= pages + 1; page++) {
                const query = new URLSearchParams({
                    api_key: API_KEY,
                    with_keywords: String(a),
                    language,
                    page: String(page),
                    sort_by: "popularity.desc"
                });

                const response = await mock.dispatch({
                    url: `${ORIGIN}/3/discover/${type}?${query}`
                });

                assert.equal(response.status, 200);

                const data = JSON.parse(response.body);

                assert.equal(data.page, page);
                assert.equal(
                    data.total_results,
                    expected.length
                );
                assert.equal(data.total_pages, pages);

                if (page > pages) {
                    assert.deepEqual(data.results, []);
                }

                collected.push(
                    ...data.results.map(row => row.id)
                );

                for (const item of data.results) {
                    const field = type === "movie"
                        ? "title" : "name";

                    const row = fixtures[type].find(
                        row => row.id === item.id
                    );

                    assert.equal(
                        item[field],
                        row.localized[language][field]
                    );
                }
            }

            assert.deepEqual(
                sorted(collected),
                expected
            );
        }
    });

    test(`${type}: HTTP empty keyword result`, async () => {
        const mock = createCatalogHttpMock();

        const response = await mock.dispatch({
            url: `${ORIGIN}/3/discover/${type}` +
                `?api_key=${API_KEY}&with_keywords=${unknown}`
        });

        assert.equal(response.status, 200);

        assert.deepEqual(JSON.parse(response.body), {
            page: 1,
            results: [],
            total_pages: 0,
            total_results: 0
        });
    });

    test(`${type}: HTTP invalid keyword returns 400`, async () => {
        const mock = createCatalogHttpMock();

        const response = await mock.dispatch({
            url: `${ORIGIN}/3/discover/${type}` +
                `?api_key=${API_KEY}&with_keywords=abc`
        });

        assert.equal(response.status, 400);
    });
}
