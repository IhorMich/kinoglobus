"use strict";

const { test, expect } = require("../helpers/playwright-fixture.cjs");
const { installHttpMock } = require("../helpers/playwright-http-mock.cjs");
const { createCatalogHttpMock } = require("../helpers/tmdb-http-routes.cjs");
const { API_KEY } = require("../helpers/tmdb-http-mock.cjs");

const title = "Корейские дорамы";
const theme = "tv-krdrama";
const tvHistoryKey = "kgTvCollectionRecentRecommendations";
const movieHistoryKey = "kgMovieCollectionRecentRecommendations";
const seriesId = id => 1_000_000_000_000 + id;
const shows = [989401, 989402, 989403].map((id, index) => ({
    id,
    name: `Roulette fixture ${id}`,
    original_name: `Roulette fixture ${id}`,
    first_air_date: "2020-03-15",
    overview: "Controlled collection roulette fixture",
    origin_country: ["KR"],
    original_language: "ko",
    genre_ids: [18],
    adult: false,
    vote_average: 9 - index / 10,
    vote_count: 600,
    popularity: 50 - index,
    poster_path: null,
    backdrop_path: null
}));
const candidateIds = shows.map(show => seriesId(show.id));
const movieHistory = { itcom: [989401, 989402] };
const otherTvTheme = { "tv-jp": [seriesId(989411)] };

async function installCollectionMock(context) {
    const original = createCatalogHttpMock();
    await installHttpMock(context, { mock: {
        async dispatch(input) {
            const { pathname, searchParams } = new URL(input.url);
            if (pathname === "/3/discover/tv" &&
                searchParams.get("with_origin_country") === "KR" &&
                searchParams.get("with_genres") === "18" &&
                searchParams.get("without_genres") === "10763,10764,10767") {
                return {
                    status: 200,
                    headers: { "content-type": "application/json", "cache-control": "no-store" },
                    body: JSON.stringify({ page: 1, total_pages: 1, total_results: 3, results: shows })
                };
            }
            return original.dispatch(input);
        }
    } });
    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("tmdbKey", JSON.stringify(key));
        }
    }, API_KEY);
}

async function openCollection(page) {
    const response = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, { timeout: 15000 });
    await page.locator("#kg-mode-series").click();
    await expect(page.locator("#kg-series-hub")).toBeVisible();
    await page.locator('[data-view="collections"]:visible').first().click();
    const catalog = page.locator("#view-series-collections");
    await catalog.locator("[data-tv-query]").fill(title);
    await catalog.getByRole("button", { name: title, exact: true }).click();
    const detail = page.locator("#view-collection");
    await expect(detail).toHaveAttribute("data-collection-media", "tv");
    await expect(detail.locator("#cl-count")).toHaveText("Сериалов в подборке: 3");
    const cards = detail.locator('#cl-films [data-act="open"][data-id]');
    return {
        spin: detail.locator("#cl-spin"),
        winner: detail.locator("#cl-result .kg-sh-discovery[data-selected-film]"),
        ids: () => cards.evaluateAll(elements => elements.map(card => Number(card.dataset.id)))
    };
}

function readStorage(page, key) {
    return page.evaluate(key => JSON.parse(localStorage.getItem(key) || "{}"), key);
}

function writeStorage(page, key, value) {
    return page.evaluate(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), { key, value });
}

function setPreference(page, scope, enabled) {
    return page.evaluate(({ scope, enabled }) => window.KGViewingPreferences.set(scope, enabled), { scope, enabled });
}

async function seedWatched(page, count) {
    const watched = Object.fromEntries(shows.slice(0, count).map(show => {
        const id = seriesId(show.id);
        return [id, { ...show, id, _tmdbId: show.id, title: show.name, media_type: "tv" }];
    }));
    await writeStorage(page, "kgSeries.watched", watched);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent("kg:watched-change")));
}

async function choose({ spin, winner }) {
    await expect(spin).toBeEnabled();
    await spin.click();
    await expect(winner).toBeVisible({ timeout: 15000 });
    await expect(spin).toBeEnabled({ timeout: 15000 });
    return Number(await winner.getAttribute("data-selected-film"));
}

test("FT-04.02.7 TV roulette and collection watched filters are independent", async ({ page, context }) => {
    test.setTimeout(120000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installCollectionMock(context);
    const flow = await openCollection(page);
    await expect.poll(flow.ids).toEqual(candidateIds);

    await seedWatched(page, 3);
    await setPreference(page, "roulette", true);
    await flow.spin.click();
    await expect(page.locator("#kg-toast")).toContainText("Все сериалы из выборки уже просмотрены.");
    await expect(flow.winner).toHaveCount(0);
    await expect(flow.spin).toBeEnabled();
    expect(await readStorage(page, tvHistoryKey)).toEqual({});
    await expect.poll(flow.ids).toEqual(candidateIds);
    console.log("PASS: All-watched roulette leaves the catalog list, controls and history intact");

    await seedWatched(page, 2);
    const watchedHistory = await readStorage(page, "kgSeries.watched");
    expect(await choose(flow)).toBe(candidateIds[2]);
    await expect.poll(flow.ids).toEqual(candidateIds);
    console.log("PASS: Roulette picks the only unseen series while the list still shows watched series");

    await setPreference(page, "collections", true);
    await expect.poll(flow.ids).toEqual([candidateIds[2]]);
    await setPreference(page, "roulette", false);
    expect(candidateIds.slice(0, 2)).toContain(await choose(flow));
    await expect.poll(flow.ids).toEqual([candidateIds[2]]);
    expect(await readStorage(page, "kgSeries.watched")).toEqual(watchedHistory);
    console.log("PASS: Disabling the roulette filter allows watched winners while the list filter remains enabled");
});

test("FT-04.02.7 TV roulette records only its own recent recommendations", async ({ page, context }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installCollectionMock(context);
    let flow = await openCollection(page);
    await writeStorage(page, movieHistoryKey, movieHistory);
    await writeStorage(page, tvHistoryKey, otherTvTheme);
    const picks = [];
    for (let i = 0; i < candidateIds.length; i++) {
        picks.push(await choose(flow));
        expect(await readStorage(page, tvHistoryKey)).toEqual({ ...otherTvTheme, [theme]: picks });
    }
    expect([...picks].sort((a, b) => a - b)).toEqual(candidateIds);
    console.log("PASS: The first three TV spins return three different eligible series");

    const repeat = await choose(flow);
    expect(candidateIds).toContain(repeat);
    picks.push(repeat);
    expect(await readStorage(page, tvHistoryKey)).toEqual({ ...otherTvTheme, [theme]: picks });
    console.log("PASS: Roulette can repeat an eligible series after the pool is exhausted");

    flow = await openCollection(page);
    expect(await readStorage(page, tvHistoryKey)).toEqual({ ...otherTvTheme, [theme]: picks });
    console.log("PASS: TV history survives document reload");

    const previous = Array.from({ length: 30 }, (_, index) => seriesId(989500 + index));
    await writeStorage(page, tvHistoryKey, { ...otherTvTheme, [theme]: previous });
    const winner = await choose(flow);
    expect(await readStorage(page, tvHistoryKey)).toEqual({ ...otherTvTheme, [theme]: [...previous.slice(1), winner] });
    expect(await readStorage(page, movieHistoryKey)).toEqual(movieHistory);
    expect(await readStorage(page, "kgSeries.watched")).toEqual({});
    expect(errors).toEqual([]);
    console.log("PASS: The last thirty TV recommendations stay separate from other TV collections, Movie and watched history");
});
