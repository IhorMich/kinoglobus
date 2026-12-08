"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const networkMessage = "Could not connect to TMDB. Check your internet connection and search again.";
const invalidMessage = "TMDB returned invalid data. Search again.";
const empty = {page: 1, total_pages: 0, total_results: 0, results: []};

async function boot(page, context, media) {
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify("en"));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});

    if (media === "tv") await page.locator("#kg-mode-series").click();
    return errors;
}

async function controlDiscovery(page, media, matches) {
    const requests = [];
    let state = "network";
    await page.route(new RegExp(`^https://api\\.themoviedb\\.org/3/discover/${media}(?:\\?|$)`), route => {
        const {searchParams} = new URL(route.request().url());
        if (!matches(searchParams)) return route.fallback();
        requests.push(state);
        if (state === "network") return route.abort("failed");
        if (state === "malformed") return route.fulfill({contentType: "application/json", body: '{"results":'});
        return route.fulfill({json: empty});
    });
    return {requests, set: value => { state = value; }};
}

for (const media of ["movie", "tv"]) {
    const series = media === "tv";

    test(`Collection ${media} localizes network and malformed-data errors and retries in place`, async ({page, context}) => {
        const mock = await controlDiscovery(page, media, params =>
            params.get("with_origin_country") === "KR" && params.get("with_genres") === "18" &&
            (!series || params.get("without_genres") === "10763,10764,10767"));
        const errors = await boot(page, context, media);
        await page.locator('[data-view="collections"]:visible').first().click();
        const catalog = page.locator(series ? "#view-series-collections" : "#view-collections");
        const id = series ? "tv-krdrama" : "krdrama";
        await catalog.locator(`.collection-card[data-t="${id}"] .kg-catalog-title button`).click();

        const detail = page.locator("#view-collection");
        await expect(detail).toHaveAttribute("data-collection-media", media);
        const list = detail.locator("#cl-films");
        const retry = list.getByRole("button", {name: "Try again", exact: true});
        await expect(list).toContainText(networkMessage);
        expect(mock.requests).toContain("network");

        mock.set("malformed");
        await retry.click();
        await expect(list.getByRole("alert")).toHaveText(invalidMessage);
        expect(mock.requests).toContain("malformed");

        mock.set("empty");
        await retry.click();
        await expect(list.getByRole("status")).toContainText(
            series ? "No matching series were found." : "No matching films found."
        );
        await expect(retry).toHaveCount(0);
        expect(mock.requests).toContain("empty");
        expect(errors).toEqual([]);
    });

    test(`Vibe ${media} localizes network and malformed-data errors and retries in place`, async ({page, context}) => {
        const errors = await boot(page, context, media);
        const mock = await controlDiscovery(page, media, params =>
            params.get("sort_by") === "popularity.desc" && params.get("vote_count.gte") === "30");
        await page.locator('[data-view="collections"]:visible').first().click();
        await page.locator(`[data-collection-route="${series ? "series-mood" : "mood"}"]:visible`).click();
        const mood = series ? "season-case" : "wine";
        const root = page.locator("#view-mood");
        await root.locator(`[data-mood-id="${mood}"]`).click();
        const card = root.locator(`[data-vibe-card="${mood}"]`);
        const message = card.locator("[data-vibe-error]");
        const retry = card.locator("[data-vibe-retry]");
        await expect(message).toHaveText(networkMessage);
        expect(mock.requests).toContain("network");
        await expect(retry).toBeVisible();

        mock.set("malformed");
        await retry.click();
        await expect(message).toHaveText(invalidMessage);
        expect(mock.requests).toContain("malformed");

        mock.set("empty");
        await retry.click();
        await expect(card.locator("[data-vibe-films]")).toContainText(
            series ? "No series found for this mood." : "No films match this vibe."
        );
        await expect(retry).toBeHidden();
        await expect(message).toBeHidden();
        await expect.poll(() => mock.requests.includes("empty")).toBe(true);
        expect(errors).toEqual([]);
    });
}
