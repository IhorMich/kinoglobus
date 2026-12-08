"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

const QUERY = "Offline recovery fixture";
const ENDPOINTS = ["/3/search/movie", "/3/search/person", "/3/search/tv"];
const TITLE = "Fixture recovered offline";
const MOVIE = {id: 910001, adult: false, title: TITLE};
const OFFLINE_MESSAGE = "Не удалось подключиться к TMDB. Проверьте соединение и повторите поиск.";

test("FT-10.06 Local settings work offline and the same search recovers when the connection returns", async ({page, context}) => {
    test.setTimeout(90000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const base = createCatalogHttpMock();
    let offline = false;
    const onlineSearches = [];
    await installHttpMock(context, {mock: {
        async dispatch(input) {
            // Fulfilled mock routes can bypass browser offline emulation.
            if (offline) return {networkAbort: true};
            const url = new URL(input.url);
            if (ENDPOINTS.includes(url.pathname) && url.searchParams.get("query") === QUERY) {
                onlineSearches.push(url.pathname);
                const results = url.pathname.endsWith("/movie") ? [MOVIE] : [];
                return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify({results})};
            }
            return base.dispatch(input);
        }
    }});

    await page.emulateMedia({reducedMotion: "reduce"});
    await page.addInitScript(({origin, key}) => {
        if (location.origin !== origin || localStorage.getItem("ft1006Initialized")) return;
        localStorage.setItem("tmdbKey", JSON.stringify(key));
        localStorage.setItem("kgGlobeQuality", "economy");
        localStorage.setItem("kgBookmarks", JSON.stringify([910002]));
        localStorage.setItem("ft1006Initialized", "true");
    }, {origin: LOCAL_ORIGIN, key: API_KEY});

    async function boot(reload = false) {
        const options = {waitUntil: "domcontentloaded"};
        const response = await (reload ? page.reload(options) : page.goto("/", options));
        expect(response.status()).toBe(200);
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    }
    const readBookmarks = () => page.evaluate(() => JSON.parse(localStorage.getItem("kgBookmarks")));
    await boot();
    const before = await readBookmarks();
    expect(before).toEqual([910002]);
    expect(await page.evaluate(() => navigator.onLine)).toBe(true);

    const root = page.locator("html");
    const settings = page.locator("#settings[open]");
    const search = page.locator("#kg-global-search");
    const input = search.getByRole("searchbox");
    const retry = search.getByRole("button", {name: "Повторить", exact: true});

    offline = true;
    await context.setOffline(true);
    try {
        expect(await page.evaluate(async () => {
            try {
                await fetch("/__health", {cache: "no-store"});
                return {online: navigator.onLine, requestFailed: false};
            } catch {
                return {online: navigator.onLine, requestFailed: true};
            }
        })).toEqual({online: false, requestFailed: true});

        await page.locator('[data-path="nastrojki"]:visible').first().click();
        await settings.locator('[data-kgs-theme="steel"]').click();
        await expect(root).toHaveAttribute("data-kg-theme", "steel");
        await expect(settings.locator('[data-kgs-theme="steel"]')).toHaveAttribute("aria-pressed", "true");
        await settings.locator("[data-kgs-close]").click();

        await page.locator("[data-kg-search-open]:visible").first().click();
        await input.fill(QUERY);
        await expect(search.locator(".kgs-status h2")).toHaveText(OFFLINE_MESSAGE);
        await expect(retry).toBeVisible();
        await expect(input).toHaveValue(QUERY);
        expect(await readBookmarks()).toEqual(before);
    } finally {
        await context.setOffline(false);
        offline = false;
    }

    expect(await page.evaluate(() => navigator.onLine)).toBe(true);
    await retry.click();
    await expect(search.locator(".kgs-result-title")).toHaveText(TITLE);
    await expect(input).toHaveValue(QUERY);
    expect(onlineSearches.sort()).toEqual(ENDPOINTS);
    expect(await readBookmarks()).toEqual(before);

    await boot(true);
    await expect(root).toHaveAttribute("data-kg-theme", "steel");
    expect(await readBookmarks()).toEqual(before);
    expect(errors).toEqual([]);
});
