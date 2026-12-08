"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992710;
const SERIES_ID = 1_000_000_000_000 + ID;
const TITLE = "Дневники прилива";
const PATH = `/3/tv/${ID}`;

function season(season_number, episode_count) {
    return {season_number, episode_count};
}

function reply(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function openSeries({page, context}, seasons, titles = {}) {
    const base = createCatalogHttpMock();
    const requests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const show = {
        id: ID, name: TITLE, original_name: TITLE, media_type: "tv", adult: false,
        original_language: "en", overview: "Команда исследует приливы.", first_air_date: "2020-03-01"
    };
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === TITLE) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [show]});
                }
                if (url.pathname === PATH) {
                    return reply({...show, seasons, number_of_seasons: seasons.filter(row => row.season_number > 0).length,
                        number_of_episodes: seasons.filter(row => row.season_number > 0).reduce((sum, row) => sum + row.episode_count, 0)});
                }
                if (url.pathname === PATH + "/videos") return reply({results: []});
                if (url.pathname.startsWith(PATH + "/season/")) {
                    const number = Number(url.pathname.slice((PATH + "/season/").length));
                    requests.push({number, language: url.searchParams.get("language")});
                    return reply({season_number: number, episodes: (titles[number] || []).map((name, i) => ({
                        episode_number: i + 1, season_number: number, name
                    }))});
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
    const tabs = region.getByRole("tab");
    return {tabs, region, requests, errors, tab: number => tabs.and(region.locator(`[data-series-season="${number}"]`)),
        panel: region.getByRole("tabpanel")};
}

async function expectSelected(ui, number, name, titles) {
    await expect(ui.region.getByRole("tab", {selected: true})).toHaveCount(1);
    await expect(ui.tab(number)).toHaveAttribute("aria-selected", "true");
    await expect(ui.panel).toHaveAccessibleName(name);
    await expect(ui.panel.locator("[data-series-episode] b")).toHaveText(
        titles.map((title, i) => `${i + 1}. ${title}`)
    );
}

test("FT-05.04.1 Selects the first populated regular season, switches seasons and specials, and reuses their cache", async ({page, context}) => {
    const titles = {0: ["Праздничный выпуск"], 1: ["Прилив", "Отлив"], 2: ["Новая карта"]};
    const ui = await openSeries({page, context}, [season(0, 1), season(1, 2), season(2, 1)], titles);
    await expect(ui.tabs).toHaveText(["Спецвыпуски (1)", "Сезон 1 (2)", "Сезон 2 (1)"]);
    await expectSelected(ui, 1, "Сезон 1", titles[1]);
    expect(ui.requests).toEqual([{number: 1, language: "ru-RU"}]);
    pass("The regular season opens before specials and only the active season is requested");

    await ui.tab(2).focus();
    await page.keyboard.press("Enter");
    await expectSelected(ui, 2, "Сезон 2", titles[2]);
    await expect(ui.tab(2)).toBeFocused();
    pass("Keyboard activation shows the requested season and keeps focus on its tab");

    await ui.tab(0).click();
    await expectSelected(ui, 0, "Спецвыпуски", titles[0]);
    await ui.tab(1).click();
    await expectSelected(ui, 1, "Сезон 1", titles[1]);
    await ui.tab(2).click();
    await expectSelected(ui, 2, "Сезон 2", titles[2]);
    expect(ui.requests).toEqual([1, 2, 0].map(number => ({number, language: "ru-RU"})));
    expect(ui.errors).toEqual([]);
    pass("Specials and repeated regular-season switches show separate data without refetching cached seasons");
});

test("FT-05.04.1 Specials-only series selects season zero", async ({page, context}) => {
    const ui = await openSeries({page, context}, [season(0, 1)], {0: ["Пролог"]});
    await expect(ui.tabs).toHaveText(["Спецвыпуски (1)"]);
    await expectSelected(ui, 0, "Спецвыпуски", ["Пролог"]);
    expect(ui.requests).toEqual([{number: 0, language: "ru-RU"}]);
    expect(ui.errors).toEqual([]);
    pass("A specials-only series uses the real season-zero endpoint");
});

test("FT-05.04.1 An announced season with zero episodes settles to its empty state", async ({page, context}) => {
    const ui = await openSeries({page, context}, [season(1, 0)]);
    await expect(ui.tabs).toHaveText(["Сезон 1 (0)"]);
    await expectSelected(ui, 1, "Сезон 1", []);
    await expect(ui.panel.getByRole("status")).toHaveText("Эпизоды пока не объявлены.");
    expect(ui.requests).toEqual([{number: 1, language: "ru-RU"}]);
    expect(ui.errors).toEqual([]);
    pass("An empty announced season shows its own selected panel with no placeholder episodes");
});

test("FT-05.04.1 A series without season metadata never requests a phantom season", async ({page, context}) => {
    const ui = await openSeries({page, context}, []);
    await expect(ui.tabs).toHaveCount(0);
    await expect(ui.panel.getByRole("status")).toHaveText("Сведения о сезонах пока недоступны.");
    await expect(ui.panel.locator("[data-series-episode]")).toHaveCount(0);
    expect(ui.requests).toEqual([]);
    expect(ui.errors).toEqual([]);
    pass("Missing season metadata settles without a season tab or request");
});
