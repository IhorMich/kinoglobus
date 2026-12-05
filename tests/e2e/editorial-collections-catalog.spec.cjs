"use strict";

const { test, expect } = require("../helpers/playwright-fixture.cjs");
const { installHttpMock } = require("../helpers/playwright-http-mock.cjs");

const collections = [
    {
        id: "single-location",
        title: "Одно место, целый мир",
        films: [389, 210479, 486947, 1580, 26388, 13363, 431, 1817, 29917, 220289,
            72113, 56831, 799876, 807196, 471498, 509585, 23963, 333371, 993, 381341]
    },
    {
        id: "one-last-job",
        title: "Последнее дело",
        films: [11371, 11826, 13963, 9526, 33, 339403, 11524, 934, 16958, 11088,
            4836, 6075, 576, 10835, 263115, 12584, 27579, 23168, 6016, 949]
    }
];

test("FT-04.03 editorial collections open from the Movie catalog without a TMDB key", async ({ page, context }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const network = await installHttpMock(context);
    const response = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, { timeout: 15000 });
    expect(await page.evaluate(() => localStorage.getItem("tmdbKey"))).toBeNull();
    await page.locator('[data-view="collections"]:visible').first().click();
    const catalog = page.locator("#view-collections");
    const detail = page.locator("#view-collection");
    await expect(catalog).toBeVisible();
    const chip = catalog.locator('#cat-chips [data-f="curated"]');
    await expect(chip).toHaveText("Необычные подборки (2)");
    await chip.click();
    const visible = catalog.locator("#cat-grid > .collection-card:visible");
    const expected = collections.map(item => item.id).sort();
    const visibleIds = async () => (await visible.evaluateAll(cards => cards.map(card => card.dataset.t))).sort();
    await expect.poll(visibleIds).toEqual(expected);
    console.log("PASS: Editorial category in the Movie catalog contains exactly the two curated collections");

    for (const collection of collections) {
        await visible.locator(".kg-catalog-title button").filter({ hasText: collection.title }).click();
        await expect(detail).toBeVisible();
        await expect(detail).toHaveAttribute("data-collection-media", "movie");
        await expect(detail.getByRole("heading", { name: collection.title, exact: true })).toBeVisible();
        await expect(detail.locator("#cl-count")).toHaveText("20 картин");
        console.log(`PASS: ${collection.id} opens with the correct title and total of 20 films`);

        const cards = detail.locator('#cl-films [data-act="open"][data-id]');
        const more = detail.locator('#cl-films button[data-act="more"]');
        await expect(cards).toHaveCount(6);
        for (const count of [11, 16, 20]) {
            await more.click();
            await expect(cards).toHaveCount(count);
        }
        const ids = await cards.evaluateAll(items => items.map(el => Number(el.dataset.id)).sort((a, b) => a - b));
        expect(ids).toEqual([...collection.films].sort((a, b) => a - b));
        await expect(more).toHaveCount(0);
        console.log(`PASS: ${collection.id} displays every expected film once and stops at 20`);

        await detail.locator('button[data-act="back"]').click();
        await expect(catalog).toBeVisible();
        await expect.poll(visibleIds).toEqual(expected);
    }
    console.log("PASS: Back from either collection preserves the editorial category");
    const curatedDetails = new Set(collections.flatMap(collection => collection.films)
        .map(id => `/3/movie/${id}`));
    const tmdb = network.getJournal().filter(entry => entry.origin === "https://api.themoviedb.org");
    expect(tmdb.filter(entry => curatedDetails.has(entry.pathname))).toEqual([]);
    expect(tmdb.every(entry => entry.status === 401)).toBe(true);
    console.log("PASS: Both curated lists load locally without movie detail requests even when TMDB is unavailable");
    expect(errors).toEqual([]);
    console.log("PASS: No page JavaScript errors");
});
