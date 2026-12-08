"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992840;
const TV_KEY = 1_000_000_000_000 + ID;
const MOVIE = {id: ID, title: "Янтарный свет", media_type: "movie", adult: false};
const SERIES = {id: ID, name: "Янтарное море", media_type: "tv", adult: false};
const EPISODE = {season_number: 1, episode_number: 1, name: "Первые волны"};
const NETFLIX = "https://www.netflix.com/";
const HULU = "https://www.hulu.com/";
const PRIME = "https://www.primevideo.com/";
const UNKNOWN = "Kino & Co";
const STORE = "https://apps.apple.com/search?term=" + encodeURIComponent(UNKNOWN);
const movieProviders = {
    PL: {link: "https://provider-index.invalid/movie", flatrate: [
        {provider_id: 8, provider_name: "Netflix"}, {provider_id: 100001, provider_name: UNKNOWN}
    ]},
    US: {flatrate: [{provider_id: 15, provider_name: "Hulu"}]},
};
const seriesProviders = {PL: {flatrate: [{provider_id: 119, provider_name: "Amazon Prime Video"}]}};

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, {tvOutage = false} = {}) {
    const base = createCatalogHttpMock();
    const requests = [];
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
                if (url.pathname === `/3/tv/${ID}`) {
                    return reply({...SERIES, seasons: [{season_number: 1, episode_count: 1}]});
                }
                if (url.pathname === `/3/tv/${ID}/season/1`) {
                    return reply({season_number: 1, episodes: [EPISODE]});
                }
                if (url.pathname === `/3/tv/${ID}/season/1/episode/1`) return reply(EPISODE);
                if (new RegExp(`^/3/(tv|movie)/${ID}/(recommendations|similar|videos)$`).test(url.pathname)) {
                    return reply({results: []});
                }
                if (url.pathname === `/3/movie/${ID}/watch/providers`) {
                    requests.push(["movie", 200]);
                    return reply({id: ID, results: movieProviders});
                }
                if (url.pathname === `/3/tv/${ID}/watch/providers`) {
                    if (tvOutage) {
                        tvOutage = false;
                        requests.push(["tv", 503]);
                        return reply({status_message: "Test outage"}, 503);
                    }
                    requests.push(["tv", 200]);
                    return reply({id: ID, results: seriesProviders});
                }
                return base.dispatch(input);
            }
        }
    });
    await context.route(NETFLIX, route => route.fulfill({
        contentType: "text/html", body: "<main>Mock official provider</main>"
    }));
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
    }, LOCAL_ORIGIN);
    const started = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(started.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

    const search = page.locator("#kg-global-search");
    const dialog = page.locator("dialog.kg-film-dialog[open]");
    const settings = page.locator("#settings");
    const region = settings.locator("#kgs-watch-region");
    return {
        requests, errors,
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
            const card = dialog.locator(`[data-selected-film="${id}"]`);
            await expect(card).toBeVisible();
            return card;
        },
        async closeCard() {
            await dialog.locator("[data-kg-film-back]").click();
            await expect(dialog).toHaveCount(0);
        },
        async setRegion(code, previous) {
            if (await search.isVisible()) await search.locator("[data-kgs-close]").click();
            await page.locator('[data-path="nastrojki"]').filter({visible: true}).first().click();
            await expect(region).toHaveValue(previous);
            await region.selectOption(code);
            await expect(region).toHaveValue(code);
            await settings.locator("[data-kgs-close]").click();
            await expect(settings).not.toBeVisible();
        }
    };
}

function watchBlock(card) {
    return card.locator("[data-kg-legal-watch]");
}

async function expectServices(block, names, hrefs) {
    await expect(block).toBeVisible();
    const services = block.locator(".kgw-service");
    await expect(services).toHaveCount(names.length);
    for (const [index, name] of names.entries()) {
        await expect(services.nth(index)).toHaveAccessibleName(`Открыть ${name}`);
        await expect(services.nth(index)).toHaveAttribute("href", hrefs[index]);
        await expect(services.nth(index)).toHaveAttribute("target", "_blank");
        await expect(services.nth(index)).toHaveAttribute("rel", "noopener noreferrer");
    }
    await expect(block.getByRole("link", {name: "JustWatch"})).toHaveAttribute("href", "https://www.justwatch.com/");
}

test("FT-05.12 Movie opens the legal provider and respects the selected viewing region", async ({page, context}) => {
    test.setTimeout(75000);
    const ui = await setup({page, context});
    const card = await ui.openCard(MOVIE.title, ID, "фильм");
    const block = watchBlock(card);
    await expectServices(block, ["Netflix", UNKNOWN], [NETFLIX, STORE]);
    await expect(block.locator('a[href^="https://provider-index.invalid/"]')).toHaveCount(0);
    const opened = context.waitForEvent("page");
    await block.getByRole("link", {name: "Открыть Netflix"}).click();
    const popup = await opened;
    await expect(popup.getByText("Mock official provider", {exact: true})).toBeVisible();
    expect(popup.url()).toBe(NETFLIX);
    await popup.close();
    expect(ui.requests).toEqual([["movie", 200]]);
    pass("Automatic Warsaw region links to the official provider and encoded fallback with JustWatch attribution");

    await ui.closeCard();
    await ui.setRegion("US", "auto");
    await ui.openCard(MOVIE.title, ID, "фильм");
    await expectServices(block, ["Hulu"], [HULU]);
    expect(ui.requests).toEqual([["movie", 200]]);
    await ui.closeCard();
    await ui.setRegion("DE", "US");
    await ui.openCard(MOVIE.title, ID, "фильм");
    await expect(block).toBeAttached();
    await expect(block).toBeHidden();
    await expect(block.locator(".kgw-service")).toHaveCount(0);
    expect(ui.requests).toEqual([["movie", 200]]);
    expect(ui.errors).toEqual([]);
    pass("Region settings persist across card openings and show no foreign links in an empty region");
});

test("FT-05.12 Series recovers provider links and shares them with its episode", async ({page, context}) => {
    test.setTimeout(75000);
    const ui = await setup({page, context}, {tvOutage: true});
    const card = await ui.openCard(SERIES.name, TV_KEY, "сериал");
    const block = watchBlock(card);
    await expect.poll(() => ui.requests).toEqual([["tv", 503]]);
    await expect(block).toBeAttached();
    await expect(block).toBeHidden();
    await expect(card.locator('[data-series-episode="1:1"]')).toBeVisible();
    pass("A provider HTTP 503 leaves series details usable and displays no provider links");

    await ui.closeCard();
    await ui.openCard(SERIES.name, TV_KEY, "сериал");
    await expectServices(block, ["Amazon Prime Video"], [PRIME]);
    await card.locator('[data-series-episode="1:1"]').click();
    const episode = page.locator("dialog.kg-episode-page[open]");
    await expect(episode.locator(".kg-ep-title h2")).toHaveText("1. " + EPISODE.name);
    await expectServices(watchBlock(episode), ["Amazon Prime Video"], [PRIME]);
    expect(ui.requests).toEqual([["tv", 503], ["tv", 200]]);
    await episode.locator("[data-ep-back]").click();
    await expect(episode).toHaveCount(0);
    await expectServices(block, ["Amazon Prime Video"], [PRIME]);
    expect(ui.errors).toEqual([]);
    pass("Reopen retries the correct TV endpoint and the episode reuses the parent series links");
});
