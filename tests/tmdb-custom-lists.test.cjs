
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {loadCatalog} = require("./helpers/tmdb-mock.cjs");

const c = loadCatalog();
const fixtures = c.getDataset("lists");

const cases = [
    [101353, 24, [20, 4]],
    [950001, 32, [20, 12]],
    [950002, 0, []],
    [950003, 4, [4]],
    [950004, 6, [6]],
    [950005, 5, [5]]
];

for (const [id, total, sizes] of cases) {
    for (const language of ["ru-RU", "en-US"]) {
        test(`Custom list ${id} ${language}`, () => {
            const fixture = fixtures.lists.find(
                row => row.id === id
            );

            const all = [];
            const pages = sizes.length;

            for (
                let page = 1;
                page <= Math.max(1, pages);
                page++
            ) {
                const response = c.getList(id, {
                    language, page
                });

                assert.equal(response.id, id);
                assert.equal(response.name, fixture.name);
                assert.equal(
                    response.description,
                    fixture.description
                );

                assert.equal(response.page, page);
                assert.equal(response.item_count, total);
                assert.equal(response.total_results, total);
                assert.equal(response.total_pages, pages);

                assert.equal(
                    response.items.length,
                    sizes[page - 1] ?? 0
                );

                assert.equal(
                    Object.hasOwn(response, "results"),
                    false
                );

                all.push(...response.items);
            }

            assert.equal(all.length, total);

            assert.deepEqual(
                all.map(x => [x.media_type, x.id]),
                fixture.items.map(x => [
                    x.media_type, x.id
                ])
            );

            for (const item of all) {
                const media = c.getEntity(
                    item.media_type, item.id
                );

                const key = item.media_type === "movie"
                    ? "title"
                    : "name";

                assert.equal(
                    item[key],
                    media.localized[language][key]
                );

                assert.equal(
                    item.adult,
                    media.list.adult
                );

                assert.equal(
                    Object.hasOwn(item, "adult"),
                    Object.hasOwn(media.list, "adult")
                );

                for (const field of [
                    "poster_path",
                    "backdrop_path",
                    "vote_average",
                    "vote_count",
                    "popularity",
                    "genre_ids"
                ]) {
                    const localized = media.localized[language];

                    const expected = Object.hasOwn(localized, field)
                        ? localized[field]
                        : media.list[field];

                    assert.deepEqual(
                        item[field],
                        expected,
                        `${item.media_type}:${item.id}:${language}:${field}`
                    );
                }
            }

            const outside = c.getList(id, {
                language,
                page: Math.max(1, pages) + 1
            });

            assert.deepEqual(outside.items, []);
            assert.equal(outside.total_results, total);
            assert.equal(outside.total_pages, pages);
        });
    }
}

test("LIST-04 preserves raw duplicates", () => {
    const rows = c.getList(950003).items;

    assert.deepEqual(
        rows.map(x => x.id),
        [910001, 910002, 910001, 910003]
    );

    assert.equal(rows.length, 4);
    assert.equal(new Set(rows.map(x => x.id)).size, 3);

    assert.notEqual(rows[0], rows[2]);
});

test("LIST-05 mixed media and raw TV ids", () => {
    const rows = c.getList(950004).items;

    assert.deepEqual(
        rows.filter(x => x.media_type === "movie")
            .map(x => x.id),
        [910001, 910002, 910003]
    );

    assert.deepEqual(
        rows.filter(x => x.media_type === "tv")
            .map(x => x.id),
        [920001, 920002, 920003]
    );
});

test("Unsafe list preserves raw safety fields", () => {
    const rows = c.getList(950005).items;

    assert.equal(rows.length, 5);

    assert.equal(
        rows.find(x => x.id === 910018).adult,
        true
    );

    const unknown = rows.find(x => x.id === 910019);

    assert.ok(unknown);

    assert.equal(
        Object.hasOwn(unknown, "adult"),
        false
    );
});

test("LIST-06 unknown list at mock layer", () => {
    assert.equal(c.getList(959999), null);

    assert.equal(
        c.getList(959999, {
            language: "en-US", page: 2
        }),
        null
    );
});

test("Local groups are not public list endpoints", () => {
    for (const group of fixtures.localGroups) {
        if (Number.isSafeInteger(group.id)) {
            assert.equal(c.getList(group.id), null);
        } else {
            assert.throws(
                () => c.getList(group.id),
                TypeError
            );
        }
    }
});

test("Custom list validation and normalization", () => {
    for (const id of [
        undefined, null, "101353", 0,
        -1, 1.5, NaN, Infinity, {}
    ]) {
        assert.throws(
            () => c.getList(id),
            TypeError
        );
    }

    for (const options of [
        null, [], 123, {unknown: true},
        {include_adult: false}
    ]) {
        assert.throws(
            () => c.getList(101353, options),
            TypeError
        );
    }

    for (const page of [
        0, -1, 501, 1.5, null, "x"
    ]) {
        assert.throws(
            () => c.getList(101353, {page}),
            RangeError
        );
    }

    assert.throws(
        () => c.getList(101353, {
            language: "de-DE"
        }),
        RangeError
    );

    assert.deepEqual(
        c.getList(101353),
        c.getList(101353, {
            language: "ru-RU", page: 1
        })
    );

    assert.deepEqual(
        c.getList(101353, {
            language: "EN-us", page: "2"
        }),
        c.getList(101353, {
            language: "en-US", page: 2
        })
    );

    const last = c.getList(101353, {page: 500});

    assert.equal(last.page, 500);
    assert.equal(last.total_results, 24);
    assert.equal(last.total_pages, 2);
    assert.deepEqual(last.items, []);
});

test("Custom list response isolation", () => {
    const expected = c.getList(950003);
    const changed = c.getList(950003);

    changed.items[0].id = -1;

    assert.equal(changed.items[2].id, 910001);

    changed.items.length = 0;
    changed.name = "changed";

    assert.deepEqual(
        c.getList(950003),
        expected
    );
});
