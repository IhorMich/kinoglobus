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

for (const film of ["auto","ru"]) {
test(`Emmy result localization ${film}`,
async ({page, context}) => {

    const expectedLanguage=film==="auto"?"en-US":"ru-RU";

    const expectedFixtureTitle=film==="auto"
        ?"Controlled Emmy English 4259"
        :"Контрольный сериал Эмми 4259";

    const detailLanguages=[];

    const expectedOverview=film==="auto"
        ?"Controlled English Emmy synopsis."
        :"Контрольное русское описание лауреата Эмми.";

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

        const title = url.searchParams.get("language")==="en-US"
            ?`Controlled Emmy English ${id}`
            :`Контрольный сериал Эмми ${id}`;

        const item = {
            ...structuredClone(template),
            id,
            adult:false,
            title,
            name:title,
            overview:url.searchParams.get("language")==="en-US"
                ?"Controlled English Emmy synopsis."
                :"Контрольное русское описание лауреата Эмми.",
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

        if (armed) {
            details.push(id);

            detailLanguages.push(
                url.searchParams.get("language")
            );

            console.log("EMMY_DETAIL_REQUEST:",
                JSON.stringify({
                    id,
                    language:url.searchParams.get("language"),
                    title
                })
            );
        }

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
        ({origin, watched, target, film}) => {

        if (location.origin !== origin) return;

        localStorage.setItem(
            "kgInterfaceLanguage",
            JSON.stringify("en")
        );

        localStorage.setItem(
            "kgFilmLanguage",
            JSON.stringify(film)
        );

        localStorage.setItem(
            "kgGlobeQuality","economy"
        );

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
        target:TARGET_ID,
        film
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

        await expect(page.locator("html"))
            .toHaveAttribute("lang","en");

        await expect.poll(() =>
            page.evaluate(() => filmLocale)
        ).toBe(expectedLanguage);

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

        const extraRequests = [];
        const extraResponses = [];

        const emmySnapshot = await page.evaluate(() =>
            window.KGEmmyWinners.entries.find(
                entry => entry.id === 4259
            )
        );

        require("node:assert/strict").ok(emmySnapshot);

        page.on("request", request => {
            const url = new URL(request.url());

            if (url.hostname === "api.themoviedb.org") {
                extraRequests.push(url.pathname);
            }
        });

        page.on("response", response => {
            const url = new URL(response.url());

            if (
                url.hostname === "api.themoviedb.org" &&
                url.pathname === "/3/tv/4259" &&
                response.status() === 200
            ) {
                extraResponses.push(response.json());
            }
        });


        await expect(launch).toBeEnabled();

        armed = true;

        await clickCentered(launch);

        await expect.poll(
            () => details.length,
            {timeout:120000}
        ).toBeGreaterThan(0);

        expect(details).toContain(TARGET_ID);

        expect(detailLanguages.length)
            .toBeGreaterThan(0);

        expect(detailLanguages.every(language=>
            language===expectedLanguage
        )).toBe(true);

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
            .toHaveText(expectedFixtureTitle);

        await expect(card)
            .toContainText(expectedFixtureTitle);

        await expect(card).toContainText(expectedOverview);

        const otherOverview=film==="auto"
            ?"Контрольное русское описание лауреата Эмми."
            :"Controlled English Emmy synopsis.";

        await expect(card).not.toContainText(otherOverview);

        console.log("PASS: Localized Emmy synopsis");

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

        await expect(awards).toHaveAccessibleName("Emmy winner");

        await expect(launch).toContainText("Explore");

        await expect(page.locator("#go"))
            .toHaveText("Explore");

        pass("Emmy mode preserved");

        expect(errors).toEqual([]);


        const extraExpect = require("@playwright/test").expect;

        const extraAssert = require("node:assert/strict");

        extraAssert.equal(extraResponses.length, 1);

        const fresh = await extraResponses[0];

        extraAssert.equal(fresh.id, 4259);

        console.log("EMMY_EXTRA_PASS: 01 Exact fresh TV identity");

        const title =
            fresh.name ||
            emmySnapshot.film.title;

        const original =
            fresh.original_name ||
            emmySnapshot.film.original_title;

        const expectedTitle =
            title +
            (original && original !== title
                ? ` (${original})`
                : "");

        await extraExpect(
            page.locator("#title")
        ).toHaveText(expectedTitle);

        const release =
            fresh.first_air_date ||
            emmySnapshot.film.release_date;

        const expectedYear = String(
            release || ""
        ).slice(0, 4);

        extraAssert.match(expectedYear, /^\d{4}$/);

        await extraExpect(
            page.locator("#fmeta")
        ).toHaveText(
            new RegExp(
                "^" + expectedYear +
                "(?:\\s*·\\s*\\d+\\s+min\\.?)?$"
            )
        );

        console.log("EMMY_EXTRA_PASS: 02 Fresh title and release year");

        const expectedPoster =
            fresh.poster_path ||
            emmySnapshot.film.poster_path ||
            null;

        if (expectedPoster) {
            await extraExpect(
                page.locator("#poster")
            ).toHaveAttribute(
                "src",
                "https://image.tmdb.org/t/p/w342" +
                expectedPoster
            );
        } else {
            extraAssert.equal(
                await page.locator("#poster")
                    .getAttribute("src"),
                null
            );
        }

        console.log("EMMY_EXTRA_PASS: 03 Fresh or fallback poster");

        const main = emmySnapshot.awards.filter(
            award => [
                "drama", "comedy", "limited",
                "series", "animation"
            ].includes(award.category)
        );

        const award = (
            main.length
                ? main
                : emmySnapshot.awards
        ).at(-1);

        extraAssert.equal(award.category, "drama");
        extraAssert.equal(award.year, 1952);

        const caption =
            "Emmy · Outstanding Drama Series · 1952";

        await extraExpect(
            page.locator("#cmeta")
        ).toHaveText(caption);

        await extraExpect(
            page.locator("#discovery-timestamp")
        ).toHaveText(caption);

        await extraExpect(
            page.locator("#discovery-timestamp")
        ).toBeVisible();

        console.log("EMMY_EXTRA_PASS: 04 Correct visible award caption");

        const tvRequests = extraRequests.filter(
            path => /^\/3\/tv\/\d+(?:\/videos)?$/.test(path)
        );

        extraAssert.deepEqual(
            [...tvRequests].sort(),
            ["/3/tv/4259", "/3/tv/4259/videos"].sort()
        );

        extraAssert.equal(
            extraRequests.some(path =>
                /^\/3\/(?:movie|list|discover)\//.test(path)
            ),
            false
        );

        console.log("EMMY_EXTRA_PASS: 05 Exact detail request budget");

        console.log("EMMY_METADATA:",
            JSON.stringify({
                id: fresh.id,
                title,
                release,
                expectedPoster,
                awardYear: award.year,
                awardCategory: award.category,
                voteAverage: fresh.vote_average,
                voteCount: fresh.vote_count,
                requests: extraRequests
            })
        );

        console.log("EMMY_EXTRA_CHECKS: 5");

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

        console.log("EMMY_DETAIL_LANGUAGES:",
            JSON.stringify(detailLanguages));

        const screen=await page.evaluate(()=>{
            const fields={};

            for(const selector of [
                "#title","#fmeta","#cmeta",
                "#discovery-timestamp","#err",
                "#btn-oscar-laureate",
                "#btn-spin-roulette","#go",
                "#film-details"
            ]){
                const element=document.querySelector(selector);

                fields[selector]=element?{
                    text:element.innerText,
                    aria:element.getAttribute("aria-label"),
                    title:element.getAttribute("title"),
                    visible:element.getClientRects().length>0
                }:null;
            }

            return fields;
        });

        console.log("EMMY_LOCALIZED_SCREEN:",
            JSON.stringify({film,screen}));

        await test.info().attach("emmy-screen",{
            body:JSON.stringify(screen,null,2),
            contentType:"application/json"
        });
    }
});
}
