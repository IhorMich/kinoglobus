"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992870;
const TV_KEY = 1_000_000_000_000 + ID;
const MOVIE = {id: ID, title: "Апрельская тишина", media_type: "movie", adult: false, release_date: "2020-01-03"};
const SERIES = {id: ID, name: "Апрельские дороги", media_type: "tv", adult: false, first_air_date: "2022-01-03"};

function reply(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}) {
    const base = createCatalogHttpMock();
    const errors = [];
    const {promise: providerGate, resolve: releaseProviders} = Promise.withResolvers();
    context.once("close", releaseProviders);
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
                if (url.pathname === `/3/tv/${ID}/watch/providers`) {
                    await providerGate;
                    return reply({results: {PL: {flatrate: [{provider_id: 15, provider_name: "Hulu"}]}}});
                }
                if (new RegExp(`^/3/(tv|movie)/${ID}/(recommendations|similar|videos)$`).test(url.pathname)) {
                    return reply({results: []});
                }
                return base.dispatch(input);
            }
        }
    });
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);
    const search = page.locator("#kg-global-search");
    const detail = page.locator("dialog.kg-film-dialog[open]");
    const profile = page.locator("#kg-profile[open]");
    const queue = page.locator("#kg-bookmarks-page[open]");

    async function boot({reload = false} = {}) {
        const options = {waitUntil: "domcontentloaded"};
        const response = await (reload ? page.reload(options) : page.goto("/", options));
        expect(response.status()).toBe(200);
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 20000});
    }

    await boot();
    return {
        queue, profile, errors, boot, releaseProviders, removal: page.locator("dialog.kg-confirm-dialog[open]"),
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
        async openQueue() {
            if (await search.isVisible()) await search.locator("[data-kgs-close]").click();
            await page.evaluate(() => window.KGStartDemoSession("", "MOVEN FT06 Bookmarks"));
            await expect(profile).toBeVisible();
            await profile.locator('[data-profile-action="bookmarks"]').click();
            await expect(queue).toBeVisible();
        }
    };
}

function bookmark(card, id) {
    return card.locator(`[data-kg-bookmark="${id}"]`);
}

async function exactRecords(page, movies, series) {
    await expect.poll(() => page.evaluate(() => {
        const read = (key, fallback) => JSON.parse(localStorage.getItem(key) || fallback);
        return {
            movies: read("kgBookmarks", "[]"),
            series: Object.keys(read("kgSeries.bookmarks", "{}")).map(Number),
        };
    })).toEqual({movies, series});
}

async function exactQueue(queue, ids) {
    await expect.poll(() => queue.locator("[data-bp-open]").evaluateAll(buttons =>
        buttons.map(button => Number(button.dataset.bpOpen)).sort((a, b) => a - b)
    )).toEqual(ids);
}

test("FT-06.02 Bookmark queue keeps movie and series with the same TMDB ID independent", async ({page, context}) => {
    test.setTimeout(80000);
    const ui = await setup({page, context});
    const movie = await ui.openCard(MOVIE.title, ID, "фильм");
    await expect(bookmark(movie, ID)).toHaveAttribute("aria-pressed", "false");
    await bookmark(movie, ID).click();
    await expect(bookmark(movie, ID)).toHaveAttribute("aria-pressed", "true");
    await ui.closeCard();

    const series = await ui.openCard(SERIES.name, TV_KEY, "сериал");
    await expect(bookmark(series, TV_KEY)).toHaveAttribute("aria-pressed", "false");
    await bookmark(series, TV_KEY).click();
    await expect(bookmark(series, TV_KEY)).toHaveAttribute("aria-pressed", "true");
    const favorite = series.locator(`[data-kg-favorite="${TV_KEY}"]`);
    await favorite.click();
    await expect(favorite).toHaveAttribute("aria-pressed", "true");
    await exactRecords(page, [ID], [TV_KEY]);
    await ui.closeCard();
    pass("Movie and series bookmarks with the same raw TMDB ID are stored separately");

    await ui.openQueue();
    const queue = ui.queue;
    const profileCount = ui.profile.locator('[data-profile-count="bookmarks"]');
    await expect(profileCount).toHaveText("2");
    await expect(queue.locator("[data-bp-queue]")).toHaveText("2");
    await exactQueue(queue, [ID, TV_KEY]);
    await queue.locator('[data-bp-tab="series"]').click();
    await exactQueue(queue, [TV_KEY]);
    await expect(queue.locator("[data-bp-queue]")).toHaveText("1");
    await expect(profileCount).toHaveText("2");
    pass("The series filter narrows the visible queue and preserves the total bookmark count");

    const button = bookmark(queue, TV_KEY);
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(ui.removal).toContainText(SERIES.name);
    ui.releaseProviders();
    await expect(queue.locator(`[data-bp-open="${TV_KEY}"]`)).toContainText("Hulu");
    await ui.removal.locator("[data-removal-cancel]").click();
    await expect(ui.removal).toHaveCount(0);
    await expect(button).toBeFocused();
    await exactQueue(queue, [TV_KEY]);
    await exactRecords(page, [ID], [TV_KEY]);
    pass("Cancelling series removal preserves both bookmarks and returns focus to the queue");

    await button.focus();
    await page.keyboard.press("Enter");
    await expect(ui.removal).toContainText(SERIES.name);
    await ui.removal.locator("[data-removal-confirm]").click();
    await expect(ui.removal).toHaveCount(0);
    await exactQueue(queue, []);
    await expect(queue.getByText("Ничего не найдено", {exact: true})).toBeVisible();
    await exactRecords(page, [ID], []);
    await expect(profileCount).toHaveText("1");
    pass("Confirmation removes only the TV bookmark and immediately updates the queue and profile");

    await ui.boot({reload: true});
    await ui.openQueue();
    await exactQueue(queue, [ID]);
    await expect(profileCount).toHaveText("1");
    await queue.locator("[data-bp-back]").click();
    await ui.profile.locator("[data-profile-back]").click();
    await ui.openCard(SERIES.name, TV_KEY, "сериал");
    await expect(bookmark(series, TV_KEY)).toHaveAttribute("aria-pressed", "false");
    await expect(favorite).toHaveAttribute("aria-pressed", "true");
    await exactRecords(page, [ID], []);
    expect(ui.errors).toEqual([]);
    pass("Reload preserves the movie bookmark, the series removal and the independent series favorite");
});

test("FT-10.04 A failed TV bookmark write keeps both media records and allows retry", async ({page, context}) => {
    test.setTimeout(80000);
    const ui = await setup({page, context});
    const movie = await ui.openCard(MOVIE.title, ID, "фильм");
    await bookmark(movie, ID).click();
    await expect(bookmark(movie, ID)).toHaveAttribute("aria-pressed", "true");
    const movieStorage = () => page.evaluate(() => [
        localStorage.getItem("kgBookmarks"), localStorage.getItem("kgBookmarkFilms")
    ]);
    const before = await movieStorage();
    await ui.closeCard();

    const series = await ui.openCard(SERIES.name, TV_KEY, "сериал");
    const button = bookmark(series, TV_KEY);
    const error = series.locator("[data-kg-bookmark-error]");
    const failNextWrite = () => page.evaluate(() => {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            if (this === localStorage && key === "kgSeries.bookmarks") {
                Storage.prototype.setItem = setItem;
                throw new DOMException("Test TV bookmark write failure", "QuotaExceededError");
            }
            return setItem.call(this, key, value);
        };
    });
    const checkFailure = async (saved) => {
        await expect(error).toHaveText("Не удалось обновить закладки. Попробуйте ещё раз.");
        await expect(button).toHaveAttribute("aria-pressed", String(saved));
        await exactRecords(page, [ID], saved ? [TV_KEY] : []);
        expect(await movieStorage()).toEqual(before);
    };

    await failNextWrite();
    await button.click();
    await checkFailure(false);
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(error).toHaveCount(0);
    await exactRecords(page, [ID], [TV_KEY]);

    await failNextWrite();
    await button.click();
    await ui.removal.locator("[data-removal-confirm]").click();
    await checkFailure(true);
    await button.click();
    await ui.removal.locator("[data-removal-confirm]").click();
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await expect(error).toHaveCount(0);
    await exactRecords(page, [ID], []);
    expect(await movieStorage()).toEqual(before);

    await ui.boot({reload: true});
    await exactRecords(page, [ID], []);
    expect(await movieStorage()).toEqual(before);
    expect(ui.errors).toEqual([]);
});
