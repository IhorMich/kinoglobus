"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992720;
const SERIES_ID = 1_000_000_000_000 + ID;
const TITLE = "Три берега";
const TV_PATH = `/3/tv/${ID}`;
const TITLES = {1: "Первый берег", 2: "Второй берег", 3: "Третий берег"};

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json", "cache-control": "no-store"}, body: JSON.stringify(body)};
}

function episodes(number) {
    return reply({season_number: number, episodes: [{season_number: number, episode_number: 1, name: TITLES[number]}]});
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, onSeason) {
    const base = createCatalogHttpMock();
    const requests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const show = {
        id: ID, name: TITLE, original_name: TITLE, media_type: "tv", adult: false,
        original_language: "en", overview: "История о трёх берегах.", first_air_date: "2020-03-01"
    };
    const seasons = [1, 2, 3].map(season_number => ({season_number, episode_count: 1}));
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === TITLE) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [show]});
                }
                if (url.pathname === TV_PATH) {
                    return reply({...show, seasons, number_of_seasons: 3, number_of_episodes: 3});
                }
                if (url.pathname === TV_PATH + "/videos") return reply({results: []});
                if (url.pathname.startsWith(TV_PATH + "/season/")) {
                    const number = Number(url.pathname.slice((TV_PATH + "/season/").length));
                    const attempt = requests.filter(request => request.number === number).length + 1;
                    const entry = {number, outcome: "pending"};
                    requests.push(entry);
                    const result = await onSeason(number, attempt);
                    entry.outcome = result.networkAbort ? "network-abort" : result.status;
                    return result;
                }
                return base.dispatch(input);
            }
        }
    });
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
    }, LOCAL_ORIGIN);
    const opened = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(opened.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator("[data-kg-search-open]:visible").first().click();

    const search = page.locator("#kg-global-search");
    await search.locator('input[type="search"]').fill(TITLE);
    const opener = search.locator("[data-kgs-item]").and(
        search.getByRole("button", {name: "Открыть сериал " + TITLE, exact: true})
    );
    await expect(opener).toHaveCount(1, {timeout: 15000});
    await opener.click();
    const card = page.locator(`dialog.kg-film-dialog[open] .kg-series-detail[data-selected-film="${SERIES_ID}"]`);
    await expect(card).toBeVisible();
    await expect(card.locator("[data-series-trailer]")).toHaveText("Трейлер не найден");

    const region = card.locator('[data-film-part="episodes"]');
    const panel = region.getByRole("tabpanel");
    const ui = {
        tab: number => region.getByRole("tab").and(region.locator(`[data-series-season="${number}"]`)),
        selected: region.getByRole("tab", {selected: true}), panel,
        episode: panel.locator("[data-series-episode] b"),
        retry: panel.getByRole("button", {name: "Повторить", exact: true}),
        status: panel.getByRole("status"), requests, errors
    };
    await expectSeason(ui, 1);
    return ui;
}

async function expectSeason(ui, number) {
    await expect(ui.selected).toHaveCount(1);
    await expect(ui.tab(number)).toHaveAttribute("aria-selected", "true");
    await expect(ui.panel).toHaveAccessibleName(`Сезон ${number}`);
    await expect(ui.episode).toHaveText([`1. ${TITLES[number]}`]);
    await expect(ui.retry).toHaveCount(0);
}

test("FT-05.04.2 HTTP 503 retries only the selected season and keeps keyboard focus", async ({page, context}) => {
    let releaseRetry;
    const pendingRetry = new Promise(resolve => { releaseRetry = resolve; });
    const ui = await setup({page, context}, async (number, attempt) => {
        if (number === 2 && attempt === 1) return reply({success: false}, 503);
        if (number === 2) await pendingRetry;
        return episodes(number);
    });
    try {
        await ui.tab(2).click();
        await expect(ui.tab(2)).toHaveAttribute("aria-selected", "true");
        await expect(ui.panel).toHaveAccessibleName("Сезон 2");
        await expect(ui.status).toContainText("Не удалось загрузить эпизоды.");
        await expect(ui.episode).toHaveCount(0);
        await expect(ui.retry).toBeVisible();
        expect(ui.requests).toEqual([{number: 1, outcome: 200}, {number: 2, outcome: 503}]);
        pass("HTTP 503 keeps the selected season and shows its retry action without episodes from the old season");

        await ui.retry.focus();
        await page.keyboard.press("Enter");
        await expect(ui.status).toHaveText("Загружаем эпизоды…");
        await expect(ui.retry).toHaveCount(0);
        await expect(ui.tab(2)).toBeFocused();
        await expect.poll(() => ui.requests.at(-1)).toEqual({number: 2, outcome: "pending"});
        releaseRetry();
        await expectSeason(ui, 2);
        await expect(ui.tab(2)).toBeFocused();
        await ui.tab(1).click();
        await expectSeason(ui, 1);
        await ui.tab(2).click();
        await expectSeason(ui, 2);
        expect(ui.requests).toEqual([{number: 1, outcome: 200}, {number: 2, outcome: 503}, {number: 2, outcome: 200}]);
        expect(ui.errors).toEqual([]);
        pass("Keyboard retry restores focus on the recovered season and its result is reused from cache");
    } finally {
        releaseRetry();
    }
});

for (const late of [{label: "success", outcome: 200}, {label: "network abort", outcome: "network-abort"}]) {
    test(`FT-05.04.2 A late ${late.label} cannot overwrite the selected season`, async ({page, context}) => {
        let release;
        const pending = new Promise(resolve => { release = resolve; });
        const ui = await setup({page, context}, async (number, attempt) => {
            if (number !== 2 || attempt !== 1) return episodes(number);
            await pending;
            return late.outcome === 200 ? episodes(number) : {networkAbort: true};
        });
        try {
            await ui.tab(2).click();
            await expect(ui.panel).toHaveAccessibleName("Сезон 2");
            await expect(ui.status).toHaveText("Загружаем эпизоды…");
            await expect(ui.episode).toHaveCount(0);
            await ui.tab(2).click();
            await expect.poll(() => ui.requests).toEqual([{number: 1, outcome: 200}, {number: 2, outcome: "pending"}]);

            await ui.tab(3).click();
            await expectSeason(ui, 3);
            const isSecondSeason = item => new URL(item.url()).pathname === TV_PATH + "/season/2";
            const settled = late.outcome === 200
                ? page.waitForResponse(item => isSecondSeason(item) && item.status() === 200).then(item => item.finished())
                : page.waitForEvent("requestfailed", {predicate: isSecondSeason});
            release();
            await settled;
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            await expectSeason(ui, 3);
            expect(ui.requests).toEqual([{number: 1, outcome: 200}, {number: 2, outcome: late.outcome}, {number: 3, outcome: 200}]);
            pass(`The late ${late.label} leaves the active season and episode list unchanged without duplicate requests`);

            await ui.tab(2).click();
            await expectSeason(ui, 2);
            const secondSeason = ui.requests.filter(item => item.number === 2).map(item => item.outcome);
            expect(secondSeason).toEqual(late.outcome === 200 ? [200] : ["network-abort", 200]);
            expect(ui.errors).toEqual([]);
            pass(`Revisiting the previous season ${late.outcome === 200 ? "reuses the late success" : "retries after the late network failure"}`);
        } finally {
            release();
        }
    });
}
