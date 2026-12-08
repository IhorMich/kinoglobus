"use strict";

const { test, expect } = require("../helpers/playwright-fixture.cjs");
const { installHttpMock } = require("../helpers/playwright-http-mock.cjs");
const { createCatalogHttpMock } = require("../helpers/tmdb-http-routes.cjs");
const { API_KEY } = require("../helpers/tmdb-http-mock.cjs");

const collections = [
    { id: "tv-kr", country: "KR", genre: "80|9648", rating: 9.8, count: 9 },
    { id: "tv-krdrama", country: "KR", genre: "18", rating: 8.9, count: 100 },
    { id: "tv-jp", country: "JP", genre: "16", rating: 8.9, count: 20 },
    { id: "tv-jpcrime", country: "JP", genre: "80|9648", rating: 7.1, count: 100 },
    { id: "tv-itcrime", country: "IT", genre: "80|9648", rating: 0, count: 0 }
];

async function openCatalog(page, context, mock) {
    await installHttpMock(context, { mock });
    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("tmdbKey", JSON.stringify(key));
        }
    }, API_KEY);

    const response = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, { timeout: 15000 });
    await page.locator("#kg-mode-series").click();
    await expect(page.locator("#kg-series-hub")).toBeVisible();
    await page.locator('[data-view="collections"]:visible').first().click();
    const catalog = page.locator("#view-series-collections");
    await expect(catalog).toBeVisible();
    return catalog;
}

function cardIds(cards) {
    return cards.evaluateAll(elements => elements.map(card => card.dataset.t));
}

test("FT-04.02.4 TV collection search by country, category and genre", async ({ page, context }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const catalog = await openCatalog(page, context);
    const search = catalog.locator("[data-tv-query]");
    const cards = catalog.locator("[data-tv-grid] > .collection-card");
    const sortedIds = async () => (await cardIds(cards)).sort();

    await search.fill("  яПоНиЯ  ");
    await expect.poll(sortedIds).toEqual(["tv-jp", "tv-jpauteur", "tv-jpcrime"]);
    await expect(catalog.locator("[data-tv-spot]")).toBeHidden();
    console.log("PASS: Country name search is case-insensitive, trims whitespace and finds all Japanese collections");

    await catalog.locator('[data-tv-country="KR"]').click();
    await search.fill("Драма и Авторское");
    await expect.poll(sortedIds).toEqual(["tv-krdrama"]);
    console.log("PASS: Category search intersects the country filter");

    await catalog.locator('[data-tv-country=""]').click();
    await search.fill("Мультфильм");
    await expect.poll(sortedIds).toEqual(["tv-jp", "tv-usanimation"]);
    console.log("PASS: Genre name search finds both animation collections");

    await search.press("Escape");
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await expect(cards).toHaveCount(31);
    await expect(catalog.locator("[data-tv-spot]")).toBeVisible();
    console.log("PASS: Escape restores the complete catalog and keeps focus in search");
    expect(errors).toEqual([]);
    console.log("PASS: No page JavaScript errors during search");
});

test("FT-04.02.4 TV collection numeric sorting", async ({ page, context }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const original = createCatalogHttpMock();
    const requests = [];
    const mock = {
        async dispatch(input) {
            const { pathname, searchParams } = new URL(input.url);
            if (pathname !== "/3/discover/tv" ||
                searchParams.get("without_genres") !== "10763,10764,10767") {
                return original.dispatch(input);
            }
            const fixtureIndex = collections.findIndex(row =>
                row.country === searchParams.get("with_origin_country") &&
                row.genre === searchParams.get("with_genres")
            );
            if (fixtureIndex < 0) return original.dispatch(input);
            const fixture = collections[fixtureIndex];
            requests.push(fixture.id);
            const results = fixture.count ? [{
                id: 986001 + fixtureIndex,
                name: `Controlled sort fixture ${fixture.id}`,
                original_name: `Controlled sort fixture ${fixture.id}`,
                first_air_date: "2020-03-15",
                origin_country: [fixture.country],
                genre_ids: fixture.genre.split("|").map(Number),
                adult: false,
                vote_count: 600,
                vote_average: fixture.rating,
                popularity: 100,
                poster_path: null
            }] : [];
            return {
                status: 200,
                headers: { "content-type": "application/json", "cache-control": "no-store" },
                body: JSON.stringify({ page: 1, total_pages: 1, total_results: fixture.count, results })
            };
        }
    };
    const catalog = await openCatalog(page, context, mock);
    const cards = catalog.locator("[data-tv-grid] > .collection-card");
    const sampleIds = new Set(collections.map(row => row.id));
    const sampleOrder = async () => (await cardIds(cards)).filter(id => sampleIds.has(id));
    const sort = mode => catalog.locator(`[data-catalog-sort="${mode}"]`);

    await expect.poll(() => [...new Set(requests)].sort()).toEqual([...sampleIds].sort());
    for (const row of collections.filter(row => row.count > 0)) {
        const card = catalog.locator(`.collection-card[data-t="${row.id}"]`);
        await expect(card.locator('[data-k="r"]')).toContainText(row.rating.toFixed(1).replace(".", ","));
        await expect(card.locator('[data-k="cnt"] strong')).toHaveText(new RegExp(`^${row.count} `));
    }
    await expect(catalog.locator('.collection-card[data-t="tv-itcrime"] [data-k="r"]')).toHaveText("—");
    console.log("PASS: Live mock metadata renders decimal ratings, counts and the empty rating");

    const ratingOrder = await sampleOrder();
    expect(ratingOrder[0]).toBe("tv-kr");
    expect(ratingOrder.slice(1, 3).sort()).toEqual(["tv-jp", "tv-krdrama"]);
    expect(ratingOrder.slice(3)).toEqual(["tv-jpcrime", "tv-itcrime"]);
    console.log("PASS: Default rating sort puts decimal ratings in descending order and empty ratings last");

    await sort("count").click();
    await expect(sort("count")).toHaveAttribute("aria-pressed", "true");
    const countOrder = await sampleOrder();
    expect(countOrder.slice(0, 2).sort()).toEqual(["tv-jpcrime", "tv-krdrama"]);
    expect(countOrder.slice(2)).toEqual(["tv-jp", "tv-kr", "tv-itcrime"]);
    console.log("PASS: Count sort orders 100, 100, 20, 9 and zero numerically");

    await sort("rating").click();
    await expect(sort("rating")).toHaveAttribute("aria-pressed", "true");
    const restoredOrder = await sampleOrder();
    expect(restoredOrder[0]).toBe("tv-kr");
    expect(restoredOrder.slice(1, 3).sort()).toEqual(["tv-jp", "tv-krdrama"]);
    expect(restoredOrder.slice(3)).toEqual(["tv-jpcrime", "tv-itcrime"]);
    await expect(cards).toHaveCount(31);
    console.log("PASS: Returning to rating sort preserves the full catalog and the rating order");
    expect(errors).toEqual([]);
    console.log("PASS: No page JavaScript errors during numeric sorting");
});
