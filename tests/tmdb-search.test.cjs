
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {loadCatalog} = require("./helpers/tmdb-mock.cjs");

const c = loadCatalog();

const methods = {
    movie: "searchMovie",
    tv: "searchTv",
    person: "searchPerson"
};

const locales = ["ru-RU", "en-US"];

for (const [type, method] of Object.entries(methods)) {
    for (const row of c.getEntities(type)) {
        test(`Search ${type}: ${row.id}`, () => {
            const key = type === "movie" ? "title" : "name";
            const original = type === "movie"
                ? "original_title" : "original_name";

            const queries = new Set([
                row.list[key],
                row.list[original],
                ...locales.map(l => row.localized[l][key])
            ]);

            for (const query of queries) {
                for (const language of locales) {
                    const response = c[method](query, {
                        language,
                        include_adult: true
                    });

                    const found = response.results.find(
                        item => item.id === row.id
                    );

                    if (row.list.adult === undefined) {
                        assert.equal(found, undefined);
                        continue;
                    }

                    assert.ok(found, `${type}:${row.id}:${query}`);

                    assert.equal(
                        found[key],
                        row.localized[language][key]
                    );

                    assert.equal(
                        found[original],
                        row.list[original]
                    );

                    assert.equal(found.adult, row.list.adult);

                    assert.equal(
                        found.popularity,
                        row.list.popularity
                    );

                    const fields = type === "person"
                        ? ["profile_path", "gender",
                            "known_for_department"]
                        : ["overview", "poster_path",
                            "backdrop_path", "vote_average",
                            "vote_count", "genre_ids"];

                    for (const field of fields) {
                        const expected = Object.hasOwn(
                            row.localized[language], field
                        )
                            ? row.localized[language][field]
                            : row.list[field];

                        assert.deepEqual(found[field], expected);
                    }

                    if (type === "person") {
                        const known = row.list.known_for.filter(
                            item => typeof item.adult === "boolean"
                        );

                        assert.deepEqual(
                            found.known_for.map(item =>
                                [item.media_type, item.id]
                            ),
                            known.map(item =>
                                [item.media_type, item.id]
                            )
                        );

                        for (const item of found.known_for) {
                            const media = c.getEntity(
                                item.media_type, item.id
                            );

                            const field = item.media_type === "movie"
                                ? "title" : "name";

                            assert.equal(
                                item[field],
                                media.localized[language][field]
                            );
                        }
                    }
                }
            }
        });
    }
}

test("Search partial and case-insensitive matches", () => {
    assert.deepEqual(
        c.searchMovie("  FRONTIER  ").results.map(x => x.id),
        [910001, 910013, 910014, 910015, 910016]
    );

    assert.equal(
        c.searchTv("italian").total_results,
        2
    );

    assert.equal(
        c.searchPerson("fixture person").total_results,
        38
    );
});

test("Search exact matches precede partial matches", () => {
    assert.equal(
        c.searchMovie("Italian Frontier").results[0].id,
        910001
    );

    assert.equal(
        c.searchPerson("Fixture Person 01").results[0].id,
        930001
    );
});

test("Search multi merges media types", () => {
    const result = c.searchMulti("тестов");

    assert.equal(result.total_results, 67);
    assert.equal(result.total_pages, 4);

    const rows = [];

    for (let page = 1; page <= result.total_pages; page++) {
        rows.push(...c.searchMulti("тестов", {page}).results);
    }

    assert.equal(rows.length, 67);

    assert.equal(
        new Set(rows.map(x => x.media_type + ":" + x.id)).size,
        67
    );

    assert.deepEqual(
        [...new Set(rows.map(x => x.media_type))].sort(),
        ["movie", "person", "tv"]
    );
});

test("Search empty and unknown queries", () => {
    for (const method of [...Object.values(methods), "searchMulti"]) {
        for (const query of ["", "   ", "zz-no-fixture-match-zz"]) {
            assert.deepEqual(c[method](query), {
                page: 1,
                results: [],
                total_pages: 0,
                total_results: 0
            });
        }
    }
});

test("Search adult and missing safety fields", () => {
    const cases = [
        ["searchMovie", "Restricted Frontier", 910018],
        ["searchTv", "Restricted Investigation", 920018],
        ["searchPerson", "Fixture Person 24", 930024]
    ];

    for (const [method, query, id] of cases) {
        assert.equal(c[method](query).total_results, 0);

        for (const include_adult of [true, "true"]) {
            assert.equal(
                c[method](query, {include_adult}).results[0].id,
                id
            );
        }
    }

    for (const [method, query] of [
        ["searchMovie", "Unknown Safety"],
        ["searchTv", "Unknown Safety Series"],
        ["searchPerson", "Fixture Person 19"]
    ]) {
        assert.equal(
            c[method](query, {include_adult: true}).total_results,
            0
        );
    }
});

test("Search year filters", () => {
    assert.equal(
        c.searchMovie("Italian Frontier", {
            primary_release_year: "1968"
        }).results[0].id,
        910001
    );

    assert.equal(
        c.searchMovie("Italian Frontier", {
            year: 2000
        }).total_results,
        0
    );

    assert.equal(
        c.searchTv("Italian Investigation", {
            first_air_date_year: 2021
        }).results[0].id,
        920001
    );
});

test("Search pagination and deterministic ordering", () => {
    const query = "Fixture Person";

    const first = c.searchPerson(query);
    const second = c.searchPerson(query, {page: "2"});
    const third = c.searchPerson(query, {page: 3});

    assert.equal(first.total_results, 38);
    assert.equal(first.total_pages, 2);

    assert.equal(first.results.length, 20);
    assert.equal(second.results.length, 18);
    assert.equal(third.results.length, 0);

    const all = [...first.results, ...second.results];

    assert.equal(new Set(all.map(x => x.id)).size, 38);

    for (let i = 1; i < all.length; i++) {
        assert.ok(all[i-1].popularity >= all[i].popularity);
    }

    assert.deepEqual(c.searchPerson(query), first);
});

test("Search argument validation", () => {
    for (const method of [...Object.values(methods), "searchMulti"]) {
        for (const query of [undefined, null, 123, {}, []]) {
            assert.throws(() => c[method](query), TypeError);
        }

        for (const options of [
            null, [], 1, "ru-RU", {unknown: true},
            {include_adult: 1}
        ]) {
            assert.throws(
                () => c[method]("test", options),
                TypeError
            );
        }

        for (const page of [0, -1, 501, 1.5, "x", null]) {
            assert.throws(
                () => c[method]("test", {page}),
                RangeError
            );
        }

        assert.throws(
            () => c[method]("test", {language: "de-DE"}),
            RangeError
        );
    }
});

test("Search locale normalization and response isolation", () => {
    const initial = c.searchPerson("Fixture Person 01");

    const changed = c.searchPerson("Fixture Person 01");

    changed.results[0].name = "changed";
    changed.results[0].known_for.length = 0;

    assert.deepEqual(
        c.searchPerson("Fixture Person 01"),
        initial
    );

    assert.deepEqual(
        c.searchMovie("Italian Frontier", {language: "EN-us"}),
        c.searchMovie("Italian Frontier", {language: "en-US"})
    );

    assert.equal(Object.keys(c).length, 40);
});
