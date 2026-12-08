"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992850;
const MOVIE = {id: ID, title: "Тихая бухта", media_type: "movie", adult: false};
const providerPath = `/3/movie/${ID}/watch/providers`;
const provider = (provider_id, provider_name) => ({provider_id, provider_name});

function reply(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, results, {hold = false} = {}) {
    const base = createCatalogHttpMock();
    const requests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    let release = () => {};
    const gate = hold ? new Promise(resolve => { release = resolve; }) : null;

    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                if (url.pathname === "/3/search/movie" && url.searchParams.get("query") === MOVIE.title) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [MOVIE]});
                }
                if (url.pathname === `/3/movie/${ID}`) return reply(MOVIE);
                if (url.pathname === providerPath) {
                    requests.push(url.pathname);
                    if (gate) await gate;
                    return reply({id: ID, results});
                }
                if (new RegExp(`^/3/movie/${ID}/(recommendations|similar|videos)$`).test(url.pathname)) {
                    return reply({results: []});
                }
                return base.dispatch(input);
            }
        }
    });
    try {
        await page.addInitScript(origin => {
            if (location.origin === origin) localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        }, LOCAL_ORIGIN);
        const started = await page.goto("/", {waitUntil: "domcontentloaded"});
        expect(started.status()).toBe(200);
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

        const search = page.locator("#kg-global-search");
        const dialog = page.locator("dialog.kg-film-dialog[open]");
        const card = dialog.locator(`[data-selected-film="${ID}"]`);
        const settings = page.locator("#settings");
        return {
            requests, errors, release,
            block: card.locator("[data-kg-legal-watch]"),
            async openCard() {
                if (!(await search.isVisible())) {
                    await page.locator("[data-kg-search-open]:visible").first().click();
                }
                await search.locator('input[type="search"]').fill(MOVIE.title);
                const result = search.locator("[data-kgs-item]").and(
                    search.getByRole("button", {name: "Открыть фильм " + MOVIE.title, exact: true})
                );
                await expect(result).toHaveCount(1, {timeout: 15000});
                await result.click();
                await expect(card).toBeVisible();
            },
            async closeCard() {
                await dialog.locator("[data-kg-film-back]").click();
                await expect(dialog).toHaveCount(0);
            },
            async setRegion(code, previous) {
                if (await search.isVisible()) await search.locator("[data-kgs-close]").click();
                await page.locator('[data-path="nastrojki"]').filter({visible: true}).first().click();
                const select = settings.locator("#kgs-watch-region");
                await expect(select).toHaveValue(previous);
                await select.selectOption(code);
                await expect(select).toHaveValue(code);
                await settings.locator("[data-kgs-close]").click();
                await expect(settings).not.toBeVisible();
            }
        };
    } catch (error) {
        release();
        throw error;
    }
}

async function expectNames(block, names) {
    await expect(block).toBeVisible();
    await expect.poll(() => block.locator(".kgw-service").evaluateAll(links =>
        links.map(link => link.getAttribute("title"))
    )).toEqual(names);
}

test("FT-05.13 Provider selection skips malformed entries and keeps category order", async ({page, context}) => {
    const ui = await setup({page, context}, {
        PL: {
            flatrate: [null, provider(null, "Missing ID"), provider(8, "Netflix"), provider(17, "Mubi")],
            free: [provider("8", "Duplicate Netflix"), provider(42, "YouTube")],
            ads: {provider_id: 500, provider_name: "Bad group"},
            rent: [provider(-11, "Invalid ID"), provider(10, "Apple TV")],
            buy: [provider(119, "Amazon Prime Video"), provider(900, 123)],
        },
        US: {flatrate: [provider(15, "Hulu")]},
    });
    await ui.openCard();
    await expectNames(ui.block, ["Netflix", "Mubi", "YouTube"]);
    await expect(ui.block.locator('.kgw-service[title="Mubi"] .kgw-service-fallback')).toHaveText("MU");
    pass("The card presents the first three valid unique regional providers with a text fallback for missing logos");

    const all = await page.evaluate(id => window.KGLegalWatch.providersFor(id), ID);
    expect(all).toEqual({region: "PL", names: ["Netflix", "Mubi", "YouTube", "Apple TV", "Amazon Prime Video"]});
    expect(ui.requests).toEqual([providerPath]);
    expect(ui.errors).toEqual([]);
    pass("Shared provider data keeps category order, deduplicates numeric and string IDs and reuses the loaded response");
});

test("FT-05.13 In-flight provider data renders only the current viewing region", async ({page, context}) => {
    test.setTimeout(75000);
    const ui = await setup({page, context}, {
        PL: {flatrate: [provider(8, "Netflix")]},
        US: {flatrate: [provider(15, "Hulu")]},
    }, {hold: true});
    try {
        await ui.openCard();
        await expect.poll(() => ui.requests).toEqual([providerPath]);
        await expect(ui.block).toBeHidden();
        await ui.closeCard();
        await ui.setRegion("US", "auto");
        await ui.openCard();
        await expect(ui.block).toBeHidden();
        const response = page.waitForResponse(item => new URL(item.url()).pathname === providerPath);
        ui.release();
        await (await response).finished();
        await expectNames(ui.block, ["Hulu"]);
        expect(ui.requests).toEqual([providerPath]);
        pass("A delayed response and reopening share a single request and only render the newly selected region");

        await ui.closeCard();
        await ui.setRegion("auto", "US");
        await ui.openCard();
        await expectNames(ui.block, ["Netflix"]);
        expect(ui.requests).toEqual([providerPath]);
        expect(ui.errors).toEqual([]);
        pass("Returning to automatic Warsaw selection reuses the cached response and restores Polish providers");
    } finally {
        ui.release();
    }
});
