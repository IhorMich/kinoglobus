"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const invalidResponse = {
    ru: "Не удалось получить корректные данные TMDB. Повторите поиск.",
    en: "TMDB returned invalid data. Search again."
};
const movie = {
    id: 985553, title: "Search recovery fixture", original_title: "Search recovery fixture",
    media_type: "movie", adult: false, release_date: "2020-05-01"
};
const query = {
    malformed: "Fixture malformed JSON",
    shape: "Fixture invalid shape",
    partialMalformed: "Fixture partial malformed JSON",
    partialShape: "Fixture partial invalid shape"
};

for (const [locale, message] of Object.entries(invalidResponse)) {
    test(`Global search handles invalid TMDB responses and retries in ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const errors = [];
        const completed = [];
        const queries = new Set(Object.values(query));
        let recoverShape = false;

        page.on("pageerror", error => errors.push(error.message));
        for (const event of ["requestfinished", "requestfailed"]) {
            page.on(event, request => {
                const url = new URL(request.url());
                const term = url.searchParams.get("query");
                if (queries.has(term) && /^\/3\/search\/(movie|tv|person)$/.test(url.pathname)) {
                    completed.push({term, path: url.pathname});
                }
            });
        }
        await installHttpMock(context);
        await page.route(/https:\/\/api\.themoviedb\.org\/3\/search\/(?:movie|tv|person)\?/, route => {
            const url = new URL(route.request().url());
            const term = url.searchParams.get("query");
            if (!queries.has(term)) return route.fallback();
            const movies = url.pathname.endsWith("/movie");
            if (term === query.shape && recoverShape) {
                return route.fulfill({json: {page: 1, total_pages: 1, results: movies ? [movie] : []}});
            }
            if ((term === query.partialMalformed || term === query.partialShape) && movies) {
                return route.fulfill({json: {page: 1, total_pages: 1, results: [movie]}});
            }
            if (term === query.malformed || term === query.partialMalformed) {
                return route.fulfill({contentType: "application/json", body: '{"results":'});
            }
            return route.fulfill({json: {results: {invalid: "not an array"}}});
        });
        await page.addInitScript(({origin, locale}) => {
            if (location.origin !== origin) return;
            localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
            localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
            localStorage.setItem("kgGlobeQuality", "economy");
        }, {origin: LOCAL_ORIGIN, locale});

        expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
        await page.locator("[data-kg-search-open]:visible").first().click();
        const search = page.locator("#kg-global-search");
        const input = search.locator('input[type="search"]');
        const status = search.locator(".kgs-status h2");
        const rows = search.locator("[data-kgs-item]");
        async function waitForSources(term, times = 1) {
            await expect.poll(() =>
                new Set(completed.filter(row => row.term === term).map(row => row.path)).size
            ).toBe(3);
            await expect.poll(() => completed.filter(row => row.term === term).length).toBe(3 * times);
        }

        for (const partial of [query.partialMalformed, query.partialShape]) {
            await input.fill(partial);
            await waitForSources(partial);
            await expect.soft(rows).toHaveCount(1, {timeout: 2000});
            await expect.soft(rows.first()).toContainText(movie.title, {timeout: 2000});
        }

        for (const invalid of [query.malformed, query.shape]) {
            await input.fill(invalid);
            await waitForSources(invalid);
            await expect.soft(status).toHaveText(message, {timeout: 3000});
            await expect(rows).toHaveCount(0);
        }

        recoverShape = true;
        await input.press("Enter");
        await waitForSources(query.shape, 2);
        await expect(rows).toHaveCount(1);
        await expect(rows.first()).toContainText(movie.title);
        await expect(status).toHaveCount(0);
        expect(errors).toEqual([]);
    });
}
