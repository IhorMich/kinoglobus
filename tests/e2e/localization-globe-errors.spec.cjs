"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const empty = {page: 1, total_pages: 0, total_results: 0, results: []};
const auth = "Your TMDB key was rejected. Check it and enter it again.";
const unavailable = "TMDB is unavailable. Try again.";
const cases = [
    {state: 401, message: auth},
    {state: 429, message: "TMDB’s request limit was reached. Try again in a moment."},
    {state: 503, message: unavailable},
    {state: "network", message: "Could not connect to TMDB. Check your internet connection and search again."},
    {state: "malformed", message: "TMDB returned invalid data. Search again."}
];

async function boot(page, context) {
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify("en"));
        localStorage.setItem("kgGlobeQuality", "economy");
        localStorage.setItem("countryFilters", JSON.stringify(["IT"]));
    }, LOCAL_ORIGIN);
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    return {engine: page.locator("#go"), message: page.locator("#err"), errors};
}

for (const mode of [
    {name: "Globe roulette", selector: "#btn-spin-roulette",
        emptyMessage: "No matching films found. Broaden your filters or reset your history."},
    {name: "Top 1", selector: "#btn-top-one",
        emptyMessage: "No top-rated film met your filters. Broaden your filters or reset your history."}
]) {
    test(`${mode.name} classifies failures and a later empty result in English`, async ({page, context}) => {
        test.setTimeout(90000);
        const {engine, message, errors} = await boot(page, context);
        const requests = [];
        let state;
        await page.route(/https:\/\/api\.themoviedb\.org\/3\/discover\/movie(?:\?|$)/, async route => {
            const url = new URL(route.request().url());
            if (!state || url.searchParams.get("with_origin_country") !== "IT") return route.fallback();
            requests.push(state);
            if (state === "network") return route.abort("failed");
            if (state === "malformed") return route.fulfill({contentType: "application/json", body: '{"results":'});
            if (state === "empty") return route.fulfill({json: empty});
            return route.fulfill({status: state, json: {status_message: "Fixture technical message"}});
        });

        const button = page.locator("#btn-spin-roulette");
        if (mode.selector !== "#btn-spin-roulette") await page.locator(mode.selector).click();
        for (const row of [...cases, {state: "empty", message: mode.emptyMessage}]) {
            state = row.state;
            await button.click();
            await expect.poll(() => requests.includes(row.state), {timeout: 15000}).toBe(true);
            await expect(engine).toBeEnabled({timeout: 15000});
            await expect.soft(message).toHaveText(row.message, {timeout: 1000});
        }

        expect(errors).toEqual([]);
    });
}

test("Oscar and Emmy Globe actions show localized errors when their TMDB requests fail", async ({page, context}) => {
    const {engine, message, errors} = await boot(page, context);
    let listRequests = 0;
    let tvRequests = 0;
    await page.route(/https:\/\/api\.themoviedb\.org\/3\/list\/101353(?:\?|$)/, route => {
        listRequests++;
        return route.fulfill({status: 503, json: {status_message: "Fixture list outage"}});
    });
    await page.route(/https:\/\/api\.themoviedb\.org\/3\/tv\/\d+(?:\?|$)/, route => {
        const url = new URL(route.request().url());
        if (!url.searchParams.get("append_to_response")?.includes("aggregate_credits")) return route.fallback();
        tvRequests++;
        return route.fulfill({status: 503, json: {status_message: "Fixture series outage"}});
    });

    const laureate = page.locator("#btn-oscar-laureate");
    const launch = page.locator("#btn-spin-roulette");
    await laureate.click();
    await launch.click();
    await expect.poll(() => listRequests).toBeGreaterThan(0);
    await expect(engine).toBeEnabled({timeout: 15000});
    await expect.soft(message).toHaveText("Could not load the list of award winners. Try again.", {timeout: 1000});

    await page.locator("#kg-mode-series").click();
    if (await laureate.getAttribute("aria-pressed") !== "true") await laureate.click();
    await launch.click();
    await expect.poll(() => tvRequests).toBeGreaterThan(0);
    await expect(engine).toBeEnabled({timeout: 15000});
    await expect.soft(message).toHaveText("Could not load Emmy winners. Please try again.", {timeout: 1000});
    expect(errors).toEqual([]);
});
