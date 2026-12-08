"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

async function expectWithinViewport(locator) {
    await expect(locator).toBeVisible();
    await expect.poll(() => locator.evaluate(element => {
        const rect = element.getBoundingClientRect();
        const {clientWidth, clientHeight} = document.documentElement;
        return rect.left >= -2 && rect.top >= -2 &&
            rect.right <= clientWidth + 2 && rect.bottom <= clientHeight + 2;
    }), {message: "The controls must stay within the visible viewport"}).toBe(true);
}

async function expectNoHorizontalOverflow(locator) {
    await expect(locator).toBeVisible();
    const {client, scroll} = await locator.evaluate(element => ({
        client: element.clientWidth, scroll: element.scrollWidth
    }));
    expect(scroll).toBeLessThanOrEqual(client + 2);
}

test("FT-09.05 The main screens and dialogs adapt to live viewport changes", async ({page, context}) => {
    test.setTimeout(90000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context);
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify("en"));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const initial = page.viewportSize();
    const document = page.locator("html");
    const toolbar = page.locator("body > .kg-main-header");
    const nav = page.locator("body > nav.kg-bottom-nav");
    const collections = nav.locator('[data-view="collections"]');
    const movieHome = page.locator("#view-films");
    const movies = page.locator("#view-collections");
    const series = page.locator("#view-series-collections");
    const tvMode = page.getByRole("tab", {name: "TV series", exact: true});

    async function checkScreen(screen, label) {
        await expectNoHorizontalOverflow(screen);
        await expectNoHorizontalOverflow(document);
        await expectWithinViewport(toolbar);
        await expectWithinViewport(nav);
        console.log("FT-09.05 viewport", JSON.stringify({label, ...page.viewportSize()}));
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await checkScreen(movieHome, "home at configured viewport");
    await page.setViewportSize({width: 320, height: 740});
    await expectWithinViewport(collections);
    await collections.click();
    await expect(movies.getByRole("heading", {name: "Themed collections", exact: true})).toBeVisible();
    await checkScreen(movies, "movie collections on a compact portrait");
    await nav.locator('[data-view="home"]').click();
    await expectWithinViewport(tvMode);
    await tvMode.click();
    await collections.click();
    await expect(series.getByRole("heading", {name: "Themed series collections", exact: true})).toBeVisible();
    await checkScreen(series, "series collections on a compact portrait");

    const settings = page.getByRole("dialog", {name: "Settings", exact: true});
    await page.locator('[data-path="nastrojki"]').filter({visible: true}).first().click();
    await expectWithinViewport(settings);
    await expectNoHorizontalOverflow(settings.locator(".kgs-scroll"));
    await page.setViewportSize({width: 740, height: 360});
    await expectWithinViewport(settings);
    await expectNoHorizontalOverflow(settings.locator(".kgs-scroll"));
    const reset = settings.locator("[data-kgs-reset]");
    await reset.scrollIntoViewIfNeeded();
    await expect(reset).toBeInViewport({ratio: 1});
    await reset.click({trial: true});
    const close = settings.locator("[data-kgs-close]");
    await expectWithinViewport(close);
    await close.click();
    await expect(settings).toHaveCount(0);
    await checkScreen(series, "series collections in compact landscape");

    await page.locator("[data-kg-search-open]:visible").first().click();
    const search = page.getByRole("dialog", {name: "Search", exact: true});
    const searchbox = search.getByRole("searchbox");
    await expectWithinViewport(searchbox);
    await page.setViewportSize({width: 320, height: 740});
    await expectWithinViewport(searchbox);
    await expectNoHorizontalOverflow(search.locator(".kgs-body"));
    await search.getByRole("button", {name: "Close search", exact: true}).click();
    await expect(search).toHaveCount(0);

    await page.setViewportSize(initial);
    await checkScreen(series, "series collections after restoring the viewport");
    expect(errors).toEqual([]);
});
