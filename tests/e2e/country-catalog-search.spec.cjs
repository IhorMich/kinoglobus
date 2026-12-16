"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

test("FT-01.10 Extended country catalog search",
async ({page, context}) => {

    test.setTimeout(180000);

    const errors = [];
    const requests = [];
    const failedRequests = [];

    page.on("requestfailed", request => {
        const url = new URL(request.url());

        if (
            url.hostname !== "api.themoviedb.org" ||
            url.pathname !== "/3/search/movie"
        ) return;

        failedRequests.push({
            path: url.pathname,
            query: url.searchParams.get("query"),
            error: request.failure()?.errorText || ""
        });
    });

    async function expectAborted(query) {
        await expect.poll(
            () => failedRequests.some(row =>
                row.query === query &&
                /abort|cancel/i.test(row.error)
            ),
            {timeout: 10000}
        ).toBe(true);
    }
    let checks = 0;
    let recovery = false;
    let armed = false;
    let held = false;
    let released = false;
    let slowFinished = false;

    let clearHeld = false;
    let clearFinished = false;
    let clearReleased = false;
    let releaseClear;

    const clearGate = new Promise(resolve => {
        releaseClear = resolve;
    });

    function releaseClearSearch() {
        if (!clearReleased) {
            clearReleased = true;
            releaseClear();
        }
    }

    let releaseSlow;

    const gate = new Promise(resolve => {
        releaseSlow = resolve;
    });

    function release() {
        if (!released) {
            released = true;
            releaseSlow();
        }
    }

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    page.on("pageerror", error =>
        errors.push(error.message)
    );

    const fixture = {
        id: 990001,
        adult: false,
        title: "Локальный кинопример",
        original: "LocalOriginalZeta",
        original_title: "LocalOriginalZeta",
        director: "LocalDirectorZeta",
        dirs: ["LocalDirectorZeta"],
        cc: "ES",
        countries: ["ES"],
        productionCountries: ["ES"],
        year: 2020,
        release_date: "2020-01-01",
        score: 7.5,
        watchedAt: "2026-01-01T12:00:00.000Z"
    };

    const films = {
        991001: {
            id: 991001,
            adult: false,
            origin_country: ["IT"],
            production_countries: [
                {iso_3166_1: "FR", name: "France"}
            ]
        },
        991002: {
            id: 991002,
            adult: false,
            origin_country: ["JP"],
            production_countries: [
                {iso_3166_1: "JP", name: "Japan"}
            ]
        },
        991003: {
            id: 991003,
            adult: true,
            origin_country: ["US"],
            production_countries: [
                {iso_3166_1: "US", name: "USA"}
            ]
        },
        991004: {
            id: 991004,
            adult: false,
            origin_country: ["AU"],
            production_countries: [
                {iso_3166_1: "AU", name: "Australia"}
            ]
        }
    };

    const queries = new Set([
        "Локальный кинопример",
        "LocalOriginalZeta",
        "LocalDirectorZeta",
        "RemoteMovieZeta",
        "RemoteDirectorZeta",
        "AdultMovieZeta",
        "EmptySearchZeta",
        "PartialErrorZeta",
        "FullErrorZeta",
        "SlowSearchZeta",
        "FastSearchZeta",
        "ClearSearchZeta",
        "ФильмЗета"
    ]);

    await installHttpMock(context);

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route => {

            const url = new URL(
                route.request().url()
            );

            const path = url.pathname;
            const query = url.searchParams.get("query");

            const send = (body, status = 200) =>
                route.fulfill({
                    status,
                    contentType: "application/json",
                    headers: {
                        "access-control-allow-origin": "*"
                    },
                    body: JSON.stringify(body)
                });

            const isSearch =
                path === "/3/search/movie" ||
                path === "/3/search/person";

            if (armed && isSearch && queries.has(query)) {

                requests.push({
                    path,
                    query,
                    language: url.searchParams.get("language"),
                    include_adult:
                        url.searchParams.get("include_adult")
                });

                if (query === "FullErrorZeta" && !recovery) {
                    return send({
                        status_message: "Controlled failure"
                    }, 503);
                }

                if (
                    query === "PartialErrorZeta" &&
                    path === "/3/search/person"
                ) {
                    return send({
                        status_message: "Controlled partial failure"
                    }, 503);
                }

                if (path === "/3/search/person") {
                    return send({
                        results: query === "RemoteDirectorZeta"
                            ? [{
                                id: 992001,
                                adult: false,
                                known_for_department: "Directing"
                            }]
                            : []
                    });
                }

                if (query === "ClearSearchZeta") {
                    clearHeld = true;

                    await clearGate;

                    try {
                        await send({
                            results: [{
                                id: 991004,
                                adult: false
                            }]
                        });
                    } catch (error) {
                        console.log(
                            "CLEAR_ROUTE_CLOSED:",
                            error.message
                        );
                    } finally {
                        clearFinished = true;
                    }

                    return;
                }

                if (query === "SlowSearchZeta") {
                    held = true;

                    await gate;

                    try {
                        await send({
                            results: [{id: 991004, adult: false}]
                        });
                    } catch (error) {
                        console.log(
                            "STALE_ROUTE_CLOSED:",
                            error.message
                        );
                    } finally {
                        slowFinished = true;
                    }

                    return;
                }

                const ids = {
                    RemoteMovieZeta: [991001],
                    AdultMovieZeta: [991003],
                    PartialErrorZeta: [991001],
                    FullErrorZeta: [991002],
                    FastSearchZeta: [991002],
                    "ФильмЗета": [991001]
                }[query] || [];

                return send({
                    results: ids.map(id => ({id, adult: false}))
                });
            }

            if (
                armed &&
                path === "/3/person/992001/movie_credits"
            ) {
                requests.push({path});

                return send({
                    crew: [
                        {
                            id: 991002,
                            job: "Director",
                            adult: false,
                            vote_count: 500
                        },
                        {
                            id: 991004,
                            job: "Producer",
                            adult: false,
                            vote_count: 500
                        },
                        {
                            id: 991003,
                            job: "Director",
                            adult: true,
                            vote_count: 500
                        }
                    ]
                });
            }

            const match = path.match(
                /^\/3\/movie\/(\d+)$/
            );

            if (armed && match && films[match[1]]) {
                requests.push({path});
                return send(films[match[1]]);
            }

            await route.fallback();
        }
    );

    await page.addInitScript(({origin, fixture}) => {
        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.setItem(
            "watched",
            JSON.stringify([fixture])
        );

        localStorage.setItem(
            "visited",
            JSON.stringify({ES: 1})
        );

        localStorage.setItem(
            "lastCC",
            JSON.stringify("ES")
        );

        localStorage.setItem(
            "kgBookmarks",
            JSON.stringify([])
        );

    }, {origin: LOCAL_ORIGIN, fixture});

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

    const journey = page.locator("#journey");
    const root = journey.locator("#kg-country-app");
    const cards = root.locator("[data-catalog-country]");
    const search = root.locator("#kgc-catalog-search");
    const status = root.locator("#kgc-catalog-search-status");
    const empty = root.locator(".kgc-catalog-empty");

    const codes = () => cards.evaluateAll(nodes =>
        nodes.map(node =>
            node.dataset.catalogCountry
        ).sort()
    );

    async function expectCodes(expected) {
        await expect.poll(codes, {
            timeout: 30000
        }).toEqual(expected.slice().sort());
    }

    async function find(query, expected, failure = false) {

        await search.fill(query);

        if (failure) {
            await expect(status).toContainText(
                "Часть результатов TMDB недоступна",
                {timeout: 30000}
            );
        } else {
            await expect(status).toBeHidden({
                timeout: 30000
            });
        }

        await expectCodes(expected);
    }

    async function select(field, value) {
        const button = root.locator(
            `[data-catalog-filter="${field}"][data-value="${value}"]`
        );

        await button.click();

        await expect(button).toHaveAttribute(
            "aria-pressed", "true"
        );
    }

    try {

        await page.locator(
            'body > nav.kg-bottom-nav [data-view="journey"]'
        ).click();

        await expect(journey).toBeVisible();

        await root.locator(
            '.kgc-catalog-link[data-open-catalog="all"]'
        ).click();

        await expect(root).toHaveAttribute(
            "data-page", "catalog"
        );

        await expect(cards).toHaveCount(100);

        armed = true;

        pass("Catalog opened through real UI");

        await find("Локальный кинопример", ["ES"]);
        pass("Local movie title");

        await find("LocalOriginalZeta", ["ES"]);
        pass("Local original movie title");

        await find("LocalDirectorZeta", ["ES"]);
        pass("Local director");

        await find("RemoteMovieZeta", ["FR", "IT"]);

        expect(requests.some(r =>
            r.path === "/3/search/movie" &&
            r.query === "RemoteMovieZeta"
        )).toBe(true);

        expect(requests.some(r =>
            r.path === "/3/movie/991001"
        )).toBe(true);

        pass("Remote movie search");

        await expectCodes(["FR", "IT"]);
        pass("International co-production");

        await find("RemoteDirectorZeta", ["JP"]);

        expect(requests.some(r =>
            r.path === "/3/person/992001/movie_credits"
        )).toBe(true);

        pass("Remote director filmography");

        expect(requests.some(r =>
            r.path === "/3/movie/991004"
        )).toBe(false);

        expect(requests.some(r =>
            r.path === "/3/movie/991003"
        )).toBe(false);

        pass("Non-director and adult credits excluded");

        await find("AdultMovieZeta", [], true);

        expect(requests.some(r =>
            r.path === "/3/movie/991003"
        )).toBe(true);

        await expect(empty).toBeVisible();

        pass("Adult movie details excluded");

        await find("EmptySearchZeta", []);
        await expect(empty).toBeVisible();

        pass("Empty remote search");

        await find("ФильмЗета", ["FR", "IT"]);

        const languageRequests = requests.filter(r =>
            r.query === "ФильмЗета"
        );

        expect(languageRequests.length)
            .toBeGreaterThanOrEqual(2);

        expect(languageRequests.every(r =>
            r.language === "ru-RU"
        )).toBe(true);

        expect(requests.filter(r =>
            r.query === "RemoteMovieZeta"
        ).every(r =>
            r.language === "en-US"
        )).toBe(true);

        expect(requests.filter(r =>
            r.query
        ).every(r =>
            r.include_adult === "false"
        )).toBe(true);

        pass("Language and adult request parameters");

        await find("PartialErrorZeta", ["FR", "IT"], true);
        pass("Partial API failure preserves results");

        await find("FullErrorZeta", [], true);
        await expect(empty).toBeVisible();

        pass("Full API failure");

        recovery = true;

        await search.fill("");
        await expect(cards).toHaveCount(100);

        await find("FullErrorZeta", ["JP"]);
        pass("Search recovery after API failure");

        await find("RemoteMovieZeta", ["FR", "IT"]);

        await select("region", "Азия");
        await expectCodes([]);
        await expect(empty).toBeVisible();

        await select("region", "Европа");
        await expectCodes(["FR", "IT"]);

        await select("status", "opened");
        await expectCodes([]);

        await select("status", "unopened");
        await expectCodes(["FR", "IT"]);

        await select("status", "all");
        await select("region", "all");

        pass("Remote search combined with catalog filters");

        await search.fill("SlowSearchZeta");

        await expect.poll(() => held, {
            timeout: 30000
        }).toBe(true);

        await expect(status).toContainText(
            "Ищем фильмы и режиссёров"
        );

        expect(released).toBe(false);

        pass("Active search loading state");

        await find("FastSearchZeta", ["JP"]);

        expect(released).toBe(false);

        await expectAborted("SlowSearchZeta");

        pass("Previous network request aborted before release");

        release();

        await expect.poll(() => slowFinished, {
            timeout: 30000
        }).toBe(true);

        await expectCodes(["JP"]);
        await expect(status).toBeHidden();

        expect(requests.some(r =>
            r.path === "/3/movie/991004"
        )).toBe(false);

        pass("Stale search cannot overwrite new results");

        await search.fill("");
        await expect(cards).toHaveCount(100);
        await expect(status).toBeHidden();

        pass("Clearing search restores full catalog");

        await search.fill("ClearSearchZeta");

        await expect.poll(() => clearHeld, {
            timeout: 30000
        }).toBe(true);

        await expect(status).toContainText(
            "Ищем фильмы и режиссёров"
        );

        expect(clearReleased).toBe(false);

        pass("Clear scenario request is actively pending");

        await search.fill("");

        await expect(search).toHaveValue("");
        await expect(cards).toHaveCount(100);
        await expect(status).toBeHidden();

        expect(clearReleased).toBe(false);

        const restoredCodes = await codes();

        expect(new Set(restoredCodes).size).toBe(100);

        pass("Clear restores catalog before remote response");

        await expectAborted("ClearSearchZeta");

        expect(clearReleased).toBe(false);

        pass("Active network request aborted on clear");

        releaseClearSearch();

        await expect.poll(() => clearFinished, {
            timeout: 30000
        }).toBe(true);

        await expect(search).toHaveValue("");
        await expect(cards).toHaveCount(100);
        await expect(status).toBeHidden();

        expect(await codes()).toEqual(restoredCodes);

        expect(requests.some(r =>
            r.path === "/3/movie/991004"
        )).toBe(false);

        pass("Late response cannot change cleared catalog");

        await find("RemoteMovieZeta", ["FR", "IT"]);

        pass("Search works again after active clear");

        expect(errors).toEqual([]);

        pass("No JavaScript page errors");

        expect(checks).toBe(25);

        console.log("CHECKS_PASSED:", checks);
        console.log("PAGE_ERRORS:", errors.length);
        console.log("CATALOG_SEARCH_CHECKS_COMPLETE");

    } finally {

        release();
        releaseClearSearch();

        console.log(
            "FAILED_NETWORK_REQUESTS:",
            JSON.stringify(failedRequests, null, 2)
        );

        console.log(
            "SEARCH_REQUESTS:",
            JSON.stringify(requests, null, 2)
        );

        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
