"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

const ID = 910001;
const TITLE = 'Фильм <mark>Название</mark> & "Кино"';
const OVERVIEW = 'Описание <samp>сцены</samp>, 2 < 3 и 4 > 3.';
const TAGLINE = "Каждый знак важен & каждый символ остаётся.";
const FILM = {id: ID, adult: false, title: TITLE, original_title: TITLE,
    overview: OVERVIEW, tagline: TAGLINE, release_date: "2020-01-03"};

function json(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

test("FT-10.07 Titles and descriptions stay literal in search, film details, and bookmark confirmation", async ({page, context}) => {
    test.setTimeout(90000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const base = createCatalogHttpMock();
    await installHttpMock(context, {mock: {
        async dispatch(input) {
            const url = new URL(input.url);
            if (url.pathname === `/3/movie/${ID}`) return json(FILM);
            if (url.searchParams.get("query") === TITLE &&
                ["/3/search/movie", "/3/search/tv", "/3/search/person"].includes(url.pathname)) {
                return json({results: url.pathname.endsWith("/movie") ? [FILM] : []});
            }
            return base.dispatch(input);
        }
    }});

    await page.emulateMedia({reducedMotion: "reduce"});
    await page.addInitScript(({origin, key}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify(key));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, key: API_KEY});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});

    await page.locator("[data-kg-search-open]:visible").first().click();
    const search = page.locator("#kg-global-search");
    await search.getByRole("searchbox").fill(TITLE);
    const result = search.locator("[data-kgs-item]").and(
        search.getByRole("button", {name: "Открыть фильм " + TITLE, exact: true})
    );
    await expect(result.locator(".kgs-result-title")).toHaveText(TITLE);
    await expect(result.locator("mark")).toHaveCount(0);
    await result.click();

    const dialog = page.locator("dialog.kg-film-dialog[open]");
    const heading = dialog.locator("[data-kg-film-title]");
    const description = dialog.locator("[data-kg-film-description]");
    await expect(heading).toHaveText(TITLE);
    await expect(description).toContainText(OVERVIEW);
    await expect(description.locator("blockquote")).toHaveText(`«${TAGLINE}»`);
    await expect(dialog.locator("mark, samp")).toHaveCount(0);

    const bookmark = dialog.locator(`[data-kg-bookmark="${ID}"]`);
    await bookmark.click();
    await expect(bookmark).toHaveAttribute("aria-pressed", "true");
    await bookmark.focus();
    await page.keyboard.press("Enter");
    const confirmation = page.locator("dialog.kg-confirm-dialog[open]");
    await expect(confirmation.locator("p")).toHaveText(TITLE);
    await expect(confirmation.locator("mark")).toHaveCount(0);
    await confirmation.locator("[data-removal-cancel]").click();
    await expect(confirmation).toHaveCount(0);
    await expect(bookmark).toBeFocused();
    await expect(bookmark).toHaveAttribute("aria-pressed", "true");
    await dialog.locator("[data-kg-film-back]").click();
    await expect(dialog).toHaveCount(0);
    await expect(result).toBeFocused();
    expect(errors).toEqual([]);
});
