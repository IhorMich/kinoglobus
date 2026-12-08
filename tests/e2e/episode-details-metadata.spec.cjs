"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992751;
const TITLE = "Дальние проливы";
const TV = `/3/tv/${ID}`;
const SYNOPSIS = "Исследователи находят старую станцию. Карта указывает путь через пролив, которым команда ещё не проходила.";
const STILL = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect width="32" height="24" fill="navy"/></svg>';

function reply(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, {summary, detail, englishName = "", backdrop = ""}) {
    const base = createCatalogHttpMock();
    const requests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const show = {
        id: ID, name: TITLE, original_name: "Distant Straits", media_type: "tv", adult: false,
        original_language: "en", overview: "Команда исследует океан.", first_air_date: "2020-03-01",
        backdrop_path: backdrop
    };
    const position = {season_number: 1, episode_number: 1};
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === TITLE) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [show]});
                }
                if (url.pathname === TV) {
                    return reply({...show, seasons: [{season_number: 1, episode_count: 1}],
                        number_of_seasons: 1, number_of_episodes: 1,
                        content_ratings: {results: [{iso_3166_1: "RU", rating: "12+"}]}});
                }
                if (url.pathname === TV + "/videos") return reply({results: []});
                if (url.pathname === TV + "/season/1") {
                    return reply({season_number: 1, episodes: [{...position, ...summary}]});
                }
                if (url.pathname === TV + "/season/1/episode/1") {
                    const language = url.searchParams.get("language");
                    requests.push({language, append: url.searchParams.get("append_to_response")});
                    return reply({...position, ...(language === "en-US" ? {name: englishName} : detail)});
                }
                return base.dispatch(input);
            }
        }
    });
    await page.route(/^https:\/\/image\.tmdb\.org\/t\/p\/w\d+\/ft05051-[a-z]+\.svg$/, route =>
        route.fulfill({contentType: "image/svg+xml", body: STILL})
    );
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgCinemaDiaryHideSpoilers", JSON.stringify(false));
    }, LOCAL_ORIGIN);
    const started = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(started.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator("[data-kg-search-open]:visible").first().click();

    const search = page.locator("#kg-global-search");
    await search.locator('input[type="search"]').fill(TITLE);
    const showButton = search.locator("[data-kgs-item]").and(
        search.getByRole("button", {name: "Открыть сериал " + TITLE, exact: true})
    );
    await expect(showButton).toHaveCount(1, {timeout: 15000});
    await showButton.click();
    const parent = page.locator("dialog.kg-film-dialog[open] .kg-series-detail");
    await expect(parent.locator("[data-series-trailer]")).toHaveText("Трейлер не найден");
    const opener = parent.locator('[data-series-episode="1:1"]');
    await expect(opener).toBeVisible();
    const episode = page.locator("dialog.kg-episode-page[open]");
    return {
        async open() {
            await opener.click();
            await expect(episode).toBeVisible();
        },
        episode, parent, opener, requests, errors,
        heading: episode.locator(".kg-ep-title h2"),
        titleDate: episode.locator(".kg-ep-title > p"),
        badges: episode.locator(".kg-ep-badges > span")
    };
}

test("FT-05.05.1 Episode hydrates from the exact TV endpoint and returns to the same episode row", async ({page, context}) => {
    const ui = await setup({page, context}, {
        summary: {name: "Краткое название", overview: "Описание из списка.", air_date: "2024-02-29", runtime: 39},
        detail: {name: "Старая станция", overview: SYNOPSIS, air_date: "2024-02-29", runtime: 47,
            vote_average: 8.6, vote_count: 125, still_path: "/ft05051-still.svg",
            credits: {cast: [{id: 982401, name: "Лина Брег", adult: false}], crew: []}},
        englishName: "The Old Station", backdrop: "/ft05051-series.svg"
    });
    await ui.open();
    await expect(ui.heading).toHaveText("1. Старая станция");
    await expect(ui.episode.locator(".kg-ep-context")).toContainText(TITLE);
    await expect(ui.episode.locator(".kg-ep-context")).toContainText("Сезон 1");
    await expect(ui.episode.locator(".kg-ep-context")).toContainText("Эпизод 1");
    await expect(ui.titleDate).toHaveText("The Old Station · Вышел 29 февраля 2024 г.");
    await expect(ui.badges).toHaveText(["8,6 TMDB (125)", "47 мин", "29 февраля 2024 г."]);
    await expect(ui.episode.locator(".kg-ep-title b")).toHaveText("12+");
    const actor = ui.episode.locator("[data-kg-person-id='982401']");
    await expect(actor.locator("b")).toHaveText("Лина Брег");
    await expect(actor).toHaveAttribute("data-kg-person-role", "Актёр");
    expect(ui.requests).toHaveLength(2);
    expect(ui.requests).toEqual(expect.arrayContaining([{language: "ru-RU", append: "credits"}, {language: "en-US", append: null}]));
    const image = ui.episode.locator(".kg-ep-still img");
    await expect(image).toHaveAttribute("src", "https://image.tmdb.org/t/p/w780/ft05051-still.svg");
    await expect.poll(() => image.evaluate(node => node.naturalWidth)).toBe(32);
    pass("Full episode loads exact season and episode with localized facts, rating, credits and its own still");

    const synopsis = ui.episode.locator("[data-ep-synopsis]");
    const expand = ui.episode.locator("[data-ep-expand]");
    await expect(synopsis).toHaveText(SYNOPSIS);
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expand.click();
    await expect(expand).toHaveAttribute("aria-expanded", "true");
    await expect(synopsis).toHaveClass(/is-expanded/);
    await expand.click();
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expect(synopsis).not.toHaveClass(/is-expanded/);

    await ui.episode.locator("[data-ep-back]").click();
    await expect(ui.episode).toHaveCount(0);
    await expect(ui.opener).toBeFocused();
    expect(ui.errors).toEqual([]);
    pass("Synopsis toggle works and Back restores focus on the original episode row");
});

test("FT-05.05.1 Sparse episode displays fallbacks without fabricated ratings or runtime", async ({page, context}) => {
    const ui = await setup({page, context}, {
        summary: {name: "Предварительное название"},
        detail: {name: "", overview: "", air_date: "", runtime: 0, vote_average: 7.4, vote_count: 0},
        backdrop: "/ft05051-series.svg"
    });
    await ui.open();
    await expect(ui.heading).toHaveText("1. Эпизод 1");
    await expect(ui.titleDate).toHaveText("");
    await expect(ui.badges).toHaveCount(0);
    await expect(ui.episode.locator("[data-ep-synopsis]")).toHaveText("Описание серии пока недоступно.");
    await expect(ui.episode.locator("[data-ep-expand]")).toHaveCount(0);
    await expect(ui.episode.locator(".kg-ep-still img")).toHaveAttribute("src", "https://image.tmdb.org/t/p/w780/ft05051-series.svg");
    expect(ui.errors).toEqual([]);
    pass("Missing episode data shows a numbered title and series art without inventing fields");
});

test("FT-05.05.1 Invalid calendar date is unknown in the season list and episode card", async ({page, context}) => {
    const ui = await setup({page, context}, {
        summary: {name: "Предварительное название", air_date: "2024-02-31"},
        detail: {name: "Выпуск без подтверждённой даты", air_date: "2024-02-31"}
    });
    await expect.soft(ui.opener.locator("time")).toHaveText("Дата пока неизвестна", {timeout: 2000});
    await ui.open();
    await expect(ui.heading).toHaveText("1. Выпуск без подтверждённой даты");
    await expect(ui.titleDate).toHaveText("");
    await expect(ui.badges).toHaveCount(0);
    expect(ui.errors).toEqual([]);
    pass("An impossible date is not normalized into a different release day");
});
