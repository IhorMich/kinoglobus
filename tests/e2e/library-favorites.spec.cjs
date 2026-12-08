"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992860;
const TV_KEY = 1_000_000_000_000 + ID;
const MOVIE = {id: ID, title: "Январская тишина", media_type: "movie", adult: false, release_date: "2020-01-03"};
const SERIES = {id: ID, name: "Январские дороги", media_type: "tv", adult: false, first_air_date: "2022-01-03"};

function reply(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}) {
    const base = createCatalogHttpMock();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                const query = url.searchParams.get("query");
                if (url.pathname === "/3/search/movie" && query === MOVIE.title) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [MOVIE]});
                }
                if (url.pathname === "/3/search/tv" && query === SERIES.name) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [SERIES]});
                }
                if (url.pathname === `/3/movie/${ID}`) return reply(MOVIE);
                if (url.pathname === `/3/tv/${ID}`) return reply({...SERIES, seasons: []});
                if (new RegExp(`^/3/(tv|movie)/${ID}/(recommendations|similar|videos)$`).test(url.pathname)) {
                    return reply({results: []});
                }
                return base.dispatch(input);
            }
        }
    });
    await page.addInitScript(({origin, id}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (!localStorage.getItem("ft0601Initialized")) {
            localStorage.setItem("kgBookmarks", JSON.stringify([id]));
            localStorage.setItem("ft0601Initialized", "true");
        }
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
            if (window.rejectFavoriteWrite && this === localStorage && key === "kgFavorites.v1") {
                throw new DOMException("Test quota error", "QuotaExceededError");
            }
            return write.call(this, key, value);
        };
    }, {origin: LOCAL_ORIGIN, id: ID});
    const search = page.locator("#kg-global-search");
    const detail = page.locator("dialog.kg-film-dialog[open]");
    const profile = page.locator("#kg-profile[open]");
    const favorites = page.locator("#kg-favorites[open]");

    async function boot({reload = false} = {}) {
        const options = {waitUntil: "domcontentloaded"};
        const response = await (reload ? page.reload(options) : page.goto("/", options));
        expect(response.status()).toBe(200);
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 20000});
    }

    await boot();
    return {
        favorites, profile, errors, boot,
        async openCard(name, id, type) {
            if (!(await search.isVisible())) {
                await page.locator("[data-kg-search-open]:visible").first().click();
            }
            await search.locator('input[type="search"]').fill(name);
            const result = search.locator("[data-kgs-item]").and(
                search.getByRole("button", {name: `Открыть ${type} ${name}`, exact: true})
            );
            await expect(result).toHaveCount(1, {timeout: 15000});
            await result.click();
            const card = detail.locator(`[data-selected-film="${id}"]`);
            await expect(card).toBeVisible();
            return card;
        },
        async closeCard() {
            await detail.locator("[data-kg-film-back]").click();
            await expect(detail).toHaveCount(0);
        },
        async openLibrary() {
            if (await search.isVisible()) await search.locator("[data-kgs-close]").click();
            await page.evaluate(() => window.KGStartDemoSession("", "MOVEN FT06"));
            await expect(profile).toBeVisible();
            await profile.locator('[data-profile-action="favorites"]').click();
            await expect(favorites).toBeVisible();
        }
    };
}

function heart(card, id) {
    return card.locator(`[data-kg-favorite="${id}"]`);
}

async function exactRecords(page, expected) {
    await expect.poll(() => page.evaluate(() => Object.values(
        JSON.parse(localStorage.getItem("kgFavorites.v1") || "{}")
    ).map(({id, media_type}) => ({id, media_type})).sort((a, b) => a.id - b.id))).toEqual(expected);
}

async function exactRows(favorites, ids) {
    await expect.poll(() => favorites.locator(".kg-favorites-open").evaluateAll(buttons =>
        buttons.map(button => Number(button.dataset.favoriteOpen)).sort((a, b) => a - b)
    )).toEqual(ids);
}

const movieRecord = {id: ID, media_type: "movie"};
const seriesRecord = {id: TV_KEY, media_type: "tv"};

test("FT-06.01 Favorite library keeps movie and series with the same TMDB ID independent", async ({page, context}) => {
    test.setTimeout(80000);
    const ui = await setup({page, context});
    const movie = await ui.openCard(MOVIE.title, ID, "фильм");
    await expect(heart(movie, ID)).toHaveAttribute("aria-pressed", "false");
    await heart(movie, ID).click();
    await expect(heart(movie, ID)).toHaveAttribute("aria-pressed", "true");
    await ui.closeCard();

    const series = await ui.openCard(SERIES.name, TV_KEY, "сериал");
    await expect(heart(series, TV_KEY)).toHaveAttribute("aria-pressed", "false");
    await heart(series, TV_KEY).click();
    await expect(heart(series, TV_KEY)).toHaveAttribute("aria-pressed", "true");
    await exactRecords(page, [movieRecord, seriesRecord]);
    await ui.closeCard();
    pass("The two title cards save independent movie and normalized TV identities");

    await ui.openLibrary();
    const favorites = ui.favorites;
    await expect(ui.profile.locator('[data-profile-count="favorites"]')).toHaveText("2");
    await expect(favorites.locator("[data-favorites-movies]")).toHaveText("1");
    await expect(favorites.locator("[data-favorites-series]")).toHaveText("1");
    await exactRows(favorites, [ID, TV_KEY]);
    await favorites.locator('[data-favorites-filter="series"]').click();
    await exactRows(favorites, [TV_KEY]);
    await favorites.locator('[data-favorites-filter="films"]').click();
    await exactRows(favorites, [ID]);
    pass("The library and profile count both titles; the film and series filters keep them separate");

    await favorites.locator(`.kg-favorites-open[data-favorite-open="${ID}"]`).click();
    await expect(movie).toBeVisible();
    await expect(heart(movie, ID)).toHaveAttribute("aria-pressed", "true");
    await heart(movie, ID).click();
    await expect(heart(movie, ID)).toHaveAttribute("aria-pressed", "false");
    await exactRecords(page, [seriesRecord]);
    await expect(movie.locator(`[data-kg-bookmark="${ID}"]`)).toHaveAttribute("aria-pressed", "true");
    await ui.closeCard();
    await exactRows(favorites, []);
    await favorites.locator('[data-favorites-filter="series"]').click();
    await exactRows(favorites, [TV_KEY]);
    await expect(ui.profile.locator('[data-profile-count="favorites"]')).toHaveText("1");
    expect(ui.errors).toEqual([]);
    pass("Removing the movie refreshes the open collection without removing the TV favorite or the movie bookmark");
});

test("FT-06.01 A failed favorites write preserves state and a later save survives reopening", async ({page, context}) => {
    test.setTimeout(80000);
    const ui = await setup({page, context});
    const card = await ui.openCard(MOVIE.title, ID, "фильм");
    const button = heart(card, ID);
    await page.evaluate(() => { window.rejectFavoriteWrite = true; });
    await button.click();
    await expect(card.locator("[data-favorite-status]")).toHaveText("Не удалось изменить список любимых.");
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await exactRecords(page, []);
    pass("A denied storage write does not add a favorite or update the heart");

    await page.evaluate(() => { window.rejectFavoriteWrite = false; });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await exactRecords(page, [movieRecord]);
    await expect(card.locator("[data-favorite-status]")).toHaveCount(0);
    await ui.boot({reload: true});
    await ui.openCard(MOVIE.title, ID, "фильм");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await exactRecords(page, [movieRecord]);
    await expect(card.locator(`[data-kg-bookmark="${ID}"]`)).toHaveAttribute("aria-pressed", "true");
    pass("The successful retry survives a full document reload while the separate bookmark remains active");

    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await exactRecords(page, []);
    await ui.closeCard();
    await ui.openLibrary();
    await expect(ui.favorites.getByText("Пока нет любимых", {exact: true})).toBeVisible();
    await expect(ui.profile.locator('[data-profile-count="favorites"]')).toHaveText("0");
    expect(ui.errors).toEqual([]);
    pass("Removing the final title restores the empty state and zero profile count");
});
