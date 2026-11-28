
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {loadCatalog} = require("./helpers/tmdb-mock.cjs");

const c = loadCatalog();
const locales = ["ru-RU", "en-US"];

function allPages(call, options = {}) {
    const first = call({...options, page: 1});

    const rows = [...first.results];

    assert.equal(first.page, 1);

    assert.equal(
        first.total_pages,
        Math.ceil(first.total_results / 20)
    );

    for (let page = 2; page <= first.total_pages; page++) {
        const response = call({...options, page});

        assert.equal(response.page, page);
        assert.equal(response.total_results, first.total_results);
        assert.equal(response.total_pages, first.total_pages);

        rows.push(...response.results);
    }

    assert.equal(rows.length, first.total_results);

    assert.equal(
        new Set(rows.map(x => x.id)).size,
        rows.length
    );

    const outside = call({
        ...options,
        page: first.total_pages + 1
    });

    assert.deepEqual(outside.results, []);
    assert.equal(outside.total_results, first.total_results);

    return rows;
}

function releasedRows(type, includeAdult = false) {
    return c.getEntities(type).filter(row => {
        if (
            row.list.adult !== false &&
            !(includeAdult && row.list.adult === true)
        ) return false;

        if (type === "person") return true;

        const date = type === "movie"
            ? row.list.release_date
            : row.list.first_air_date;

        return Boolean(date) && date <= "2026-11-26";
    });
}

function verifyLocalized(rows, type, language) {
    for (const item of rows) {
        const kind = type === "all" ? item.media_type : type;
        const fixture = c.getEntity(kind, item.id);
        const key = kind === "movie" ? "title" : "name";

        assert.equal(
            item[key],
            fixture.localized[language][key]
        );

        assert.equal(item.adult, fixture.list.adult);
        assert.equal(item.popularity, fixture.list.popularity);

        if (kind !== "person") {
            assert.equal(item.vote_average, fixture.list.vote_average);
            assert.equal(item.vote_count, fixture.list.vote_count);
        }
    }
}

for (const type of ["movie", "tv", "person"]) {
    for (const language of locales) {
        for (const include_adult of [false, true]) {
            test(
                `Popular ${type} ${language} adult=${include_adult}`,
                () => {
                    const expected = releasedRows(
                        type, include_adult
                    ).sort((a, b) =>
                        b.list.popularity - a.list.popularity ||
                        a.id - b.id
                    );

                    const rows = allPages(
                        options => c.getPopular(type, options),
                        {language, include_adult}
                    );

                    assert.deepEqual(
                        rows.map(x => x.id),
                        expected.map(x => x.id)
                    );

                    verifyLocalized(rows, type, language);
                }
            );
        }
    }
}

for (const type of ["movie", "tv", "person", "all"]) {
    for (const window of ["day", "week"]) {
        for (const language of locales) {
            test(
                `Trending ${type} ${window} ${language}`,
                () => {
                    const types = type === "all"
                        ? ["movie", "tv", "person"]
                        : [type];

                    const expected = types.flatMap(kind =>
                        releasedRows(kind).map(row => ({
                            id: row.id,
                            popularity: row.list.popularity,
                            media_type: kind
                        }))
                    ).sort((a, b) =>
                        b.popularity - a.popularity ||
                        a.id - b.id
                    );

                    const rows = allPages(
                        options => c.getTrending(
                            type, window, options
                        ),
                        {language}
                    );

                    assert.deepEqual(
                        rows.map(x => [x.media_type, x.id]),
                        expected.map(x => [x.media_type, x.id])
                    );

                    verifyLocalized(rows, type, language);
                }
            );
        }
    }
}

for (const type of ["movie", "tv"]) {
    for (const language of locales) {
        test(`Top rated ${type} ${language}`, () => {
            const expected = releasedRows(type)
                .filter(row => row.list.vote_count >= 200)
                .sort((a, b) =>
                    b.list.vote_average - a.list.vote_average ||
                    b.list.vote_count - a.list.vote_count ||
                    a.id - b.id
                );

            const rows = allPages(
                options => c.getTopRated(type, options),
                {language}
            );

            assert.deepEqual(
                rows.map(x => x.id),
                expected.map(x => x.id)
            );

            assert.ok(
                rows.every(x => x.vote_count >= 200)
            );

            assert.ok(
                !rows.some(x => [910014, 920014].includes(x.id))
            );

            verifyLocalized(rows, type, language);
        });
    }
}

const releaseCases = [
    ["getNowPlaying", "PL", [910022, 910021]],
    ["getNowPlaying", "US", [910024]],
    ["getUpcoming", "PL", []],
    ["getUpcoming", "US", [910021]]
];

for (const [method, region, ids] of releaseCases) {
    for (const language of locales) {
        test(`${method} ${region} ${language}`, () => {
            const rows = allPages(
                options => c[method](options),
                {region, language}
            );

            assert.deepEqual(rows.map(x => x.id), ids);

            assert.ok(!rows.some(x => x.id === 910023));

            verifyLocalized(rows, "movie", language);
        });
    }
}

for (const [method, ids] of [
    ["getOnTheAir", [920023, 920021]],
    ["getAiringToday", [920021]]
]) {
    for (const language of locales) {
        test(`${method} ${language}`, () => {
            const rows = allPages(
                options => c[method](options),
                {language}
            );

            assert.deepEqual(rows.map(x => x.id), ids);

            verifyLocalized(rows, "tv", language);
        });
    }
}

test("Catalog default region and normalization", () => {
    assert.deepEqual(
        c.getNowPlaying(),
        c.getNowPlaying({region: "PL"})
    );

    assert.deepEqual(
        c.getUpcoming({region: "us"}),
        c.getUpcoming({region: "US"})
    );
});

test("Catalog trending adult safety", () => {
    const rows = allPages(
        options => c.getTrending("all", "week", options),
        {include_adult: true}
    );

    assert.ok(rows.some(x => x.id === 910018));
    assert.ok(rows.some(x => x.id === 920018));

    assert.ok(
        rows.every(x => typeof x.adult === "boolean")
    );
});

test("Catalog list argument validation", () => {
    const calls = [
        o => c.getTrending("all", "week", o),
        o => c.getPopular("movie", o),
        o => c.getTopRated("tv", o),
        o => c.getNowPlaying(o),
        o => c.getUpcoming(o),
        o => c.getOnTheAir(o),
        o => c.getAiringToday(o)
    ];

    for (const call of calls) {
        for (const options of [
            null, [], 123, {unknown: true},
            {include_adult: 1}
        ]) {
            assert.throws(() => call(options), TypeError);
        }

        for (const page of [0, -1, 501, 1.5, null]) {
            assert.throws(() => call({page}), RangeError);
        }

        assert.throws(
            () => call({language: "de-DE"}),
            RangeError
        );
    }

    assert.throws(
        () => c.getTrending("movie", "month"),
        RangeError
    );

    assert.throws(
        () => c.getPopular("all"),
        RangeError
    );

    assert.throws(
        () => c.getTopRated("person"),
        RangeError
    );

    assert.throws(
        () => c.getNowPlaying({region: "ZZ"}),
        RangeError
    );

    assert.throws(
        () => c.getUpcoming({region: 123}),
        TypeError
    );
});

test("Catalog list response isolation", () => {
    const calls = [
        () => c.getTrending("all"),
        () => c.getPopular("movie"),
        () => c.getTopRated("tv"),
        () => c.getNowPlaying(),
        () => c.getUpcoming({region: "US"}),
        () => c.getOnTheAir(),
        () => c.getAiringToday()
    ];

    for (const call of calls) {
        const expected = call();
        const changed = call();

        assert.ok(changed.results.length);

        changed.results[0].id = -1;
        changed.results.length = 0;

        assert.deepEqual(call(), expected);
    }
});
