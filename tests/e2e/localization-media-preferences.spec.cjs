
"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

const ID = 992630;
const TV_KEY = 1_000_000_000_000 + ID;
const QUERY = "MOVEN Locale Audit";

const contracts = {
    ru: {
        movieOpen: /^Открыть фильм /,
        seriesOpen: /^Открыть сериал /,
        production: "Факты производства",
        director: "Режиссёр",
        budget: "Бюджет",
        genres: ["Вестерн", "Драма"],
        countries: ["Италия", "Франция"],
        decades: ["До 1950", "1960-е"]
    },
    en: {
        movieOpen: /^Open film: /,
        seriesOpen: /^Open TV series /,
        production: "Production facts",
        director: "Director",
        budget: "Budget",
        genres: ["Western", "Drama"],
        countries: ["Italy", "France"],
        decades: ["Before 1950", "1960s"]
    }
};

const mediaText = {
    ru: {
        movieTitle: QUERY + " — фильм",
        seriesTitle: QUERY + " — сериал",
        movieOverview: "Контрольное описание фильма.",
        seriesOverview: "Команда картографов исследует неизвестные острова. Старая карта приводит их к городу, которого нет в архивах. Каждый герой видит на карте свой путь и пытается понять, почему они пересеклись."
    },
    en: {
        movieTitle: QUERY + " — film",
        seriesTitle: QUERY + " — series",
        movieOverview: "Controlled movie description.",
        seriesOverview: "A team of cartographers explores unknown islands. An ancient map leads them to a city missing from every archive. Each character discovers a different path and tries to understand why their journeys intersect."
    }
};

function reply(body) {
    return {
        status: 200,
        headers: {"content-type": "application/json"},
        body: JSON.stringify(body)
    };
}

function fixture(type, locale) {
    const text = mediaText[locale];

    const common = {
        id: ID,
        adult: false,
        media_type: type,
        original_language: "en",
        poster_path: `/ft0904-${type}-${locale}.jpg`,
        backdrop_path: `/ft0904-${type}-backdrop.jpg`,
        vote_average: 8.4,
        vote_count: 240,
        popularity: 100,
        genres: [{
            id: 18,
            name: locale === "en" ? "Drama" : "Драма"
        }],
        production_countries: [
            {iso_3166_1: "US", name: "United States"},
            {iso_3166_1: "CA", name: "Canada"}
        ],
        production_companies: [{name: "MOVEN Studio"}],
        credits: {cast: [], crew: []},
        aggregate_credits: {cast: [], crew: []},
        images: {
            backdrops: [
                {iso_639_1:null,file_path:`/ft0904-${type}-shot-a.jpg`},
                {iso_639_1:null,file_path:`/ft0904-${type}-shot-b.jpg`}
            ],
            logos: [
                {iso_639_1:locale,file_path:`/ft0904-${type}-logo.jpg`}
            ],
            posters: [
                {
                    iso_639_1: "ru",
                    file_path: `/ft0904-${type}-ru.jpg`
                },
                {
                    iso_639_1: "en",
                    file_path: `/ft0904-${type}-en.jpg`
                },
                {
                    iso_639_1: null,
                    file_path: `/ft0904-${type}-neutral.jpg`
                }
            ]
        },
        translations: {
            translations: ["ru", "en"].map(lang => ({
                iso_639_1: lang,
                iso_3166_1: lang === "en" ? "US" : "RU",
                data: type === "tv" ? {
                    name: mediaText[lang].seriesTitle,
                    overview: mediaText[lang].seriesOverview
                } : {
                    title: mediaText[lang].movieTitle,
                    overview: mediaText[lang].movieOverview
                }
            }))
        }
    };

    if (type === "tv") {
        return {
            ...common,
            name: text.seriesTitle,
            original_name: "MOVEN Original Series",
            overview: text.seriesOverview,
            origin_country: ["US", "CA"],
            first_air_date: "2020-03-04",
            last_air_date: "2024-06-07",
            in_production: true,
            status: "Returning Series",
            number_of_seasons: 3,
            number_of_episodes: 12,
            seasons: [{
                season_number: 1,
                episode_count: 4
            }],
            content_ratings: {
                results: [
                    {iso_3166_1:"US",rating:"TV-14"},
                    {iso_3166_1:"RU",rating:"16+"}
                ]
            }
        };
    }

    return {
        ...common,
        title: text.movieTitle,
        original_title: "MOVEN Original Film",
        overview: text.movieOverview,
        release_date: "2020-03-04",
        runtime: 120,
        budget: 1250000,
        revenue: 8600000,
        release_dates: {
            results: [{
                iso_3166_1: "US",
                release_dates: [{certification:"PG-13"}]
            }]
        }
    };
}

async function start(page, config) {
    await page.emulateMedia({
        reducedMotion: "reduce"
    });

    await page.addInitScript(
        ({origin, locale, film}) => {
            if (location.origin !== origin) return;

            localStorage.setItem(
                "tmdbKey",
                JSON.stringify("moven-test-key")
            );

            localStorage.setItem(
                "kgInterfaceLanguage",
                JSON.stringify(locale)
            );

            localStorage.setItem(
                "kgFilmLanguage",
                JSON.stringify(film)
            );

            localStorage.setItem(
                "kgGlobeQuality", "economy"
            );
        },
        {origin: LOCAL_ORIGIN, ...config}
    );

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(page.locator("#kg-launch-splash"))
        .toHaveCount(0, {timeout: 15000});

    await expect(page.locator("html"))
        .toHaveAttribute("lang", config.locale);
}

async function capture(locator, name, config) {
    const evidence = await locator.evaluate(root => {
        const visible = element => {
            if (!element || !element.getClientRects().length)
                return false;

            for (let node=element; node; node=node.parentElement) {
                const style = getComputedStyle(node);

                if (
                    node.hidden ||
                    style.display === "none" ||
                    style.visibility === "hidden"
                ) return false;
            }

            return true;
        };

        const describe = element => ({
            tag: element.tagName,
            id: element.id || null,
            className: typeof element.className === "string"
                ? element.className : null,
            section: element.closest("[data-film-part]")
                ?.getAttribute("data-film-part") || null
        });

        const text = [];

        const walker = document.createTreeWalker(
            root, NodeFilter.SHOW_TEXT
        );

        while (walker.nextNode()) {
            const node = walker.currentNode;
            const parent = node.parentElement;
            const value = node.textContent.trim();

            if (
                !value ||
                !visible(parent) ||
                parent.closest("script,style,noscript,textarea")
            ) continue;

            const range = document.createRange();
            range.selectNodeContents(node);

            if (!range.getClientRects().length) continue;

            text.push({
                ...describe(parent),
                value
            });
        }

        const attributes = [];

        for (const element of [
            root,
            ...root.querySelectorAll(
                "[title],[aria-label],[placeholder],[alt]"
            )
        ]) {
            if (!visible(element)) continue;

            for (const attribute of [
                "title", "aria-label", "placeholder", "alt"
            ]) {
                const value = element.getAttribute(attribute);

                if (value) attributes.push({
                    ...describe(element),
                    attribute,
                    value
                });
            }
        }

        const images = [...root.querySelectorAll("img")]
            .filter(visible)
            .map(element => ({
                src: element.getAttribute("src"),
                alt: element.getAttribute("alt")
            }));

        return {text, attributes, images};
    });

    const identity = `${config.locale}-${config.film}-${name}`;

    await test.info().attach(identity, {
        body: JSON.stringify(evidence, null, 2),
        contentType: "application/json"
    });

    console.log("SCREEN:", identity);
    console.log("TEXT_NODES:", evidence.text.length);
    console.log("ATTRIBUTES:", evidence.attributes.length);
    console.log("IMAGE_COUNT:", evidence.images.length);

    if (config.locale === "en") {
        const matches = [
            ...evidence.text,
            ...evidence.attributes
        ].filter(item => /[А-Яа-яЁё]/.test(item.value));

        console.log("CYRILLIC_CANDIDATES:", matches.length);

        if (
            config.film === "auto" ||
            /-gallery-|-lightbox-|-trailer$/.test(name)
        ) {
            expect.soft(
                matches,
                "Unexpected Cyrillic in " + identity
            ).toEqual([]);
        }

        for (const item of matches) {
            console.log(
                "CYRILLIC_CANDIDATE:",
                JSON.stringify(item)
            );
        }
    }
}

for (const config of [
    {locale:"ru",film:"auto"},
    {locale:"en",film:"auto"},
    {locale:"en",film:"ru"}
]) {
    test(
        `Extended media localization ${config.locale}/${config.film}`,
        async ({page,context}) => {

        test.setTimeout(90000);

        const labels = contracts[config.locale];

        const expectedMedia = config.film === "auto"
            ? config.locale : config.film;

        const expectedText = mediaText[expectedMedia];

        const requests = [];
        const errors = [];

        page.on("pageerror", error => errors.push(error.message));

        const base = createCatalogHttpMock();

        await installHttpMock(context, {
            mock: {
                async dispatch(input) {
                    const url = new URL(input.url);
                    const language = url.searchParams.get("language");
                    const locale = language?.startsWith("en")
                        ? "en" : "ru";

                    if (url.searchParams.get("query") === QUERY) {
                        const hits = {
                            "/3/search/tv": [fixture("tv",locale)],
                            "/3/search/movie": [fixture("movie",locale)],
                            "/3/search/person": []
                        };

                        if (Object.hasOwn(hits,url.pathname)) {
                            return reply({
                                page:1,
                                total_pages:1,
                                total_results:hits[url.pathname].length,
                                results:hits[url.pathname]
                            });
                        }
                    }

                    if (
                        url.pathname === `/3/movie/${ID}` ||
                        url.pathname === `/3/tv/${ID}`
                    ) {
                        const type = url.pathname.includes("/tv/")
                            ? "tv" : "movie";

                        requests.push({
                            type,
                            language,
                            append:url.searchParams.get(
                                "append_to_response"
                            ),
                            images:url.searchParams.get(
                                "include_image_language"
                            )
                        });

                        return reply(fixture(type,locale));
                    }

                    if (
                        url.pathname.startsWith(`/3/movie/${ID}/`) ||
                        url.pathname.startsWith(`/3/tv/${ID}/`)
                    ) {
                        if (url.pathname.endsWith("/season/1")) {
                            return reply({
                                id:992631,
                                season_number:1,
                                episodes:[]
                            });
                        }

                        if (
                            /\/(videos|recommendations|similar)$/
                                .test(url.pathname)
                        ) {
                            return reply({id:ID,results:[]});
                        }
                    }

                    return base.dispatch(input);
                }
            }
        });

        await start(page,config);

        await page.locator(
            "[data-kg-search-open]:visible"
        ).first().click();

        const search = page.locator("#kg-global-search");

        await search.locator('input[type="search"]')
            .fill(QUERY);

        const dialog = page.locator(
            "dialog.kg-film-dialog[open]"
        );

        async function open(type, id, label) {
            const opener = search.locator("[data-kgs-item]")
                .and(search.getByRole("button",{name:label}));

            await expect(opener).toHaveCount(1,{
                timeout:15000
            });

            await opener.click();

            const card = dialog.locator(
                `.kg-film-detail[data-selected-film="${id}"]`
            );

            await expect(card).toBeVisible();

            await expect.poll(() =>
                requests.some(request =>
                    request.type === type &&
                    request.append
                )
            ).toBe(true);

            return card;
        }

        const series = await open(
            "tv",TV_KEY,labels.seriesOpen
        );

        await expect(series).toHaveClass(/kg-series-detail/);

        await expect(series.locator(
            "[data-kg-film-title]"
        )).toHaveText(expectedText.seriesTitle);

        await expect(series.locator(
            "[data-kg-film-description] > p"
        ).first()).toHaveText(expectedText.seriesOverview);

        await capture(series,"series",config);

        await expect.soft(series.locator(
            ".kg-sd-meta small"
        )).toContainText(
            config.locale === "en"
                ? /3\s+seasons/i : /3 сезона/
        );

        await expect.soft(series.locator(
            ".kg-sd-original"
        )).toHaveText("MOVEN Original Series");

        const countries = series.locator(
            ".kg-sd-meta [data-kg-film-country]"
        );

        const regionLabels = await page.evaluate(locale => {
            const names = new Intl.DisplayNames(
                [locale], {type:"region"}
            );

            return ["US","CA"].map(code => names.of(code));
        }, config.locale);

        await expect(countries).toHaveText(regionLabels);

        await expect.poll(() =>
            countries.evaluateAll(items =>
                items.map(item => item.dataset.kgFilmCountry)
            )
        ).toEqual(["US","CA"]);

        console.log("PASS: Localized country names and exact identities");

        const toggle = series.locator("[data-series-expand]");

        await expect(toggle).toHaveAttribute(
            "aria-expanded","false"
        );

        await toggle.click();

        await expect(toggle).toHaveAttribute(
            "aria-expanded","true"
        );

        await capture(series,"series-expanded",config);

        await inspectGallery(page,series,"tv",config);

        await toggle.click();

        await expect(toggle).toHaveAttribute(
            "aria-expanded","false"
        );

        await dialog.locator("[data-kg-film-back]").click();

        await expect(dialog).toHaveCount(0);
        await expect(search).toBeVisible();

        const movie = await open(
            "movie",ID,labels.movieOpen
        );

        await expect(movie).not.toHaveClass(/kg-series-detail/);

        await expect(movie.locator(
            "[data-kg-film-title]"
        )).toHaveText(expectedText.movieTitle);

        await expect(movie.locator(
            "[data-kg-film-description] > p"
        ).first()).toHaveText(expectedText.movieOverview);

        const facts = movie.locator('[data-film-part="facts"]');

        await expect(facts).toBeVisible();

        await capture(movie,"movie",config);

        await inspectGallery(page,movie,"movie",config);

        const poster = movie.locator(
            '[data-film-part="summary"] img' +
            `[src$="/ft0904-movie-${expectedMedia}.jpg"]`
        );

        await expect(poster).toBeVisible();

        await expect(poster).toHaveAttribute(
            "alt",
            config.locale === "en"
                ? "Poster for " + expectedText.movieTitle
                : "Постер фильма «" + expectedText.movieTitle + "»"
        );

        console.log("PASS: Main movie poster and localized accessibility text");

        for (const label of [
            labels.production,
            labels.director,
            labels.budget
        ]) {
            await expect.soft(facts.getByText(
                label,{exact:true}
            )).toBeVisible();
        }

        console.log(
            "OBSERVED_MEDIA_REQUESTS:",
            JSON.stringify(requests)
        );

        const expectedLocale = expectedMedia === "en"
            ? "en-US" : "ru-RU";

        for (const type of ["movie","tv"]) {
            expect.soft(requests.some(request =>
                request.type === type &&
                request.language === expectedLocale &&
                request.append
            )).toBe(true);
        }

        await expect.soft(movie.locator(
            "[data-kg-film-title]"
        )).not.toHaveText(expectedText.seriesTitle);

        expect(errors).toEqual([]);

        console.log(
            "PASS: Movie and TV identities, titles, descriptions and API language",
            config.locale,config.film
        );
    });
}

for (const locale of ["ru","en"]) {
    test(
        `Personal picker localization ${locale}`,
        async ({page,context}) => {

        test.setTimeout(90000);

        const config = {locale,film:"auto"};
        const labels = contracts[locale];
        const errors = [];

        page.on("pageerror",error => errors.push(error.message));

        await installHttpMock(context);
        await start(page,config);

        await page.evaluate(async () => {
            await window.KGStartDemoSession(
                "","MOVEN Localization Test"
            );

            await window.KGWaitForProfileWrites();
        });

        const profile = page.locator("[data-profile-name]")
            .locator("xpath=ancestor::dialog");

        await expect(profile).toBeVisible();

        await profile.locator("[data-profile-edit]").click();

        const hub = page.locator("#kg-profile-settings");

        await expect(hub).toBeVisible();

        await hub.locator("[data-ps-personal-toggle]").click();

        for (const field of ["genres","countries","decades"]) {
            await hub.locator(
                `[data-ps-personal="${field}"]`
            ).click();

            const picker = page.locator(
                `[data-profile-settings-page="personal-${field}"]`
            );

            await expect(picker).toBeVisible();

            await capture(picker,field,config);

            const descriptions = {
                ru: {
                    genres: "Выберите жанры, которые вам нравятся больше всего.",
                    countries: "Выберите страны, кинематограф которых вам интересен.",
                    decades: "Выберите периоды кинематографа, которые вам нравятся больше всего."
                },
                en: {
                    genres: "Choose your favorite genres.",
                    countries: "Choose the countries whose cinema interests you.",
                    decades: "Choose your favorite eras of cinema."
                }
            };

            await expect(picker.getByText(
                descriptions[locale][field],
                {exact:true}
            )).toBeVisible();

            if (field === "decades") {
                await expect(picker.locator(
                    "[data-pp-option]"
                )).toHaveCount(9);

                const expectedDecades = [
                    locale === "en" ? "Before 1950" : "До 1950",
                    ...Array.from({length:8}, (_,index) => {
                        const year = 1950 + index * 10;

                        return locale === "en"
                            ? `${year}s` : `${year}-е`;
                    })
                ];

                for (const label of expectedDecades) {
                    await expect(picker.locator(
                        "[data-pp-option]"
                    ).filter({
                        has:page.getByText(label,{exact:true})
                    })).toHaveCount(1);
                }

                console.log("PASS: All nine decade labels");
            }

            console.log("PASS: Localized picker description",field);

            for (const label of labels[field]) {
                if (field === "countries") {
                    await picker.locator("[data-pp-search]")
                        .fill(label);
                }

                const option = picker.locator("[data-pp-option]")
                    .filter({
                        has:page.getByText(label,{exact:true})
                    });

                await expect.soft(option).toHaveCount(1);

                if (await option.count() !== 1) {
                    console.log(
                        "MISSING_EXPECTED_PICKER_LABEL:",
                        locale,field,label
                    );

                    continue;
                }

                await option.click();

                await expect(option).toHaveAttribute(
                    "aria-pressed","true"
                );
            }

            if (field === "countries") {
                await picker.locator("[data-pp-search]")
                    .fill("");
            }

            await capture(picker,field+"-selected",config);

            await picker.locator("[data-pp-save]").click();

            await expect(picker).toHaveCount(0);

            for (const label of labels[field]) {
                await expect.soft(hub.locator(
                    `[data-ps-personal-summary="${field}"]`
                )).toContainText(label);
            }
        }

        const preferences = await page.evaluate(() =>
            window.KGPersonalPreferences.get()
        );

        console.log(
            "SAVED_PREFERENCES:",
            JSON.stringify(preferences)
        );

        expect.soft(preferences.enabled).toBe(true);

        expect.soft(
            preferences.genres.slice().sort((a,b)=>a-b)
        ).toEqual([18,37]);

        expect.soft(
            preferences.countries.slice().sort()
        ).toEqual(["FR","IT"]);

        expect.soft(preferences.decades).toEqual([0,1960]);

        console.log("PASS: Preference identifiers checked");

        await capture(hub,"preferences-summary",config);

        expect(errors).toEqual([]);
    });
}


async function inspectGallery(page,card,type,config) {
    const gallery = card.locator('[data-film-part="extras"]');
    await expect(gallery).toBeVisible();

    const tab = name =>
        gallery.locator(`[data-kg-extras-tab="${name}"]`);

    const thumbs = gallery.locator("[data-kg-extras-open]");

    const lightbox = page.locator(
        "dialog.kg-extras-lightbox[open]"
    );

    for (const [name,count] of [
        ["shots",2],
        ["posters",3],
        ["logos",1]
    ]) {
        await expect(tab(name)).toBeVisible();

        const tabLabels = {
            ru: {
                shots:"Кадры",
                posters:"Постеры",
                logos:"Логотипы"
            },
            en: {
                shots:"Stills",
                posters:"Posters",
                logos:"Logos"
            }
        };

        await expect(tab(name)).toHaveText(
            new RegExp(
                "^" + tabLabels[config.locale][name]
                + "\\s*" + count + "$"
            )
        );

        console.log(
            "GALLERY_TAB:",
            JSON.stringify({
                locale:config.locale,
                film:config.film,
                type,
                name,
                text:await tab(name).innerText()
            })
        );

        await tab(name).click();

        await expect(tab(name))
            .toHaveAttribute("aria-selected","true");

        await expect(thumbs).toHaveCount(count);

        await capture(
            gallery,
            `${type}-gallery-${name}`,
            config
        );

        await thumbs.first().click();
        await expect(lightbox).toBeVisible();

        await expect(
            lightbox.locator(".kg-extras-count")
        ).toHaveText(`1 / ${count}`);

        const image = lightbox.locator(".kg-extras-stage img");

        await expect(image).toHaveAttribute(
            "src",
            new RegExp(`/ft0904-${type}-`)
        );

        await capture(
            lightbox,
            `${type}-lightbox-${name}`,
            config
        );

        if (count > 1) {
            await lightbox.locator("[data-lb-next]").click();

            await expect(
                lightbox.locator(".kg-extras-count")
            ).toHaveText(`2 / ${count}`);

            await lightbox.locator("[data-lb-prev]").click();

            await expect(
                lightbox.locator(".kg-extras-count")
            ).toHaveText(`1 / ${count}`);
        }

        await lightbox.locator("[data-lb-close]").click();

        await expect(lightbox).toHaveCount(0);
        await expect(card).toBeVisible();

        await expect(tab(name))
            .toHaveAttribute("aria-selected","true");

        console.log(
            "PASS: Gallery navigation and restored tab",
            config.locale,config.film,type,name
        );
    }

    const trailer = type === "tv"
        ? card.locator("[data-series-trailer]")
        : card.locator("[data-kg-film-preview]").getByRole("status");

    await expect(trailer).toBeVisible();

    await expect(trailer).toHaveText(
        config.locale === "en"
            ? "Trailer unavailable"
            : "Трейлер не найден"
    );

    console.log(
        "TRAILER_STATE:",
        JSON.stringify({
            locale:config.locale,
            film:config.film,
            type,
            text:await trailer.innerText()
        })
    );

    await capture(trailer,`${type}-trailer`,config);
}
