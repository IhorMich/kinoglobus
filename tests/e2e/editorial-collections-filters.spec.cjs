"use strict";

const { test, expect } = require("../helpers/playwright-fixture.cjs");
const { installHttpMock } = require("../helpers/playwright-http-mock.cjs");
const { createCatalogHttpMock } = require("../helpers/tmdb-http-routes.cjs");
const { API_KEY } = require("../helpers/tmdb-http-mock.cjs");

const movieIds = new Set([389, 210479, 486947, 1580, 26388, 13363, 431, 1817, 29917, 220289,
    72113, 56831, 799876, 807196, 471498, 509585, 23963, 333371, 993, 381341]);
const watched = [210479, 29917, 486947];
const watchedSeed = watched.map(id => ({ id, title: `Watched fixture ${id}`, adult: false }));
const stats = new Map([
    [210479, { vote_average: 9.5, popularity: 30 }],
    [29917, { vote_average: 9.1, popularity: 20 }],
    [807196, { vote_average: 8.6, popularity: 80 }],
    [993, { vote_average: 7.9, popularity: 100 }]
]);

async function openEditorialCatalog(page) {
    const response = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, { timeout: 15000 });
    await page.locator('[data-view="collections"]:visible').first().click();
    const catalog = page.locator("#view-collections");
    await expect(catalog).toBeVisible();
    await catalog.locator('#cat-chips [data-f="curated"]').click();
    return catalog;
}

test("FT-04.03.3 editorial catalog finds aliases and authored film titles", async ({ page, context }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context);
    const catalog = await openEditorialCatalog(page);
    const search = catalog.locator("#cat-search");
    const cards = catalog.locator("#cat-grid > .collection-card:visible");
    const ids = () => cards.evaluateAll(elements => elements.map(el => el.dataset.t).sort());

    await search.fill("  ОДНО МЕСТО, ЦЕЛЫЙ МИР! ");
    await expect.poll(ids).toEqual(["single-location"]);
    await search.fill("Single Location Cinema");
    await expect.poll(ids).toEqual(["single-location"]);
    await search.fill("One Last Job");
    await expect.poll(ids).toEqual(["one-last-job"]);
    console.log("PASS: Russian title normalization and both English aliases identify the exact editorial collection");

    await search.fill("Perfetti sconosciuti");
    await expect.poll(ids).toEqual(["single-location"]);
    await search.fill("Последний вальс");
    await expect.poll(ids).toEqual(["one-last-job"]);
    console.log("PASS: Original and localized authored film titles locate their editorial collections");

    await search.fill("японские ужасы");
    await expect(cards).toHaveCount(0);
    await expect(catalog.locator("#cat-empty")).toBeVisible();
    await catalog.locator("#cat-clear").click();
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await expect.poll(ids).toEqual(["one-last-job", "single-location"]);
    console.log("PASS: Search is limited to the curated category and Clear restores the two curated cards");
    expect(errors).toEqual([]);
    console.log("PASS: No page JavaScript errors during editorial search");
});

test("FT-04.03.3 editorial collection combines country, watched and sorting controls", async ({ page, context }) => {
    test.setTimeout(120000);
    const errors = [];
    const requests = [];
    page.on("pageerror", error => errors.push(error.message));
    const original = createCatalogHttpMock();
    await installHttpMock(context, { mock: {
        async dispatch(input) {
            const { pathname, searchParams } = new URL(input.url);
            const id = Number(/^\/3\/movie\/(\d+)$/.exec(pathname)?.[1]);
            if (!movieIds.has(id) || searchParams.get("append_to_response")?.split(",").length > 2) {
                return original.dispatch(input);
            }
            requests.push(id);
            return {
                status: 200,
                headers: { "content-type": "application/json", "cache-control": "no-store" },
                body: JSON.stringify({
                    id, adult: false, title: `Sorting fixture ${id}`, original_language: "en",
                    release_date: "2020-03-15", overview: "Controlled editorial sorting fixture.",
                    vote_average: 7, vote_count: 600, popularity: 10, poster_path: null,
                    ...stats.get(id)
                })
            };
        }
    } });
    await context.addInitScript(({ key, watched }) => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("tmdbKey", JSON.stringify(key));
            localStorage.setItem("watched", JSON.stringify(watched));
        }
    }, { key: API_KEY, watched: watchedSeed });

    const catalog = await openEditorialCatalog(page);
    await catalog.getByRole("button", { name: "Одно место, целый мир", exact: true }).click();
    const detail = page.locator("#view-collection");
    const cards = detail.locator('#cl-films [data-act="open"][data-id]');
    const ids = () => cards.evaluateAll(elements => elements.map(el => Number(el.dataset.id)));
    const country = code => detail.locator(`#cl-cc button[data-cc="${code}"]`);
    const sort = mode => detail.locator(`[data-kg-film-sort="${mode}"]`);
    const setPreference = (scope, enabled) => page.evaluate(({ scope, enabled }) =>
        window.KGViewingPreferences.set(scope, enabled), { scope, enabled });
    await expect(detail.locator('#cl-films [data-id="210479"][data-act="open"]')).toContainText("9,5");
    await expect.poll(() => new Set(requests).size).toBe(20);
    const baseline = requests.length;
    await country("GB").click();
    await expect.poll(ids).toEqual([210479, 29917, 807196, 993]);
    await expect(detail.locator("#cl-count")).toHaveText("20 картин");
    await expect(detail.locator("#cl-films")).toContainText("3 из 3");
    console.log("PASS: Britain shows exactly four authored films, with a filtered list count and unchanged collection total");

    await sort("pop").click();
    await expect(sort("pop")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(ids).toEqual([210479, 993, 807196, 29917]);
    await sort("new").click();
    await expect(sort("new")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(ids).toEqual([210479, 807196, 29917, 993]);
    await sort("rating").click();
    await expect.poll(ids).toEqual([210479, 29917, 807196, 993]);
    console.log("PASS: Rating, popularity and authored dates sort the list while keeping its featured film");

    await setPreference("roulette", true);
    await expect.poll(ids).toEqual([210479, 29917, 807196, 993]);
    expect(await page.evaluate(ids => ids.every(id => window.KGIsFilmWatched(id)), watched)).toBe(true);
    await setPreference("collections", true);
    await expect.poll(ids).toEqual([807196, 993]);
    await expect(detail.locator("#cl-films")).toContainText("1 из 1");
    console.log("PASS: Collection visibility filters watched entries independently of the roulette preference");

    await country("DK").click();
    await expect(cards).toHaveCount(0);
    await expect(detail.locator("#cl-films")).toContainText("В доступной подборке нет непросмотренных фильмов.");
    await setPreference("collections", false);
    await expect.poll(ids).toEqual([486947]);
    await country("").click();
    await expect(cards).toHaveCount(6);
    await expect(detail.locator("#cl-count")).toHaveText("20 картин");
    expect(requests.length).toBe(baseline);
    console.log("PASS: All-watched country is empty, toggling restores it, and resetting country makes no new metadata requests");
    expect(errors).toEqual([]);
    console.log("PASS: No page JavaScript errors during collection controls");
});
