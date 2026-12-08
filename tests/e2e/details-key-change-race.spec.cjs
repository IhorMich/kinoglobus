"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

const NEW_KEY = "moven-replacement-fixture-key";
const ID = 993081;
const TITLE = "Fixture key change film";
const FILM = {id: ID, adult: false, title: TITLE, release_date: "2020-01-03"};
const OLD_OVERVIEW = "Description from the previous request.";
const NEW_OVERVIEW = "Description from the current request.";

function json(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

test("FT-10.08 Late details from the previous key cannot replace the current cached card", async ({page, context}) => {
    test.setTimeout(90000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const base = createCatalogHttpMock();
    const oldResponse = Promise.withResolvers();
    const detailKeys = [];
    await installHttpMock(context, {mock: {
        async dispatch(input) {
            const url = new URL(input.url);
            if (url.searchParams.get("query") === TITLE &&
                ["/3/search/movie", "/3/search/tv", "/3/search/person"].includes(url.pathname)) {
                return json({results: url.pathname.endsWith("/movie") ? [FILM] : []});
            }
            if (url.pathname === `/3/movie/${ID}`) {
                const key = url.searchParams.get("api_key");
                detailKeys.push(key);
                if (key === API_KEY) await oldResponse.promise;
                return json({...FILM, overview: key === API_KEY ? OLD_OVERVIEW : NEW_OVERVIEW});
            }
            return base.dispatch(input);
        }
    }});

    try {
        await page.emulateMedia({reducedMotion: "reduce"});
        await page.addInitScript(({origin, key}) => {
            if (location.origin !== origin) return;
            localStorage.setItem("tmdbKey", JSON.stringify(key));
            localStorage.setItem("kgGlobeQuality", "economy");
        }, {origin: LOCAL_ORIGIN, key: API_KEY});
        expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});

        const search = page.locator("#kg-global-search");
        const dialog = page.locator("dialog.kg-film-dialog[open]");
        const description = dialog.locator("[data-kg-film-description]");
        async function openCard() {
            if (!(await search.isVisible())) {
                await page.locator("[data-kg-search-open]:visible").first().click();
                await search.getByRole("searchbox").fill(TITLE);
            }
            await search.locator("[data-kgs-item]").and(
                search.getByRole("button", {name: "Открыть фильм " + TITLE, exact: true})
            ).click();
            await expect(dialog.locator(`[data-selected-film="${ID}"]`)).toBeVisible();
        }
        async function closeCard() {
            await dialog.locator("[data-kg-film-back]").click();
            await expect(dialog).toHaveCount(0);
        }

        await openCard();
        await expect.poll(() => detailKeys).toEqual([API_KEY]);
        // Join the initial request so the test can wait until the application consumes the response.
        await page.evaluate(id => {
            window.ft1008OldDetails = window.KGCountryApp.getFilmDetails(id);
        }, ID);
        await closeCard();
        await search.locator("[data-kgs-close]").click();

        await page.locator('[data-path="nastrojki"]:visible').first().click();
        const settings = page.locator("#settings[open]");
        await settings.locator("#kgs-token").fill(NEW_KEY);
        await settings.locator("[data-kgs-save]").click();
        await expect(settings.locator("#kgs-token")).toHaveValue("");
        await settings.locator("[data-kgs-close]").click();

        await openCard();
        await expect(description).toContainText(NEW_OVERVIEW);
        expect(detailKeys).toEqual([API_KEY, NEW_KEY]);
        oldResponse.resolve();
        expect(await page.evaluate(async () => (await window.ft1008OldDetails).overview)).toBe(OLD_OVERVIEW);
        await expect(description).toContainText(NEW_OVERVIEW);

        await closeCard();
        await openCard();
        await expect(description).toContainText(NEW_OVERVIEW);
        expect(detailKeys).toEqual([API_KEY, NEW_KEY]);
        expect(errors).toEqual([]);
    } finally {
        oldResponse.resolve();
    }
});
