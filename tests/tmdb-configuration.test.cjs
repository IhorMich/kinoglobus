
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {loadCatalog} = require("./helpers/tmdb-mock.cjs");

const c = loadCatalog();
const providers = c.getDataset("providers");

for (const type of ["movie", "tv"]) {
    test(`Global providers ${type}`, () => {
        const expected = providers.providers
            .filter(row => row.mediaTypes.includes(type))
            .map(row => row.details)
            .sort((a,b) =>
                a.display_priority - b.display_priority ||
                a.provider_id - b.provider_id
            );

        assert.deepEqual(
            c.getWatchProviders(type).results,
            expected
        );

        assert.equal(expected.length, 25);
    });

    for (const region of providers.regions) {
        const code = region.iso_3166_1;

        test(`Regional providers ${type} ${code}`, () => {
            const expected = providers.providers
                .filter(row =>
                    row.mediaTypes.includes(type) &&
                    row.regions.includes(code)
                )
                .map(row => ({
                    ...row.details,
                    display_priority:
                        row.details.display_priorities[code] ??
                        row.details.display_priority
                }))
                .sort((a,b) =>
                    a.display_priority - b.display_priority ||
                    a.provider_id - b.provider_id
                );

            const actual = c.getWatchProviders(type, {
                watch_region: code
            }).results;

            assert.deepEqual(actual, expected);

            assert.equal(
                new Set(actual.map(x => x.provider_id)).size,
                actual.length
            );
        });
    }
}

test("Provider variants and missing logos", () => {
    const pl = c.getWatchProviders("tv", {
        watch_region: "PL"
    }).results;

    const us = c.getWatchProviders("tv", {
        watch_region: "US"
    }).results;

    assert.ok(!pl.some(x => x.provider_id === 283));
    assert.ok(us.some(x => x.provider_id === 283));

    assert.ok(pl.some(x => x.provider_id === 1899));
    assert.ok(pl.some(x => x.provider_id === 940007));

    assert.equal(
        pl.find(x => x.provider_id === 940014).logo_path,
        null
    );

    assert.ok(us.some(x => x.provider_id === 8));
    assert.ok(us.some(x => x.provider_id === 940005));
});

test("Watch regions exact fixture membership", () => {
    assert.deepEqual(
        c.getWatchRegions(),
        {results: providers.regions}
    );

    assert.equal(c.getWatchRegions().results.length, 15);
});

for (const language of ["ru-RU", "en-US"]) {
    test(`Countries ${language}`, () => {
        const rows = c.getCountries({language});

        assert.equal(rows.length, 249);
        assert.equal(
            new Set(rows.map(x => x.iso_3166_1)).size,
            249
        );

        for (const type of ["movie", "tv"]) {
            for (const row of c.getEntities(type)) {
                for (const code of row.originCountries) {
                    assert.ok(rows.some(x => x.iso_3166_1 === code));
                }
            }
        }

        assert.equal(
            rows.find(x => x.iso_3166_1 === "IT").native_name,
            language === "ru-RU" ? "Италия" : "Italy"
        );
    });

    for (const [type, ids] of [
        ["movie", [
            28,12,16,35,80,99,18,10751,14,36,
            27,10402,9648,10749,878,10770,53,10752,37
        ]],
        ["tv", [
            10759,16,35,80,99,18,10751,10762,
            9648,10763,10764,10765,10766,10767,10768,37
        ]]
    ]) {
        test(`Genres ${type} ${language}`, () => {
            const rows = c.getGenres(type, {language}).genres;

            assert.deepEqual(rows.map(x => x.id), ids);
            assert.ok(rows.every(x => x.name.length > 0));

            for (const row of c.getEntities(type)) {
                for (const genre of row.details.genres) {
                    assert.ok(rows.some(x => x.id === genre.id));
                }
            }

            assert.equal(
                rows.find(x => x.id === 18).name,
                language === "ru-RU" ? "драма" : "Drama"
            );
        });
    }
}

test("Languages include all fixture languages", () => {
    const rows = c.getLanguages();

    assert.ok(rows.length >= 180);

    assert.equal(
        new Set(rows.map(x => x.iso_639_1)).size,
        rows.length
    );

    for (const code of [
        "ru","en","uk","pl","it","de","fr","ja","ko","zh","es"
    ]) {
        assert.ok(rows.some(x => x.iso_639_1 === code));
    }

    for (const type of ["movie", "tv"]) {
        for (const row of c.getEntities(type)) {
            assert.ok(rows.some(x =>
                x.iso_639_1 === row.list.original_language
            ));

            for (const language of row.details.spoken_languages || []) {
                assert.ok(rows.some(x =>
                    x.iso_639_1 === language.iso_639_1
                ));
            }
        }
    }

    assert.equal(
        rows.find(x => x.iso_639_1 === "en").english_name,
        "English"
    );
});

test("Image configuration", () => {
    const config = c.getConfiguration();
    const images = config.images;

    assert.equal(
        images.secure_base_url,
        "https://image.tmdb.org/t/p/"
    );

    assert.deepEqual(images.poster_sizes, [
        "w92","w154","w185","w342","w500","w780","original"
    ]);

    for (const key of [
        "poster_sizes","backdrop_sizes","profile_sizes",
        "logo_sizes","still_sizes"
    ]) {
        assert.ok(Array.isArray(images[key]));
        assert.ok(images[key].includes("original"));

        assert.equal(
            new Set(images[key]).size,
            images[key].length
        );
    }

    assert.ok(images.logo_sizes.includes("w185"));
    assert.ok(Array.isArray(config.change_keys));
});

test("Reference defaults and normalization", () => {
    assert.deepEqual(
        c.getGenres("movie"),
        c.getGenres("movie", {language: "ru-RU"})
    );

    assert.deepEqual(
        c.getCountries({language: "en-us"}),
        c.getCountries({language: "en-US"})
    );

    assert.deepEqual(
        c.getWatchProviders("tv", {watch_region: "pl"}),
        c.getWatchProviders("tv", {watch_region: "PL"})
    );
});

test("Reference argument validation", () => {
    const calls = [
        o => c.getWatchProviders("tv", o),
        o => c.getWatchRegions(o),
        o => c.getCountries(o),
        o => c.getGenres("movie", o),
        o => c.getLanguages(o)
    ];

    for (const call of calls) {
        for (const options of [
            null, [], 123, {unknown: true}, {page: 1}
        ]) {
            assert.throws(() => call(options), TypeError);
        }

        assert.throws(
            () => call({language: "de-DE"}),
            RangeError
        );
    }

    assert.throws(
        () => c.getWatchProviders("person"),
        RangeError
    );

    assert.throws(
        () => c.getGenres("person"),
        RangeError
    );

    assert.throws(
        () => c.getWatchProviders("tv", {watch_region: "ZZ"}),
        RangeError
    );

    assert.throws(
        () => c.getWatchProviders("tv", {watch_region: 123}),
        TypeError
    );
});

test("Reference response isolation", () => {
    const calls = [
        () => c.getWatchProviders("movie"),
        () => c.getWatchRegions(),
        () => c.getCountries(),
        () => c.getGenres("tv"),
        () => c.getLanguages(),
        () => c.getConfiguration()
    ];

    for (const call of calls) {
        const expected = call();
        const changed = call();

        if (Array.isArray(changed)) {
            changed[0].english_name = "changed";
            changed.length = 0;
        } else if (changed.results) {
            changed.results[0].name = "changed";
            changed.results.length = 0;
        } else if (changed.genres) {
            changed.genres[0].name = "changed";
            changed.genres.length = 0;
        } else {
            changed.images.poster_sizes.length = 0;
        }

        assert.deepEqual(call(), expected);
    }
});
