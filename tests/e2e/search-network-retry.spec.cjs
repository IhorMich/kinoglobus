"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

const TERM = "Network recovery fixture";
const ENDPOINTS = ["/3/search/movie", "/3/search/person", "/3/search/tv"];
const TITLE = "Fixture recovered film";
const NETWORK_MESSAGE = "Не удалось подключиться к TMDB. Проверьте соединение и повторите поиск.";

test("FT-10.03 incomplete empty search reports a network failure and retries the same query", async ({page, context}) => {
    test.setTimeout(90000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const base = createCatalogHttpMock();
    const requests = [];
    let phase = "partial";
    await installHttpMock(context, {mock: {
        async dispatch(input) {
            const url = new URL(input.url);
            if (!ENDPOINTS.includes(url.pathname) || url.searchParams.get("query") !== TERM) {
                return base.dispatch(input);
            }
            requests.push({phase, path: url.pathname, query: url.searchParams.get("query")});
            const movie = url.pathname.endsWith("/movie");
            if (phase === "partial" && movie) return {networkAbort: true};
            const status = phase === "unavailable" ? 503 : 200;
            const results = phase === "recovered" && movie ? [{id: 910001, adult: false, title: TITLE}] : [];
            return {status, headers: {"content-type": "application/json"}, body: JSON.stringify({results})};
        }
    }});

    await page.addInitScript(({origin, key}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify(key));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, key: API_KEY});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});

    await page.locator("[data-kg-search-open]:visible").first().click();
    const search = page.locator("#kg-global-search");
    const input = search.getByRole("searchbox");
    const status = search.locator(".kgs-status h2");
    const retry = search.getByRole("button", {name: "Повторить", exact: true});
    await input.fill(TERM);
    await expect(status).toHaveText(NETWORK_MESSAGE);
    await expect(search.locator("[data-kgs-item]")).toHaveCount(0);

    phase = "unavailable";
    await retry.click();
    await expect(status).toHaveText("Ошибка TMDB (503).");
    await expect(input).toHaveValue(TERM);

    phase = "recovered";
    await retry.click();
    await expect(search.locator(".kgs-result-title")).toHaveText(TITLE);
    await expect(input).toHaveValue(TERM);
    await expect(retry).toHaveCount(0);
    for (const phase of ["partial", "unavailable", "recovered"]) {
        expect(requests.filter(row => row.phase === phase).map(row => row.path).sort()).toEqual(ENDPOINTS);
    }
    expect(errors).toEqual([]);
});
