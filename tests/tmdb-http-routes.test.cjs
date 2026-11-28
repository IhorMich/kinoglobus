"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {loadCatalog} = require("./helpers/tmdb-mock.cjs");

const {
    ORIGIN,
    API_KEY
} = require("./helpers/tmdb-http-mock.cjs");

const {
    createCatalogHttpMock
} = require("./helpers/tmdb-http-routes.cjs");

const catalog = loadCatalog();
const http = createCatalogHttpMock(catalog);

async function request(path, options = {}) {
    const query = new URLSearchParams({
        api_key: API_KEY,
        ...options
    });

    return http.dispatch({
        url: ORIGIN + "/3/" + path + "?" + query
    });
}

function wire(value) {
    return JSON.parse(JSON.stringify(value));
}

function verify(name, path, options, expected) {
    test(name, async () => {
        const result = await request(path, options);

        assert.equal(
            result.status,
            200,
            result.body
        );

        assert.deepEqual(
            JSON.parse(result.body),
            wire(expected())
        );
    });
}

for (const language of ["ru-RU", "en-US"]) {
    const options = {language};

    for (const type of ["movie", "tv"]) {
        verify(
            `Discover ${type} ${language}`,
            `discover/${type}`,
            options,
            () => {
                const rows = catalog.filterDiscover(type);
                const size = catalog.getManifest().defaultPageSize;

                const results = rows.slice(0, size).map(row => {
                    const expected = structuredClone(row.list);
                    const translation = row.localized[language];

                    for (const field of [
                        type === "movie" ? "title" : "name",
                        "overview",
                        "poster_path",
                        "backdrop_path"
                    ]) {
                        if (Object.hasOwn(translation, field)) {
                            expected[field] = translation[field];
                        }
                    }

                    return expected;
                });

                return {
                    page: 1,
                    results,
                    total_pages: Math.ceil(rows.length / size),
                    total_results: rows.length
                };
            }
        );

        const mediaId = type === "movie" ? 910001 : 920001;

        verify(
            `Details ${type} ${language}`,
            `${type}/${mediaId}`,
            options,
            () => catalog.getDetails(type, mediaId, options)
        );

        const append = {
            language,
            append_to_response: "credits,translations,images,videos"
        };

        verify(
            `Append ${type} ${language}`,
            `${type}/${mediaId}`,
            append,
            () => catalog.getDetails(type, mediaId, append)
        );

        verify(
            `Top rated ${type} ${language}`,
            `${type}/top_rated`,
            options,
            () => catalog.getTopRated(type, options)
        );

        verify(
            `Genres ${type} ${language}`,
            `genre/${type}/list`,
            options,
            () => catalog.getGenres(type, options)
        );

        const providerOptions = {
            language,
            watch_region: "PL"
        };

        verify(
            `Providers ${type} ${language}`,
            `watch/providers/${type}`,
            providerOptions,
            () => catalog.getWatchProviders(type, providerOptions)
        );

        const blocks = type === "movie"
            ? [
                "credits", "translations", "images",
                "videos", "keywords", "release_dates"
            ]
            : [
                "credits", "aggregate_credits",
                "translations", "images", "videos",
                "keywords", "content_ratings"
            ];

        for (const block of blocks) {
            verify(
                `Separate ${type}/${block} ${language}`,
                `${type}/${mediaId}/${block}`,
                options,
                () => {
                    const value = catalog.getDetails(
                        type,
                        mediaId,
                        {
                            language,
                            append_to_response: block
                        }
                    )[block];

                    return Array.isArray(value)
                        ? value
                        : {id: mediaId, ...value};
                }
            );
        }
    }

    for (const [type, method, query] of [
        ["movie", "searchMovie", "Italian Frontier"],
        ["tv", "searchTv", "Italian Investigation"],
        ["person", "searchPerson", "Fixture Person"],
        ["multi", "searchMulti", "тестов"]
    ]) {
        verify(
            `Search ${type} ${language}`,
            `search/${type}`,
            {language, query, page: "1"},
            () => catalog[method](query, {language, page: "1"})
        );
    }

    for (const type of ["movie", "tv", "person"]) {
        verify(
            `Popular ${type} ${language}`,
            `${type}/popular`,
            options,
            () => catalog.getPopular(type, options)
        );
    }

    for (const type of ["movie", "tv", "person", "all"]) {
        for (const window of ["day", "week"]) {
            verify(
                `Trending ${type}/${window} ${language}`,
                `trending/${type}/${window}`,
                options,
                () => catalog.getTrending(type, window, options)
            );
        }
    }

    for (const [path, method] of [
        ["movie/now_playing", "getNowPlaying"],
        ["movie/upcoming", "getUpcoming"],
        ["tv/on_the_air", "getOnTheAir"],
        ["tv/airing_today", "getAiringToday"]
    ]) {
        verify(
            `${path} ${language}`,
            path,
            options,
            () => catalog[method](options)
        );
    }

    verify(
        `Person details ${language}`,
        "person/930001",
        options,
        () => catalog.getPersonDetails(930001, options)
    );

    for (const [path, method] of [
        ["movie_credits", "getPersonMovieCredits"],
        ["tv_credits", "getPersonTvCredits"],
        ["combined_credits", "getPersonCombinedCredits"]
    ]) {
        verify(
            `Person ${path} ${language}`,
            `person/930001/${path}`,
            options,
            () => catalog[method](930001, options)
        );
    }

    for (const page of ["1", "2"]) {
        verify(
            `Custom list page ${page} ${language}`,
            "list/101353",
            {language, page},
            () => catalog.getList(101353, {language, page})
        );
    }

    verify(
        `Countries ${language}`,
        "configuration/countries",
        options,
        () => catalog.getCountries(options)
    );

    verify(
        `Languages ${language}`,
        "configuration/languages",
        options,
        () => catalog.getLanguages(options)
    );

    verify(
        `Watch regions ${language}`,
        "watch/providers/regions",
        options,
        () => catalog.getWatchRegions(options)
    );

    verify(
        `Season details ${language}`,
        "tv/920021/season/1",
        options,
        () => catalog.getSeasonDetails(920021, 1, options)
    );

    verify(
        `Episode details ${language}`,
        "tv/920021/season/1/episode/3",
        options,
        () => catalog.getEpisodeDetails(920021, 1, 3, options)
    );

    verify(
        `Episode credits ${language}`,
        "tv/920021/season/1/episode/3/credits",
        options,
        () => catalog.getEpisodeCredits(920021, 1, 3, options)
    );
}

verify(
    "Image configuration",
    "configuration",
    {},
    () => catalog.getConfiguration()
);

for (const path of [
    "movie/999999999",
    "tv/999999999",
    "person/999999999",
    "list/959999",
    "tv/920021/season/9999",
    "tv/920021/season/1/episode/9999",
    "unknown_endpoint",
    "movie/910001/unknown_block"
]) {
    test(`Missing HTTP resource: ${path}`, async () => {
        const result = await request(path);
        assert.equal(result.status, 404, result.body);
    });
}

for (const [path, options] of [
    ["search/movie", {}],
    ["search/movie", {query: "test", page: "0"}],
    ["movie/910001", {language: "de-DE"}],
    ["movie/910001", {append_to_response: "unknown"}],
    ["movie/910001/videos", {append_to_response: "credits"}],
    ["watch/providers/movie", {watch_region: "ZZ"}],
    ["configuration", {unexpected: "true"}]
]) {
    test(`Invalid HTTP parameters: ${path}`, async () => {
        const result = await request(path, options);
        assert.equal(result.status, 400, result.body);
    });
}

test("HTTP default localization", async () => {
    const result = await request("movie/910001");

    assert.equal(result.status, 200);

    assert.deepEqual(
        JSON.parse(result.body),
        wire(catalog.getDetails("movie", 910001))
    );
});

test("HTTP route response isolation", async () => {
    const first = await request("movie/910001");
    const original = first.body;

    first.body = "{}";

    const second = await request("movie/910001");

    assert.equal(second.body, original);
});


// Discover transport-specific acceptance.

for (const type of ["movie", "tv"]) {
    test(`Discover ${type} complete pagination`, async () => {
        const expected = catalog.filterDiscover(type)
            .map(row => row.id);

        const size = catalog.getManifest().defaultPageSize;
        const pages = Math.ceil(expected.length / size);
        const actual = [];

        for (let page = 1; page <= pages; page++) {
            const response = await request(
                `discover/${type}`,
                {page: String(page)}
            );

            assert.equal(response.status, 200, response.body);

            const body = JSON.parse(response.body);

            assert.equal(body.page, page);
            assert.equal(body.total_results, expected.length);
            assert.equal(body.total_pages, pages);

            assert.equal(
                body.results.length,
                Math.min(size, expected.length - (page - 1) * size)
            );

            actual.push(...body.results.map(item => item.id));
        }

        assert.deepEqual(actual, expected);
        assert.equal(new Set(actual).size, actual.length);

        const outside = await request(
            `discover/${type}`,
            {page: String(pages + 1)}
        );

        assert.equal(outside.status, 200);

        const body = JSON.parse(outside.body);

        assert.deepEqual(body.results, []);
        assert.equal(body.total_results, expected.length);
        assert.equal(body.total_pages, pages);
    });

    test(`Discover ${type} localized fixture fields`, async () => {
        const id = type === "movie" ? 910001 : 920001;
        const field = type === "movie" ? "title" : "name";
        const row = catalog.getEntity(type, id);

        const filters = {
            with_origin_country: "IT",
            with_original_language: "it"
        };

        for (const language of ["ru-RU", "en-US"]) {
            const response = await request(
                `discover/${type}`,
                {...filters, language}
            );

            assert.equal(response.status, 200, response.body);

            const body = JSON.parse(response.body);

            const item = body.results.find(x => x.id === id);

            assert.ok(item, "Italian fixture missing");

            assert.equal(
                item[field],
                row.localized[language][field]
            );

            assert.equal(
                item.poster_path,
                row.localized[language].poster_path ??
                    row.list.poster_path
            );

            assert.equal(
                item.original_language,
                row.list.original_language
            );

            assert.equal(item.adult, row.list.adult);

            assert.equal(
                body.total_results,
                catalog.filterDiscover(type, filters).length
            );
        }
    });

    test(`Discover ${type} empty result`, async () => {
        const response = await request(
            `discover/${type}`,
            {with_genres: "999999999"}
        );

        assert.equal(response.status, 200, response.body);

        assert.deepEqual(JSON.parse(response.body), {
            page: 1,
            results: [],
            total_pages: 0,
            total_results: 0
        });
    });

    test(`Discover ${type} invalid transport parameters`, async () => {
        for (const options of [
            {language: "de-DE"},
            {language: ""},
            {page: "0"},
            {page: "501"},
            {page: "-1"},
            {page: "1.5"},
            {page: "abc"},
            {page: ""},
            {include_adult: "invalid"},
            {unknown_parameter: "true"},
            {"vote_average.gte": "11"}
        ]) {
            const response = await request(
                `discover/${type}`,
                options
            );

            assert.equal(
                response.status,
                400,
                JSON.stringify(options) + ": " + response.body
            );
        }
    });

    test(`Discover ${type} default locale and page`, async () => {
        const implicit = await request(`discover/${type}`);

        const explicit = await request(
            `discover/${type}`,
            {language: "ru-RU", page: "1"}
        );

        const normalized = await request(
            `discover/${type}`,
            {language: "RU-ru", page: "01"}
        );

        assert.equal(implicit.status, 200);
        assert.equal(explicit.status, 200);
        assert.equal(normalized.status, 200);

        assert.deepEqual(
            JSON.parse(implicit.body),
            JSON.parse(explicit.body)
        );

        assert.deepEqual(
            JSON.parse(normalized.body),
            JSON.parse(explicit.body)
        );
    });
}

test("Discover preserves unexpected internal failure as 500", async () => {
    const broken = createCatalogHttpMock({
        ...catalog,
        filterDiscover() {
            throw new Error("Unexpected internal failure");
        }
    });

    const response = await broken.dispatch({
        url: ORIGIN + "/3/discover/movie?api_key=" + API_KEY
    });

    assert.equal(response.status, 500);
});


// Discover sorting: application compatibility.

for (const type of ["movie", "tv"]) {
    const modes = [
        "popularity.desc",
        "vote_average.desc",
        "vote_average.asc",
        "vote_count.desc"
    ];

    if (type === "tv") {
        modes.push("first_air_date.desc");
    }

    for (const mode of modes) {
        test(`Discover ${type} sorting ${mode}`, async () => {
            const [field, direction] = mode.split(".");
            const rows = catalog.filterDiscover(type);
            const size = catalog.getManifest().defaultPageSize;
            const pages = Math.ceil(rows.length / size);
            const actual = [];

            for (let page = 1; page <= pages; page++) {
                const response = await request(
                    `discover/${type}`,
                    {
                        sort_by: mode,
                        page: String(page)
                    }
                );

                assert.equal(
                    response.status,
                    200,
                    response.body
                );

                const body = JSON.parse(response.body);

                assert.equal(body.page, page);
                assert.equal(body.total_results, rows.length);
                assert.equal(body.total_pages, pages);

                assert.equal(
                    body.results.length,
                    Math.min(
                        size,
                        rows.length - (page - 1) * size
                    )
                );

                actual.push(...body.results);
            }

            assert.equal(actual.length, rows.length);

            assert.deepEqual(
                actual.map(x => x.id).sort((a,b) => a-b),
                rows.map(x => x.id).sort((a,b) => a-b)
            );

            const isValid = value =>
                field === "first_air_date"
                    ? typeof value === "string" &&
                        /^\d{4}-\d{2}-\d{2}$/.test(value)
                    : typeof value === "number" &&
                        Number.isFinite(value);

            for (let i = 1; i < actual.length; i++) {
                const previous = actual[i-1];
                const current = actual[i];

                const a = previous[field];
                const b = current[field];

                if (!isValid(a)) {
                    assert.equal(isValid(b), false);
                    assert.ok(previous.id < current.id);
                    continue;
                }

                if (!isValid(b)) continue;

                if (a === b) {
                    assert.ok(previous.id < current.id);
                } else if (direction === "desc") {
                    assert.ok(a > b, `${a} > ${b}`);
                } else {
                    assert.ok(a < b, `${a} < ${b}`);
                }
            }

            const again = await request(
                `discover/${type}`,
                {sort_by: mode, page: "1"}
            );

            assert.equal(again.status, 200);

            assert.deepEqual(
                JSON.parse(again.body).results,
                actual.slice(0, size)
            );
        });
    }

    test(`Discover ${type} sorting with filters and locale`, async () => {
        const filters = {
            with_origin_country: "IT",
            with_original_language: "it"
        };

        const expected = catalog.filterDiscover(type, filters);

        const size = catalog.getManifest().defaultPageSize;
        const pages = Math.ceil(expected.length / size);

        const ids = {};

        for (const language of ["ru-RU", "en-US"]) {
            const items = [];

            for (let page = 1; page <= pages; page++) {
                const response = await request(
                    `discover/${type}`,
                    {
                        ...filters,
                        language,
                        sort_by: "vote_average.desc",
                        page: String(page)
                    }
                );

                assert.equal(
                    response.status,
                    200,
                    response.body
                );

                const body = JSON.parse(response.body);

                assert.equal(
                    body.total_results,
                    expected.length
                );

                items.push(...body.results);
            }

            assert.deepEqual(
                items.map(x => x.id).sort((a,b) => a-b),
                expected.map(x => x.id).sort((a,b) => a-b)
            );

            for (let i = 1; i < items.length; i++) {
                assert.ok(
                    items[i-1].vote_average >=
                    items[i].vote_average
                );
            }

            ids[language] = items.map(x => x.id);

            for (const item of items) {
                const row = catalog.getEntity(type, item.id);
                const field = type === "movie" ? "title" : "name";

                const localized = row.localized[language];

                assert.equal(
                    item[field],
                    Object.hasOwn(localized, field)
                        ? localized[field]
                        : row.list[field]
                );
            }
        }

        assert.deepEqual(ids["ru-RU"], ids["en-US"]);
    });

    test(`Discover ${type} rejects invalid sorting`, async () => {
        const invalid = [
            "",
            "unknown.desc",
            "vote_average.invalid",
            "popularity.desc,vote_count.desc",
            "__proto__"
        ];

        if (type === "movie") {
            invalid.push("first_air_date.desc");
        }

        for (const sort_by of invalid) {
            const response = await request(
                `discover/${type}`,
                {sort_by}
            );

            assert.equal(
                response.status,
                400,
                `${sort_by}: ${response.body}`
            );
        }
    });
}


// Additional HTTP contracts.

for (const [type, mediaId] of [
    ["movie", 910001],
    ["tv", 920001]
]) {
    test(`${type} video language selection`, async () => {
        const source = catalog.getDetails(type, mediaId, {
            append_to_response: "videos"
        }).videos.results;

        for (const languages of [
            "ru", "en", "null", "ru,en,null"
        ]) {
            const response = await request(
                `${type}/${mediaId}/videos`,
                {include_video_language: languages}
            );

            assert.equal(response.status, 200, response.body);

            const allowed = languages.split(",").map(
                x => x === "null" ? null : x
            );

            assert.deepEqual(JSON.parse(response.body), {
                id: mediaId,
                results: source.filter(
                    x => allowed.includes(x.iso_639_1)
                )
            });
        }
    });

    test(`${type} image language selection`, async () => {
        const source = catalog.getDetails(type, mediaId, {
            append_to_response: "images"
        }).images;

        for (const languages of [
            "ru", "en", "null", "ru,en,null"
        ]) {
            const allowed = languages.split(",").map(
                x => x === "null" ? null : x
            );

            const response = await request(
                `${type}/${mediaId}/images`,
                {include_image_language: languages}
            );

            assert.equal(response.status, 200, response.body);

            const expected = {id: mediaId};

            for (const key of ["posters", "backdrops", "logos"]) {
                expected[key] = source[key].filter(
                    x => allowed.includes(x.iso_639_1)
                );
            }

            assert.deepEqual(
                JSON.parse(response.body),
                expected
            );
        }
    });

    test(`${type} append asset languages`, async () => {
        const response = await request(
            `${type}/${mediaId}`,
            {
                language: "en-US",
                append_to_response: "images,videos,credits",
                include_image_language: "null",
                include_video_language: "en"
            }
        );

        assert.equal(response.status, 200, response.body);

        const expected = catalog.getDetails(type, mediaId, {
            language: "en-US",
            append_to_response: "images,videos,credits"
        });

        for (const key of ["posters", "backdrops", "logos"]) {
            expected.images[key] = expected.images[key].filter(
                x => x.iso_639_1 === null
            );
        }

        expected.videos.results = expected.videos.results.filter(
            x => x.iso_639_1 === "en"
        );

        assert.deepEqual(
            JSON.parse(response.body),
            wire(expected)
        );
    });

    test(`${type} invalid asset languages`, async () => {
        for (const value of ["", "ru,,en", "invalid", "ru-RU"]) {
            for (const [block, parameter] of [
                ["images", "include_image_language"],
                ["videos", "include_video_language"]
            ]) {
                const response = await request(
                    `${type}/${mediaId}/${block}`,
                    {[parameter]: value}
                );

                assert.equal(response.status, 400, response.body);
            }
        }
    });

    verify(
        `${type} external identifiers`,
        `${type}/${mediaId}/external_ids`,
        {},
        () => ({
            id: mediaId,
            ...catalog.getEntity(type, mediaId).details.external_ids
        })
    );
}

verify(
    "Person profile images",
    "person/930001/images",
    {},
    () => ({
        id: 930001,
        ...catalog.getEntity("person", 930001).images
    })
);

for (const language of ["ru-RU", "en-US"]) {
    verify(
        `Person append combined credits ${language}`,
        "person/930001",
        {
            language,
            append_to_response: "combined_credits"
        },
        () => {
            const details =
                catalog.getPersonDetails(930001, {language});

            const credits =
                catalog.getPersonCombinedCredits(930001, {language});

            delete credits.id;

            return {...details, combined_credits: credits};
        }
    );

    verify(
        `Episode append credits ${language}`,
        "tv/920021/season/1/episode/3",
        {
            language,
            append_to_response: "credits"
        },
        () => catalog.getEpisodeDetails(
            920021, 1, 3, {language}
        )
    );
}

for (const [path, expected] of [
    [
        "watch/providers/movie",
        () => catalog.getWatchProviders("movie")
    ],
    [
        "watch/providers/tv",
        () => catalog.getWatchProviders("tv")
    ],
    [
        "watch/providers/regions",
        () => catalog.getWatchRegions()
    ]
]) {
    test(`${path} include_adult compatibility`, async () => {
        for (const include_adult of ["false", "true"]) {
            const response = await request(path, {include_adult});

            assert.equal(response.status, 200, response.body);

            assert.deepEqual(
                JSON.parse(response.body),
                wire(expected())
            );
        }

        const invalid = await request(
            path,
            {include_adult: "invalid"}
        );

        assert.equal(invalid.status, 400);
    });
}

for (const [type, mediaId, expected] of [
    ["movie", 910001, {
        PL: {
            flatrate: [8, 9],
            free: [940010],
            ads: [940010],
            rent: [9],
            buy: [9]
        },
        US: {
            flatrate: [283],
            rent: [9],
            buy: [9]
        }
    }],
    ["movie", 910002, {PL: {rent: [9], buy: [9]}}],
    ["movie", 910003, {PL: {free: [940010]}}],
    ["movie", 910004, {US: {flatrate: [283]}}],
    ["movie", 910005, {}],
    ["tv", 920001, null]
]) {
    test(`${type}/${mediaId} streaming availability`, async () => {
        const response = await request(
            `${type}/${mediaId}/watch/providers`
        );

        assert.equal(response.status, 200, response.body);

        const body = JSON.parse(response.body);

        assert.equal(body.id, mediaId);

        const actual = {};

        for (const [region, groups] of Object.entries(body.results)) {
            actual[region] = {};

            for (const [kind, items] of Object.entries(groups)) {
                actual[region][kind] =
                    items.map(x => x.provider_id);

                for (const item of items) {
                    const provider = catalog.getDataset("providers")
                        .providers.find(
                            x => x.details.provider_id === item.provider_id
                        ).details;

                    assert.equal(
                        item.provider_name,
                        provider.provider_name
                    );

                    assert.equal(item.logo_path, provider.logo_path);

                    assert.equal(
                        item.display_priority,
                        provider.display_priorities[region] ??
                        provider.display_priority
                    );
                }
            }
        }

        const fixture = catalog.getDataset("providers")
            .availability.find(
                x => x.mediaType === type && x.mediaId === mediaId
            );

        assert.deepEqual(actual, expected ?? fixture.regions);
    });
}

test("Additional endpoints reject missing resources", async () => {
    for (const path of [
        "person/999999999/images",
        "movie/999999999/external_ids",
        "tv/999999999/external_ids",
        "movie/999999999/watch/providers",
        "tv/999999999/watch/providers"
    ]) {
        const response = await request(path);
        assert.equal(response.status, 404, response.body);
    }
});

test("Additional append validation", async () => {
    for (const path of [
        "person/930001",
        "tv/920021/season/1/episode/3"
    ]) {
        const response = await request(
            path,
            {append_to_response: "unknown"}
        );

        assert.equal(response.status, 400, response.body);
    }
});

test("Unsupported endpoints remain explicitly unsupported", async () => {
    for (const path of [
        "movie/910001/unsupported_block",
        "tv/920001/unsupported_block",
        "search/unsupported_endpoint"
    ]) {
        const response = await request(path);

        assert.equal(response.status, 404, response.body);
    }
});
