"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

test("FT-09.07 Back unwinds the trailer, movie, search, and section one at a time", async ({page, context}) => {
    test.setTimeout(90000);
    const title = "Итальянский фронтир";
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context);
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});

    const bottomNav = page.locator("body > nav.kg-bottom-nav");
    const collections = page.locator("#view-collections");
    const searchTrigger = page.locator("[data-kg-search-open]:visible").first();
    const search = page.locator("#kg-global-search");
    const input = search.getByRole("searchbox");
    const result = search.locator("[data-kgs-item]").and(
        search.getByRole("button", {name: "Открыть фильм " + title, exact: true})
    );
    const dialog = page.locator("dialog.kg-film-dialog");
    const card = dialog.locator(".kg-film-detail[data-selected-film='910001']");
    const player = card.locator('[data-film-part="trailer"]').first();
    const frame = page.locator("iframe.kg-trailer-frame");

    // This is the handler called by MainActivity when Android delivers Back.
    const back = () => page.evaluate(() => window.KGHandleBack());

    await bottomNav.locator('[data-view="collections"]').click();
    await expect(collections).toBeVisible();

    for (let attempt = 0; attempt < 2; attempt++) {
        await searchTrigger.click();
        await expect(search).toBeVisible();
        await input.fill(title);
        await expect(result).toHaveCount(1);
        await result.click();

        await expect(card).toBeVisible();
        const play = player.locator('[data-trailer-action="play"]');
        await expect(play).toBeVisible();
        await play.click();
        await expect(frame).toHaveCount(1);

        expect(await back()).toBe(true);
        await expect(frame).toHaveCount(0);
        await expect(card).toBeVisible();
        await expect(play).toBeFocused();

        expect(await back()).toBe(true);
        await expect(dialog).toHaveCount(0);
        await expect(search).toBeVisible();
        await expect(input).toHaveValue(title);
        await expect(result).toBeFocused();

        expect(await back()).toBe(true);
        await expect(search).toBeHidden();
        await expect(searchTrigger).toBeFocused();
        await expect(collections).toBeVisible();
        await expect(bottomNav.locator('[aria-current="page"]')).toHaveAttribute("data-view", "collections");
    }

    expect(await back()).toBe(true);
    await expect(page.locator("#view-films")).toBeVisible();
    await expect(collections).toBeHidden();
    expect(await back()).toBe(false);
    expect(errors).toEqual([]);
});
