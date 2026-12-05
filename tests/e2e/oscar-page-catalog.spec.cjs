"use strict";

const fs = require("node:fs");
const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const template = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/movies.json", "utf8"
)).movies.find(x => x.id === 910001).details;

const entries = [
    [1054867, "One Battle After Another", 2025],
    [1064213, "Anora", 2024],
    [872585, "Oppenheimer", 2023],
    [545611, "Everything Everywhere All at Once", 2022],
    [776503, "CODA", 2021],
    [581734, "Nomadland", 2020],
    [989007, "Controlled Laureate A", 2018],
    [989008, "Controlled Laureate B", 2014],
    [989009, "Controlled Laureate C", 2007],
    [989010, "Controlled Laureate D", 1999],
    [989011, "Controlled Laureate E", 1982],
    [989012, "Controlled Laureate F", 1959],
    [989013, "Controlled Laureate G", 1948]
];

const films = entries.map(([id,title,year],index) => ({
    ...structuredClone(template),
    id,
    title,
    original_title: title,
    release_date: `${year}-06-15`,
    adult: false,
    media_type: "movie",
    vote_average: 7 + index / 10,
    vote_count: 1000,
    popularity: 100 - index,
    origin_country: ["US"],
    production_countries: [
        {iso_3166_1: "US", name: "United States"}
    ],
    genre_ids: [18],
    genres: [{id: 18, name: "Drama"}],
    poster_path: null,
    backdrop_path: null
}));

const ordered = films.map(f => f.id);
const watched = ordered[0];

test("FT-04.04 Oscar page catalog and controls",
async ({page,context}) => {

    test.setTimeout(120000);

    const errors = [];
    const requests = [];
    let checks = 0;

    function pass(label) {
        checks++;
        console.log("PASS:", label);
    }

    page.on("pageerror", e => errors.push(e.message));

    await installHttpMock(context);

    await page.route("https://api.themoviedb.org/3/**",
    async route => {
        const url = new URL(route.request().url());

        if (route.request().method() !== "GET")
            return route.fallback();

        let data;

        if (url.pathname === "/3/list/101353") {
            requests.push(url.pathname);

            data = {
                id: 101353,
                page: 1,
                total_pages: 1,
                total_results: films.length,
                item_count: films.length,
                items: films
            };
        } else {
            const match = url.pathname.match(/^\/3\/movie\/(\d+)$/);
            if (!match) return route.fallback();

            data = films.find(f => f.id === Number(match[1]));
            if (!data) return route.fallback();
        }

        await route.fulfill({
            status: 200,
            contentType: "application/json",
            headers: {"access-control-allow-origin": "*"},
            body: JSON.stringify(data)
        });
    });

    await context.addInitScript(({origin,watched}) => {
        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey", JSON.stringify("moven-test-key")
        );

        localStorage.setItem("seen", JSON.stringify([]));
        localStorage.setItem("kgHideWatchedCollections", "false");
        localStorage.setItem("kgHideWatchedRoulette", "false");

    }, {origin: LOCAL_ORIGIN,watched});

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(page.locator("#kg-launch-splash"))
        .toHaveCount(0, {timeout: 15000});

    await page.locator('[data-view="collections"]:visible')
        .first().click();

    await page.locator('[data-collection-route="oscar"]:visible')
        .click();

    const root = page.locator("#view-oscar");
    const count = root.locator("#oscar-list-count");
    const more = root.locator("#oscar-more");
    const all = root.locator("#oscar-show-all");
    const era = root.locator("#oscar-list-era");

    const ids = () => root.locator(
        "#oscar-list [data-oscar-open]"
    ).evaluateAll(nodes =>
        nodes.map(n => Number(n.dataset.oscarOpen))
    );

    async function verify(expected,total) {
        await expect.poll(ids).toEqual(expected);
        await expect(count).toHaveText(
            `Показано ${expected.length} из ${total}`
        );
    }

    await expect(root).toBeVisible();

    await verify(ordered.slice(0,6),13);
    pass("01 Oscar opens through real navigation");

    expect(requests.length).toBeGreaterThan(0);
    pass("02 Correct TMDB laureate list requested");

    await expect(more).toBeVisible();
    await expect(all).toBeVisible();

    await more.click();
    await verify(ordered.slice(0,12),13);
    pass("03 List pagination expands from six to twelve");

    await more.click();
    await verify(ordered,13);

    await expect(more).toBeHidden();
    await expect(all).toBeHidden();
    pass("04 Complete list has thirteen unique films");

    await root.locator('[data-oscar-view="grid"]').click();

    await verify(ordered.slice(0,9),13);
    pass("05 Grid uses nine films per page");

    await all.click();
    await verify(ordered,13);
    pass("06 Show all works in grid mode");

    await root.locator('[data-oscar-view="list"]').click();
    await verify(ordered.slice(0,6),13);
    pass("07 List mode restores its own page size");

    await era.selectOption("2020");

    await verify(ordered.slice(0,6),6);

    await expect(root.locator('[data-decade="2020"]'))
        .toHaveAttribute("aria-pressed","true");

    pass("08 Era selector synchronizes the roulette chip");

    await root.locator('[data-decade="gold"]').click();

    await expect(era).toHaveValue("gold");
    await verify(ordered.slice(-2),2);
    pass("09 Golden Hollywood contains pre-1960 films");

    await era.selectOption("all");

    await root.locator('[data-oscar-sort="old"]').click();

    await verify([...ordered].reverse().slice(0,6),13);
    pass("10 Oldest-first sorting");

    await root.locator('[data-oscar-sort="rating"]').click();

    await verify([...ordered].reverse().slice(0,6),13);
    pass("11 Rating sorting");

    await root.locator('[data-oscar-sort="pop"]').click();

    await verify(ordered.slice(0,6),13);
    pass("12 Popularity sorting");

    await root.locator('[data-oscar-filter="best"]').click();

    await verify(ordered.slice(0,6),6);
    pass("13 Best Picture filter");

    expect(await page.evaluate(id =>
        window.KGIsFilmWatched(id), watched
    )).toBe(false);

    await page.evaluate(film => {
        window.__oscarWatchResult = {
            settled: false,
            value: null,
            error: null
        };

        const state = window.__oscarWatchResult;

        Promise.resolve(window.KGToggleWatched(film))
            .then(value => {
                state.value = value;
                state.settled = true;
            }, error => {
                state.error = String(error);
                state.settled = true;
            });
    }, films[0]);

    const sheet = page.locator("#kg-viewing-note[open]");

    await expect(sheet).toBeVisible();

    await expect(sheet.locator("#kg-vn-title"))
        .toContainText(films[0].title);

    await sheet.locator('[data-date-preset="today"]').click();
    await sheet.locator('button[type="submit"]').click();

    await expect(sheet).toHaveCount(0);

    await expect.poll(() => page.evaluate(
        () => window.__oscarWatchResult
    )).toEqual({
        settled: true,
        value: true,
        error: null
    });

    console.log("FIXTURE: Real viewing confirmed");

    expect(await page.evaluate(id =>
        window.KGIsFilmWatched(id), watched
    )).toBe(true);

    await root.locator('[data-oscar-filter="unseen"]').click();

    await verify(ordered.slice(1,6),5);
    pass("14 Best Picture and unwatched filters combine");

    await root.locator('[data-oscar-filter="unseen"]').click();

    await verify(ordered.slice(0,6),6);
    pass("15 Disabling local filter restores watched movie");

    await page.evaluate(() =>
        window.KGViewingPreferences.set("collections",true)
    );

    await verify(ordered.slice(1,6),5);

    await expect(root.locator('[data-oscar-filter="unseen"]'))
        .toHaveAttribute("aria-disabled","true");

    pass("16 Global collection preference takes precedence");

    await page.evaluate(() =>
        window.KGViewingPreferences.set("collections",false)
    );

    await verify(ordered.slice(0,6),6);
    pass("17 Global preference reset restores results");

    await root.locator('[data-oscar-filter="best"]').click();
    await verify(ordered.slice(0,6),13);

    await expect(root.locator("#oscar-error")).toBeHidden();

    expect(errors).toEqual([]);
    pass("18 No JavaScript errors");

    expect(checks).toBe(18);

    console.log("TOTAL_CHECKS:",checks);
    console.log("PAGE_ERRORS:",JSON.stringify(errors));
    console.log("RESULT: OSCAR_CATALOG_PASS");
});
