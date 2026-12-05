"use strict";

const { test, expect } = require("../helpers/playwright-fixture.cjs");
const { installHttpMock } = require("../helpers/playwright-http-mock.cjs");

const historyKey = "kgMovieCollectionRecentRecommendations";
const watched = [210479, 29917].map(id => ({ id, title: `Watched fixture ${id}`, adult: false }));

async function openEditorialCatalog(page, context) {
    await installHttpMock(context);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const response = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, { timeout: 15000 });
    await page.locator('[data-view="collections"]:visible').first().click();
    const catalog = page.locator("#view-collections");
    await expect(catalog).toBeVisible();
    await catalog.locator('#cat-chips [data-f="curated"]').click();
    return catalog;
}

async function openCollection(page, catalog, title) {
    await catalog.getByRole("button", { name: title, exact: true }).click();
    const detail = page.locator("#view-collection");
    await expect(detail).toBeVisible();
    await expect(detail.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(detail.locator("#cl-count")).toHaveText("20 картин");
    return detail;
}

function history(page) {
    return page.evaluate(key => JSON.parse(localStorage.getItem(key) || "{}"), historyKey);
}

async function choose(detail) {
    const spin = detail.locator("#cl-spin");
    const winner = detail.locator("#cl-result [data-kg-inline-film][data-selected-film]");
    await expect(spin).toBeEnabled();
    await spin.click();
    await expect(winner).toBeVisible({ timeout: 15000 });
    await expect(spin).toBeEnabled();
    return Number(await winner.getAttribute("data-selected-film"));
}

function country(detail, code) {
    return detail.locator(`#cl-cc button[data-cc="${code}"]`);
}

test("FT-04.03.4 editorial roulette respects authored country and watched history", async ({ page, context }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await context.addInitScript(watched => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("watched", JSON.stringify(watched));
        }
    }, watched);
    const catalog = await openEditorialCatalog(page, context);
    const first = await openCollection(page, catalog, "Одно место, целый мир");
    expect(await page.evaluate(ids => ids.every(id => window.KGIsFilmWatched(id)), watched.map(film => film.id)))
        .toBe(true);
    await page.evaluate(() => window.KGViewingPreferences.set("roulette", true));
    await country(first, "GB").click();
    await expect(first.locator('#cl-films [data-act="open"]')).toHaveCount(4);
    const firstPick = await choose(first);
    const secondPick = await choose(first);
    const expected = [993, 807196];
    expect([firstPick, secondPick].sort((a, b) => a - b)).toEqual(expected);
    console.log("PASS: Roulette first selects both unwatched British films without repeating while the list still contains four");

    const repeat = await choose(first);
    expect(expected).toContain(repeat);
    const firstHistory = [firstPick, secondPick, repeat];
    expect(await history(page)).toEqual({ "single-location": firstHistory });
    console.log("PASS: A repeat is allowed only after both eligible films have been recommended");

    await first.locator('button[data-act="back"]').click();
    await expect(catalog).toBeVisible();
    const second = await openCollection(page, catalog, "Последнее дело");
    await country(second, "HK").click();
    expect(await choose(second)).toBe(10835);
    expect(await history(page)).toEqual({ "single-location": firstHistory, "one-last-job": [10835] });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("watched")).map(film => film.id)))
        .toEqual(watched.map(film => film.id));
    console.log("PASS: The two editorial collections keep independent recommendations and do not write watched history");
    expect(errors).toEqual([]);
    console.log("PASS: No page JavaScript errors during editorial roulette");
});

test("FT-04.03.4 closing editorial cards restores the list or roulette control", async ({ page, context }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const catalog = await openEditorialCatalog(page, context);
    const detail = await openCollection(page, catalog, "Одно место, целый мир");
    const list = detail.locator("#cl-films");
    const cards = list.locator('[data-act="open"][data-id]');
    const more = list.locator('button[data-act="more"]');
    for (const count of [11, 16, 20]) {
        await more.click();
        await expect(cards).toHaveCount(count);
    }
    const ids = await cards.evaluateAll(elements => elements.map(el => el.dataset.id));
    const id = Number(ids.at(-2));
    const opener = list.locator(`[data-act="open"][data-id="${id}"]`);
    await opener.evaluate(button => {
        button.scrollIntoView({ block: "center", behavior: "instant" });
        button.addEventListener("click", () => { window.editorialTestOpeningScroll = window.scrollY; }, { once: true });
    });
    await opener.click();
    const before = await page.evaluate(() => window.editorialTestOpeningScroll);
    expect(before).toBeGreaterThan(100);
    const card = list.locator(`[data-kg-inline-film][data-selected-film="${id}"]`);
    await expect(card).toBeVisible();
    await card.locator('[data-act="close-film"]').click();
    await expect(card).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect.poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThanOrEqual(12);
    console.log("LIST_SCROLL:", before, await page.evaluate(() => window.scrollY));
    expect(await cards.evaluateAll(elements => elements.map(el => el.dataset.id))).toEqual(ids);
    console.log("PASS: Closing a film card restores the opener, scroll and expansion of all twenty films");

    await country(detail, "IT").click();
    const spin = detail.locator("#cl-spin");
    expect(await choose(detail)).toBe(381341);
    const winner = detail.locator('#cl-result [data-kg-inline-film][data-selected-film="381341"]');
    await winner.locator('[data-act="close-film"]').click();
    await expect(winner).toHaveCount(0);
    await expect(spin).toBeFocused();
    await expect(spin).toBeEnabled();
    await expect(detail.locator("#cl-reel")).toBeVisible();
    expect(await history(page)).toEqual({ "single-location": [381341] });
    console.log("PASS: Closing the roulette film keeps the reel, returns focus to Spin and records only one recommendation");

    await detail.locator('button[data-act="back"]').click();
    await expect(catalog).toBeVisible();
    await expect(catalog.locator("#cat-grid > .collection-card:visible")).toHaveCount(2);
    expect(errors).toEqual([]);
    console.log("PASS: Back returns to the curated category with no page JavaScript errors");
});
