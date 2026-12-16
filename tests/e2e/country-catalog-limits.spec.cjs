"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

test("FT-01.10 Catalog search request limits",
async ({page, context}) => {

    test.setTimeout(180000);

    const errors = [];
    const searches = [];
    const peopleRequests = [];
    const detailRequests = [];

    let checks = 0;
    let active = 0;
    let peak = 0;
    let armed = false;

    const query = "CatalogLimitsZeta";

    const range = (start, count) =>
        Array.from({length: count}, (_, i) => start + i);

    const movieIds = range(993001, 10);
    const personIds = range(994001, 6);

    const film = id => ({
        id,
        adult: false,
        title: "Synthetic film " + id,
        vote_count: 100
    });

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    page.on("pageerror", error =>
        errors.push(error.message)
    );

    await installHttpMock(context);

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route => {

            const url = new URL(route.request().url());
            const path = url.pathname;

            const send = body => route.fulfill({
                status: 200,
                contentType: "application/json",
                headers: {
                    "access-control-allow-origin": "*"
                },
                body: JSON.stringify(body)
            });

            if (!armed) return route.fallback();

            if (
                url.searchParams.get("query") === query
            ) {
                if (path === "/3/search/movie") {
                    searches.push(path);

                    return send({
                        results: movieIds.map(film)
                    });
                }

                if (path === "/3/search/person") {
                    searches.push(path);

                    return send({
                        results: personIds.map(id => ({
                            id,
                            adult: false,
                            name: "Synthetic director " + id,
                            known_for_department: "Directing"
                        }))
                    });
                }
            }

            const personMatch = path.match(
                /^\/3\/person\/(\d+)\/movie_credits$/
            );

            if (personMatch) {

                const id = Number(personMatch[1]);

                if (personIds.includes(id)) {

                    peopleRequests.push(id);

                    const index = personIds.indexOf(id);

                    const ids = range(
                        995001 + index * 10, 8
                    );

                    if (index === 0) {
                        ids[0] = movieIds[0];
                    }

                    return send({
                        crew: ids.map((id, i) => ({
                            ...film(id),
                            job: "Director",
                            vote_count: 1000 - i
                        })).reverse()
                    });
                }
            }

            const detailMatch = path.match(
                /^\/3\/movie\/(\d+)$/
            );

            if (detailMatch) {

                const id = Number(detailMatch[1]);

                if (
                    movieIds.includes(id) ||
                    (id >= 995001 && id <= 995058)
                ) {
                    detailRequests.push(id);

                    active++;
                    peak = Math.max(peak, active);

                    try {
                        await new Promise(resolve =>
                            setTimeout(resolve, 200)
                        );

                        await send({
                            ...film(id),
                            origin_country: ["FR"],
                            production_countries: [
                                {
                                    iso_3166_1: "FR",
                                    name: "France"
                                }
                            ]
                        });

                    } finally {
                        active--;
                    }

                    return;
                }
            }

            await route.fallback();
        }
    );

    await page.addInitScript(origin => {
        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.setItem(
            "watched", JSON.stringify([])
        );

        localStorage.setItem(
            "visited", JSON.stringify({})
        );

        localStorage.setItem(
            "kgBookmarks", JSON.stringify([])
        );

    }, LOCAL_ORIGIN);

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

        pass("Catalog opened");

        armed = true;

        await search.fill(query);

        await expect(status).toContainText(
            "Ищем фильмы и режиссёров"
        );

        await expect(status).toBeHidden({
            timeout: 30000
        });

        await expect(cards).toHaveCount(1);

        await expect(cards.first()).toHaveAttribute(
            "data-catalog-country", "FR"
        );

        pass("Large search completes with correct country");

        expect(searches.slice().sort()).toEqual([
            "/3/search/movie",
            "/3/search/person"
        ]);

        pass("Exactly two initial search requests");

        expect(peopleRequests.slice().sort()).toEqual(
            personIds.slice(0, 4)
        );

        pass("Maximum four person filmographies");

        expect(
            detailRequests.filter(id =>
                movieIds.includes(id)
            ).sort()
        ).toEqual(movieIds.slice(0, 6));

        pass("Maximum six direct movie results");

        for (let index = 0; index < 4; index++) {

            const allowed = range(
                995001 + index * 10, 6
            );

            const actual = detailRequests.filter(id =>
                id >= 995001 + index * 10 &&
                id <= 995008 + index * 10
            );

            expect(actual.every(id =>
                allowed.includes(id)
            )).toBe(true);
        }

        pass("Only highest-voted director credits selected");

        expect(detailRequests.length).toBe(24);

        pass("Maximum 24 movie detail requests");

        expect(new Set(detailRequests).size).toBe(24);

        expect(
            detailRequests.filter(id =>
                id === movieIds[0]
            )
        ).toHaveLength(1);

        pass("Duplicate movie requests eliminated");

        const expected = [
            ...range(993001, 6),
            ...range(995002, 5),
            ...range(995011, 6),
            ...range(995021, 6),
            995031
        ];

        expect(detailRequests.slice().sort()).toEqual(
            expected.slice().sort()
        );

        pass("Exact 24 selected movie identities");

        expect(peak).toBe(6);
        expect(active).toBe(0);

        pass("Maximum six concurrent detail requests");

        expect(
            searches.length +
            peopleRequests.length +
            detailRequests.length
        ).toBe(30);

        pass("Total request budget exactly 30");

        expect(errors).toEqual([]);

        pass("No JavaScript page errors");

        expect(checks).toBe(12);

        console.log("CHECKS_PASSED:", checks);
        console.log("CATALOG_LIMITS_CHECKS_COMPLETE");

    } finally {

        console.log("SEARCH_REQUESTS:", searches.length);
        console.log("PERSON_REQUESTS:", peopleRequests.length);
        console.log("DETAIL_REQUESTS:", detailRequests.length);
        console.log("UNIQUE_DETAILS:", new Set(detailRequests).size);
        console.log("PEAK_CONCURRENT_DETAILS:", peak);
        console.log("ACTIVE_DETAILS:", active);
        console.log("DETAIL_IDS:", JSON.stringify(detailRequests));
        console.log("PAGE_ERRORS:", JSON.stringify(errors));
    }
});
