"use strict";

const fs = require("node:fs");
const vm = require("node:vm");

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const fixture = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/series.json", "utf8"
));

const template = fixture.series.find(
    x => x.id === 920001
).details;

const sandbox = {window:{}};

vm.createContext(sandbox);

vm.runInContext(
    fs.readFileSync("emmy-winners.js", "utf8"),
    sandbox
);

const entries = sandbox.window.KGEmmyWinners.entries;

const OFFSET = 1000000000000;
const TARGET_ID = 4259;
const TARGET_NORMALIZED = OFFSET + TARGET_ID;
const RECENT_KEY = "kgSeries.emmy.recent.v1";

const registry = new Set(
    entries.map(e => Number(e.id))
);

const excluded = entries.filter(
    e => e.id !== TARGET_ID
);

const watched = Object.fromEntries(
    excluded.map(e => {
        const id = OFFSET + e.id;
        return [id, {
            ...e.film,
            id,
            _tmdbId:e.id,
            media_type:"tv",
            watchedAt:"2026-01-01T12:00:00.000Z"
        }];
    })
);

test("FT-03.08.6.2 Emmy watched history",
async ({page, context}) => {

    test.setTimeout(180000);

    let checks = 0;
    let armed = false;

    const errors = [];
    const requests = [];
    const details = [];

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    page.on("pageerror", e =>
        errors.push(e.message)
    );

    page.on("request", request => {
        if (!armed || request.method() !== "GET")
            return;

        const url = new URL(request.url());

        if (url.hostname === "api.themoviedb.org")
            requests.push(url.pathname);
    });

    await installHttpMock(context);

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route => {

        const url = new URL(route.request().url());

        const match = url.pathname.match(
            /^\/3\/tv\/(\d+)$/
        );

        if (!match ||
            route.request().method() !== "GET")
            return route.fallback();

        const id = Number(match[1]);

        if (!registry.has(id))
            return route.fallback();

        const title = `FT030862 Emmy ${id}`;

        const item = {
            ...structuredClone(template),
            id,
            adult:false,
            title,
            name:title,
            original_title:title,
            original_name:title,
            first_air_date:"2020-06-15",
            release_date:"2020-06-15",
            origin_country:["US"],
            production_countries:[
                {iso_3166_1:"US",name:"United States"}
            ],
            vote_average:8,
            vote_count:1000
        };

        if (armed) details.push(id);

        await route.fulfill({
            status:200,
            contentType:"application/json",
            headers:{
                "access-control-allow-origin":"*"
            },
            body:JSON.stringify(item)
        });
    });

    await page.addInitScript(
        ({origin, watched, target}) => {

        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.setItem(
            "kgSeries.watched",
            JSON.stringify(watched)
        );

        localStorage.setItem(
            "seen",
            JSON.stringify([target])
        );

        localStorage.setItem(
            "kgSeries.emmy.recent.v1",
            JSON.stringify([])
        );

    }, {
        origin:LOCAL_ORIGIN,
        watched,
        target:TARGET_ID
    });

    async function clickCentered(locator) {
        await locator.evaluate(el =>
            el.scrollIntoView({
                block:"center",
                inline:"nearest",
                behavior:"instant"
            })
        );
        await locator.click();
    }

    const history = () => page.evaluate(() => ({
        movieSeen:localStorage.getItem("seen"),
        movieWatched:localStorage.getItem("watched"),
        tvWatched:localStorage.getItem("kgSeries.watched")
    }));

    try {

        expect(registry.size).toBe(443);
        expect(registry.has(TARGET_ID)).toBe(true);
        expect(Object.keys(watched)).toHaveLength(442);

        pass("Deterministic registry and history prepared");

        const response = await page.goto("/", {
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(page.locator("html"))
            .not.toHaveClass(/kg-launch-pending/, {
                timeout:15000
            });

        await expect(page.locator("#kg-launch-splash"))
            .toHaveCount(0,{timeout:15000});

        pass("Application loaded");

        await clickCentered(
            page.locator("#kg-mode-series")
        );

        await expect.poll(() =>
            page.evaluate(() => window.KGSeries.active)
        ).toBe(true);

        pass("TV mode activated");

        const state = await page.evaluate(
            ({offset,target}) => {

            const ids = window.KGEmmyWinners.entries
                .map(e => offset + e.id);

            return {
                total:ids.length,
                watched:ids.filter(id =>
                    window.KGSeries.isWatched(id)
                ),
                available:ids.filter(id =>
                    !window.KGSeries.isWatched(id)
                ),
                movieSeen:JSON.parse(
                    localStorage.getItem("seen")
                ),
                targetWatched:
                    window.KGSeries.isWatched(target)
            };

        }, {
            offset:OFFSET,
            target:TARGET_NORMALIZED
        });

        expect(state.total).toBe(443);
        expect(state.watched).toHaveLength(442);

        pass("All 442 watched series recognized");

        expect(state.available).toEqual([
            TARGET_NORMALIZED
        ]);

        expect(state.targetWatched).toBe(false);

        pass("Exactly one unwatched series remains");

        expect(state.movieSeen).toContain(TARGET_ID);
        expect(state.targetWatched).toBe(false);

        pass("Movie and TV identities remain independent");

        const before = await history();

        const awards = page.locator(
            "#btn-oscar-laureate"
        );

        const launch = page.locator(
            "#btn-spin-roulette"
        );

        await clickCentered(awards);

        await expect(awards)
            .toHaveAttribute("aria-pressed","true");

        pass("Emmy selected through real UI");

        await expect(launch).toBeEnabled();

        armed = true;

        await clickCentered(launch);

        await expect.poll(
            () => details.length,
            {timeout:120000}
        ).toBeGreaterThan(0);

        expect(details).toContain(TARGET_ID);

        pass("Exact unwatched series details requested");

        expect([...new Set(details)]).toEqual([
            TARGET_ID
        ]);

        pass("No watched laureate details requested");

        await expect(launch).toBeEnabled({
            timeout:120000
        });

        await expect(page.locator("#go")).toBeEnabled();

        pass("Search controls unlocked");

        await expect(page.locator("#err")).toHaveText("");

        pass("No search error");

        const card = page.locator("#film-details");

        await expect(card).toBeVisible({
            timeout:30000
        });

        await expect(page.locator("#title"))
            .toHaveText(`FT030862 Emmy ${TARGET_ID}`);

        await expect(card)
            .toContainText(`FT030862 Emmy ${TARGET_ID}`);

        pass("Exact unwatched Emmy series displayed");

        expect(requests).toContain(
            `/3/tv/${TARGET_ID}`
        );

        expect(requests.filter(path =>
            /^\/3\/movie\//.test(path) ||
            /^\/3\/list\//.test(path) ||
            /^\/3\/discover\/(movie|tv)$/.test(path)
        )).toEqual([]);

        pass("Correct media routing without Oscar requests");

        await expect.poll(() =>
            page.evaluate(key =>
                JSON.parse(
                    localStorage.getItem(key) || "[]"
                ),
                RECENT_KEY
            )
        ).toEqual([TARGET_NORMALIZED]);

        pass("Successful Emmy recommendation remembered");

        expect(await history()).toEqual(before);

        pass("Recommendation does not modify watched history");

        await expect.poll(() =>
            page.evaluate(() =>
                window.MovenGlobe?.isSpinning
            ),
            {timeout:15000}
        ).toBe(false);

        pass("Globe stopped");

        await expect(awards)
            .toHaveAttribute("aria-pressed","true");

        pass("Emmy mode preserved");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(18);

        console.log("CHECKS:",checks);
        console.log("WATCHED_EXCLUDED:",442);
        console.log("SELECTED_RAW_ID:",TARGET_ID);
        console.log("SELECTED_NORMALIZED_ID:",
            TARGET_NORMALIZED);
        console.log("EMMY_WATCHED_HISTORY: PASS");

    } finally {
        console.log("REQUESTS:",
            JSON.stringify(requests));
        console.log("DETAILS:",
            JSON.stringify(details));
        console.log("PAGE_ERRORS:",
            JSON.stringify(errors));
    }
});
