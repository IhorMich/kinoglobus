"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

const SAFE = {id: 910001, adult: false, title: "Catalog safe film", release_date: "2020-01-03"};
const REVIEWED = {id: 993021, adult: false, title: "Catalog provisional film", release_date: "2020-01-03"};
const MOVIE_ROWS = [SAFE, REVIEWED,
    {id: 993022, adult: true, title: "Catalog excluded flag"},
    {id: 993023, title: "Catalog unclassified"},
    {id: 993024, adult: false, title: "Catalog excluded keyword", keywords: {keywords: [{name: "adult film"}]}}
];
const TV_ROWS = [
    {id: REVIEWED.id, adult: false, name: "Catalog safe series", first_air_date: "2020-01-03"},
    {id: 993025, adult: true, name: "Catalog excluded series"}
];
const PEOPLE_ROWS = [
    {id: 993026, adult: false, name: "Catalog safe cast", known_for_department: "Acting",
        known_for: [SAFE, MOVIE_ROWS[2]]},
    {id: 993027, adult: true, name: "Catalog excluded person"}
];

function json(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

test("FT-10.01 search rejects disallowed rows and closes a card rejected by its details", async ({page, context}) => {
    test.setTimeout(90000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const catalog = createCatalogHttpMock();
    const rowsByPath = new Map([
        ["/3/search/movie", MOVIE_ROWS], ["/3/search/tv", TV_ROWS], ["/3/search/person", PEOPLE_ROWS]
    ]);
    const requests = [];
    const detailPath = `/3/movie/${REVIEWED.id}`;
    const releasedDetails = Promise.withResolvers();

    await installHttpMock(context, {mock: {
        async dispatch(input) {
            const url = new URL(input.url);
            if (rowsByPath.has(url.pathname) && url.searchParams.get("query")?.startsWith("Catalog check")) {
                requests.push({path: url.pathname, includeAdult: url.searchParams.get("include_adult")});
                return json({page: 1, total_pages: 1, results: rowsByPath.get(url.pathname)});
            }
            if (url.pathname === detailPath) {
                requests.push({path: url.pathname, append: url.searchParams.get("append_to_response")});
                await releasedDetails.promise;
                return json({...REVIEWED, keywords: {keywords: [{name: "adult film"}]}});
            }
            return catalog.dispatch(input);
        }
    }});

    try {
        await page.addInitScript(({key, origin}) => {
            if (location.origin !== origin) return;
            localStorage.setItem("tmdbKey", JSON.stringify(key));
            localStorage.setItem("kgGlobeQuality", "economy");
        }, {key: API_KEY, origin: LOCAL_ORIGIN});
        expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});

        await page.locator("[data-kg-search-open]:visible").first().click();
        const search = page.locator("#kg-global-search");
        const input = search.getByRole("searchbox");
        const results = search.locator("[data-kgs-results]");
        const titles = results.locator(".kgs-result-title");
        const readTitles = async () => (await titles.allTextContents()).sort();
        const allowed = [SAFE.title, TV_ROWS[0].name, PEOPLE_ROWS[0].name];
        await input.fill("Catalog check");
        await expect.poll(readTitles).toEqual([...allowed, REVIEWED.title].sort());
        await expect(results).not.toContainText(/Catalog (excluded|unclassified)/);
        expect(requests.filter(item => item.includeAdult === "false").map(item => item.path).sort())
            .toEqual([...rowsByPath.keys()].sort());

        await search.locator("[data-kgs-item]").filter({hasText: REVIEWED.title}).click();
        const dialog = page.locator("dialog.kg-film-dialog");
        await expect(dialog.locator(`[data-selected-film="${REVIEWED.id}"]`)).toBeVisible();
        await expect.poll(() => requests.find(item => item.path === detailPath)?.append?.split(","))
            .toContain("keywords");
        releasedDetails.resolve();

        await expect(dialog).toHaveCount(0);
        await expect(search).toBeVisible();
        await expect.poll(readTitles).toEqual([...allowed].sort());
        await expect(input).toBeFocused();
        await input.fill("Catalog check again");
        await expect.poll(readTitles).toEqual(allowed.sort());
        await expect(results).not.toContainText(REVIEWED.title);

        await search.locator("[data-kgs-item]").and(
            search.getByRole("button", {name: "Открыть фильм " + SAFE.title, exact: true})
        ).click();
        await expect(dialog.locator(`[data-selected-film="${SAFE.id}"]`)).toBeVisible();
        await dialog.locator("[data-kg-film-back]").click();
        await expect(dialog).toHaveCount(0);
        expect(errors).toEqual([]);
    } finally {
        releasedDetails.resolve();
    }
});

test("FT-10.05 Malformed movie metadata leaves other search rows available and recovers on repeat", async ({page, context}) => {
    test.setTimeout(90000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const catalog = createCatalogHttpMock();
    const firstQuery = "Damaged catalog fixture";
    const secondQuery = firstQuery + " again";
    const recoverable = {id: 993031, adult: false, title: "Recovered catalog entry"};
    const malformed = {id: 993032, adult: false, title: "Invalid keyword list", keywords: {keywords: {name: "fixture"}}};

    await installHttpMock(context, {mock: {
        async dispatch(input) {
            const url = new URL(input.url);
            const query = url.searchParams.get("query");
            if (query === firstQuery || query === secondQuery) {
                if (url.pathname === "/3/search/movie") {
                    const keywords = {keywords: query === firstQuery ? [null] : [{name: "drama"}]};
                    return json({results: [null, malformed, {...recoverable, keywords}, SAFE]});
                }
                if (url.pathname === "/3/search/tv" || url.pathname === "/3/search/person") {
                    return json({results: []});
                }
            }
            return catalog.dispatch(input);
        }
    }});

    await page.addInitScript(({key, origin}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify(key));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {key: API_KEY, origin: LOCAL_ORIGIN});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});

    await page.locator("[data-kg-search-open]:visible").first().click();
    const search = page.locator("#kg-global-search");
    const input = search.getByRole("searchbox");
    const titles = search.locator(".kgs-result-title");
    await input.fill(firstQuery);
    await expect(titles).toHaveText([SAFE.title]);
    await input.fill(secondQuery);
    await expect.poll(async () => (await titles.allTextContents()).sort())
        .toEqual([SAFE.title, recoverable.title].sort());
    expect(errors).toEqual([]);
});
