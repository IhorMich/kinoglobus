"use strict";

const {loadCatalog} = require("./tmdb-mock.cjs");
const {createHttpMock} = require("./tmdb-http-mock.cjs");

function createCatalogHttpMock(catalog = loadCatalog()) {
    const http = createHttpMock();

    const add = (pattern, handler) =>
        http.register(pattern, handler);

    const id = value => Number(value);

    function searchOptions(options) {
        const {query, ...rest} = options;
        return {query, rest};
    }

    // Discover: transport options are separate from filters.
    add(
        /^\/3\/discover\/(movie|tv)$/,
        ({params, options}) => {
            const type = params[0];

            const {
                language: rawLanguage = "ru-RU",
                page: rawPage = "1",
                sort_by: sortBy,
                ...filters
            } = options;

            const locales = {
                "ru-ru": "ru-RU",
                "en-us": "en-US"
            };

            const language =
                (Object.hasOwn(locales, rawLanguage.trim().toLowerCase()) ? locales[rawLanguage.trim().toLowerCase()] : undefined);

            if (!language) {
                throw new RangeError("Unsupported discover language");
            }

            const page = Number(rawPage);

            if (
                !/^\d+$/.test(rawPage) ||
                !Number.isSafeInteger(page) ||
                page < 1 || page > 500
            ) {
                throw new RangeError("Invalid discover page");
            }

            const sortFields = new Map([
                ["popularity.desc", ["popularity", -1]],
                ["vote_average.desc", ["vote_average", -1]],
                ["vote_average.asc", ["vote_average", 1]],
                ["vote_count.desc", ["vote_count", -1]]
            ]);

            if (type === "tv") {
                sortFields.set(
                    "first_air_date.desc",
                    ["first_air_date", -1]
                );
            }

            if (
                sortBy !== undefined &&
                !sortFields.has(sortBy)
            ) {
                throw new RangeError("Unsupported discover sorting");
            }

            let rows;

            try {
                rows = catalog.filterDiscover(type, filters);
            } catch (error) {
                if (
                    error instanceof Error &&
                    error.message.startsWith("TMDB fixture: ")
                ) {
                    throw new RangeError(error.message);
                }

                throw error;
            }

            const results = rows.map(row => {
                const item = structuredClone(row.list);
                const localized = row.localized?.[language];

                const fields = [
                    type === "movie" ? "title" : "name",
                    "overview",
                    "poster_path",
                    "backdrop_path"
                ];

                for (const field of fields) {
                    if (
                        localized &&
                        Object.hasOwn(localized, field)
                    ) {
                        item[field] =
                            structuredClone(localized[field]);
                    }
                }

                return item;
            });

            if (sortBy !== undefined) {
                const [field, direction] = sortFields.get(sortBy);

                results.sort((a, b) => {
                    const av = a[field];
                    const bv = b[field];

                    const valid = value =>
                        field === "first_air_date"
                            ? typeof value === "string" &&
                                /^\d{4}-\d{2}-\d{2}$/.test(value)
                            : typeof value === "number" &&
                                Number.isFinite(value);

                    const aValid = valid(av);
                    const bValid = valid(bv);

                    if (aValid !== bValid) {
                        return aValid ? -1 : 1;
                    }

                    if (!aValid) return a.id - b.id;

                    if (av < bv) return -direction;
                    if (av > bv) return direction;

                    return a.id - b.id;
                });
            }

            const size = catalog.getManifest().defaultPageSize;

            return {
                page,
                results: results.slice(
                    (page - 1) * size,
                    page * size
                ),
                total_pages: Math.ceil(results.length / size),
                total_results: results.length
            };
        }
    );

    // Search
    const searches = {
        movie: "searchMovie",
        tv: "searchTv",
        person: "searchPerson",
        multi: "searchMulti"
    };

    add(
        /^\/3\/search\/(movie|tv|person|multi)$/,
        ({params, options}) => {
            const {query, rest} = searchOptions(options);

            return catalog[searches[params[0]]](query, rest);
        }
    );


    // Keyword search over the synthetic catalog.
    add(
        /^\/3\/search\/keyword$/,
        ({options}) => {
            const {
                query,
                page: rawPage = "1",
                language: rawLanguage = "ru-RU",
                include_adult: includeAdult,
                ...rest
            } = options;

            if (Object.keys(rest).length) {
                throw new RangeError(
                    "Unexpected keyword search parameters"
                );
            }

            if (
                includeAdult !== undefined &&
                !["true", "false"].includes(includeAdult)
            ) {
                throw new RangeError(
                    "Invalid include_adult"
                );
            }

            if (!["ru-ru", "en-us"].includes(
                rawLanguage.trim().toLowerCase()
            )) {
                throw new RangeError(
                    "Unsupported keyword search language"
                );
            }

            const normalize = value =>
                value.normalize("NFKC")
                    .trim()
                    .replace(/\s+/g, " ")
                    .toLowerCase();

            if (
                typeof query !== "string" ||
                !normalize(query)
            ) {
                throw new RangeError(
                    "Keyword query required"
                );
            }

            const page = Number(rawPage);

            if (
                !/^\d+$/.test(rawPage) ||
                !Number.isSafeInteger(page) ||
                page < 1 || page > 500
            ) {
                throw new RangeError(
                    "Invalid keyword search page"
                );
            }

            const needle = normalize(query);
            const keywords = new Map();

            for (const type of ["movie", "tv"]) {
                for (const row of catalog.getEntities(type)) {
                    const block = row.details.keywords;

                    const items = type === "movie"
                        ? block?.keywords
                        : block?.results;

                    for (const item of items || []) {
                        if (
                            !Number.isSafeInteger(item.id) ||
                            item.id <= 0 ||
                            typeof item.name !== "string" ||
                            !normalize(item.name)
                        ) {
                            throw new Error(
                                "Invalid keyword fixture"
                            );
                        }

                        const previous = keywords.get(item.id);

                        if (
                            previous &&
                            previous.name !== item.name
                        ) {
                            throw new Error(
                                "Conflicting keyword fixture"
                            );
                        }

                        keywords.set(item.id, {
                            id: item.id,
                            name: item.name
                        });
                    }
                }
            }

            const rank = item => {
                const name = normalize(item.name);

                if (name === needle) return 0;
                if (name.startsWith(needle)) return 1;
                if (name.includes(needle)) return 2;

                return 3;
            };

            const results = [...keywords.values()]
                .filter(item => rank(item) < 3)
                .sort((a, b) =>
                    rank(a) - rank(b) || a.id - b.id
                );

            const size =
                catalog.getManifest().defaultPageSize;

            return {
                page,
                results: results.slice(
                    (page - 1) * size,
                    page * size
                ),
                total_pages: Math.ceil(
                    results.length / size
                ),
                total_results: results.length
            };
        }
    );

    // Catalog lists
    add(
        /^\/3\/trending\/(movie|tv|person|all)\/(day|week)$/,
        ({params, options}) =>
            catalog.getTrending(params[0], params[1], options)
    );

    add(
        /^\/3\/(movie|tv|person)\/popular$/,
        ({params, options}) =>
            catalog.getPopular(params[0], options)
    );

    add(
        /^\/3\/(movie|tv)\/top_rated$/,
        ({params, options}) =>
            catalog.getTopRated(params[0], options)
    );

    const lists = [
        [/^\/3\/movie\/now_playing$/, "getNowPlaying"],
        [/^\/3\/movie\/upcoming$/, "getUpcoming"],
        [/^\/3\/tv\/on_the_air$/, "getOnTheAir"],
        [/^\/3\/tv\/airing_today$/, "getAiringToday"]
    ];

    for (const [pattern, method] of lists) {
        add(pattern, ({options}) => catalog[method](options));
    }

    function languageSet(raw) {
        if (raw === undefined) return null;

        const values = raw.split(",").map(x => x.trim());

        if (
            !values.length ||
            values.some(x => !/^(?:[a-z]{2}|null)$/.test(x))
        ) {
            throw new RangeError("Invalid asset languages");
        }

        return new Set(
            values.map(x => x === "null" ? null : x)
        );
    }

    function mediaDetails(type, mediaId, options) {
        const {
            include_image_language: imageLanguages,
            include_video_language: videoLanguages,
            ...rest
        } = options;

        const imageSet = languageSet(imageLanguages);
        const videoSet = languageSet(videoLanguages);

        const data = catalog.getDetails(type, mediaId, rest);

        if (!data) return null;

        if (imageSet && data.images) {
            for (const key of ["posters", "backdrops", "logos"]) {
                if (Array.isArray(data.images[key])) {
                    data.images[key] = data.images[key].filter(
                        item => imageSet.has(item.iso_639_1)
                    );
                }
            }
        }

        if (videoSet && data.videos) {
            data.videos.results = data.videos.results.filter(
                item => videoSet.has(item.iso_639_1)
            );
        }

        return data;
    }

    function referenceOptions(options) {
        const {include_adult, ...rest} = options;

        if (
            include_adult !== undefined &&
            include_adult !== "false" &&
            include_adult !== "true"
        ) {
            throw new RangeError("Invalid include_adult");
        }

        return rest;
    }

    function appendOptions(options, allowed) {
        const {append_to_response: append, ...rest} = options;

        if (append === undefined || append === "") {
            return {rest, blocks: []};
        }

        const blocks = append.split(",").map(x => x.trim());

        if (
            blocks.length > 20 ||
            blocks.some(x => !allowed.includes(x))
        ) {
            throw new RangeError("Unsupported append block");
        }

        return {rest, blocks: [...new Set(blocks)]};
    }

    // Movie and TV details
    add(
        /^\/3\/(movie|tv)\/(\d+)$/,
        ({params, options}) =>
            mediaDetails(params[0], id(params[1]), options)
    );


    // Deterministic synthetic related-movie endpoints.
    add(
        /^\/3\/movie\/(\d+)\/(recommendations|similar)$/,
        ({params, options}) => {
            const [rawId, mode] = params;
            const mediaId = Number(rawId);

            if (
                !Number.isSafeInteger(mediaId) ||
                mediaId <= 0
            ) {
                throw new RangeError("Invalid movie ID");
            }

            const {
                language: rawLanguage = "ru-RU",
                page: rawPage = "1",
                include_adult: includeAdult = "false",
                ...rest
            } = options;

            if (Object.keys(rest).length) {
                throw new RangeError(
                    "Unexpected related movie options"
                );
            }

            const locales = new Map([
                ["ru-ru", "ru-RU"],
                ["en-us", "en-US"]
            ]);

            const language = locales.get(
                rawLanguage.trim().toLowerCase()
            );

            if (!language) {
                throw new RangeError(
                    "Unsupported related movie language"
                );
            }

            if (!["true", "false"].includes(includeAdult)) {
                throw new RangeError("Invalid include_adult");
            }

            const page = Number(rawPage);

            if (
                !/^\d+$/.test(rawPage) ||
                !Number.isSafeInteger(page) ||
                page < 1 || page > 500
            ) {
                throw new RangeError("Invalid page");
            }

            const original = catalog.getEntity(
                "movie", mediaId
            );

            if (!original) return null;

            const genres = row =>
                new Set(row.list.genre_ids || []);

            const keywords = row =>
                new Set(
                    (row.details.keywords?.keywords || [])
                        .map(item => item.id)
                );

            const overlap = (a, b) =>
                [...a].filter(value => b.has(value)).length;

            const originalGenres = genres(original);
            const originalKeywords = keywords(original);

            const rows = catalog.getEntities("movie")
                .filter(row =>
                    row.id !== mediaId &&
                    (
                        row.list.adult === false ||
                        (
                            includeAdult === "true" &&
                            row.list.adult === true
                        )
                    )
                )
                .map(row => {
                    const genreScore = overlap(
                        originalGenres, genres(row)
                    );

                    const keywordScore = overlap(
                        originalKeywords, keywords(row)
                    );

                    return {
                        row,
                        score: mode === "similar"
                            ? genreScore
                            : genreScore + 2 * keywordScore
                    };
                })
                .filter(item => item.score > 0)
                .sort((a, b) =>
                    b.score - a.score ||
                    (b.row.list.popularity || 0) -
                        (a.row.list.popularity || 0) ||
                    a.row.id - b.row.id
                );

            const results = rows.map(({row}) => {
                const item = structuredClone(row.list);
                const localized = row.localized?.[language];

                for (const field of [
                    "title",
                    "overview",
                    "poster_path",
                    "backdrop_path"
                ]) {
                    if (
                        localized &&
                        Object.hasOwn(localized, field)
                    ) {
                        item[field] = structuredClone(
                            localized[field]
                        );
                    }
                }

                return item;
            });

            const size =
                catalog.getManifest().defaultPageSize;

            return {
                page,
                results: results.slice(
                    (page - 1) * size,
                    page * size
                ),
                total_pages: Math.ceil(results.length / size),
                total_results: results.length
            };
        }
    );

    // Separate append-compatible endpoints
    const blocks = {
        movie: new Set([
            "credits",
            "translations",
            "images",
            "videos",
            "keywords",
            "release_dates"
        ]),
        tv: new Set([
            "credits",
            "aggregate_credits",
            "translations",
            "images",
            "videos",
            "keywords",
            "content_ratings"
        ])
    };

    add(
        /^\/3\/(movie|tv)\/(\d+)\/([a-z_]+)$/,
        ({params, options}) => {
            const [type, rawId, block] = params;

            if (block === "external_ids") {
                catalog.getDetails(type, id(rawId), options);

                const row = catalog.getEntity(type, id(rawId));

                if (!row || !row.details.external_ids) {
                    return null;
                }

                return {
                    id: id(rawId),
                    ...structuredClone(row.details.external_ids)
                };
            }

            if (!blocks[type].has(block)) {
                return null;
            }

            if (Object.hasOwn(options, "append_to_response")) {
                throw new RangeError("Unexpected append parameter");
            }

            const data = mediaDetails(type, id(rawId), {
                ...options,
                append_to_response: block
            });

            if (!data) return null;

            const result = data[block];

            if (
                result &&
                typeof result === "object" &&
                !Array.isArray(result)
            ) {
                return {id: id(rawId), ...result};
            }

            return result;
        }
    );

    // Seasons and episodes
    add(
        /^\/3\/tv\/(\d+)\/season\/(\d+)$/,
        ({params, options}) =>
            catalog.getSeasonDetails(
                id(params[0]),
                id(params[1]),
                options
            )
    );

    add(
        /^\/3\/tv\/(\d+)\/season\/(\d+)\/episode\/(\d+)$/,
        ({params, options}) => {
            const {rest} = appendOptions(options, ["credits"]);

            return catalog.getEpisodeDetails(
                id(params[0]),
                id(params[1]),
                id(params[2]),
                rest
            );
        }
    );

    add(
        /^\/3\/tv\/(\d+)\/season\/(\d+)\/episode\/(\d+)\/credits$/,
        ({params, options}) =>
            catalog.getEpisodeCredits(
                id(params[0]),
                id(params[1]),
                id(params[2]),
                options
            )
    );

    // People
    add(
        /^\/3\/person\/(\d+)$/,
        ({params, options}) => {
            const {rest, blocks} = appendOptions(
                options,
                ["combined_credits"]
            );

            const personId = id(params[0]);
            const data = catalog.getPersonDetails(personId, rest);

            if (!data) return null;

            if (blocks.includes("combined_credits")) {
                const {id: creditId, ...credits} =
                    catalog.getPersonCombinedCredits(personId, rest);

                data.combined_credits = credits;
            }

            return data;
        }
    );

    add(
        /^\/3\/person\/(\d+)\/images$/,
        ({params, options}) => {
            const personId = id(params[0]);

            const details =
                catalog.getPersonDetails(personId, options);

            if (!details) return null;

            const row = catalog.getEntity("person", personId);

            return {
                id: personId,
                ...structuredClone(row.images)
            };
        }
    );

    const personCredits = {
        movie_credits: "getPersonMovieCredits",
        tv_credits: "getPersonTvCredits",
        combined_credits: "getPersonCombinedCredits"
    };

    add(
        /^\/3\/person\/(\d+)\/(movie_credits|tv_credits|combined_credits)$/,
        ({params, options}) =>
            catalog[personCredits[params[1]]](
                id(params[0]),
                options
            )
    );

    // Custom lists
    add(
        /^\/3\/list\/(\d+)$/,
        ({params, options}) =>
            catalog.getList(id(params[0]), options)
    );

    // Per-title streaming availability.
    add(
        /^\/3\/(movie|tv)\/(\d+)\/watch\/providers$/,
        ({params, options}) => {
            const [type, rawId] = params;
            const mediaId = id(rawId);

            if (Object.keys(options).length) {
                throw new RangeError("Unexpected availability options");
            }

            if (!catalog.getEntity(type, mediaId)) {
                return null;
            }

            const dataset = catalog.getDataset("providers");

            const availability = dataset.availability.find(
                row =>
                    row.mediaType === type &&
                    row.mediaId === mediaId
            );

            if (!availability) {
                throw new Error("Missing availability fixture");
            }

            const providers = new Map(
                dataset.providers.map(row => [
                    row.details.provider_id,
                    row.details
                ])
            );

            const results = {};

            for (const [region, groups] of Object.entries(
                availability.regions
            )) {
                const output = {};

                for (const [kind, ids] of Object.entries(groups)) {
                    output[kind] = ids.map(providerId => {
                        const provider = providers.get(providerId);

                        if (!provider) {
                            throw new Error("Unknown fixture provider");
                        }

                        return {
                            provider_id: provider.provider_id,
                            provider_name: provider.provider_name,
                            logo_path: provider.logo_path,
                            display_priority:
                                provider.display_priorities[region] ??
                                provider.display_priority
                        };
                    });
                }

                results[region] = output;
            }

            return {id: mediaId, results};
        }
    );

    // Reference data
    add(
        /^\/3\/watch\/providers\/(movie|tv)$/,
        ({params, options}) =>
            catalog.getWatchProviders(
                params[0],
                referenceOptions(options)
            )
    );

    add(
        /^\/3\/watch\/providers\/regions$/,
        ({options}) =>
            catalog.getWatchRegions(referenceOptions(options))
    );

    add(
        /^\/3\/configuration\/countries$/,
        ({options}) => catalog.getCountries(options)
    );

    add(
        /^\/3\/configuration\/languages$/,
        ({options}) => catalog.getLanguages(options)
    );

    add(
        /^\/3\/genre\/(movie|tv)\/list$/,
        ({params, options}) =>
            catalog.getGenres(params[0], options)
    );

    add(
        /^\/3\/configuration$/,
        ({options}) => {
            if (Object.keys(options).length) {
                throw new RangeError("Unexpected configuration parameters");
            }

            return catalog.getConfiguration();
        }
    );

    return Object.freeze({
        dispatch: http.dispatch
    });
}

module.exports = Object.freeze({
    createCatalogHttpMock
});
