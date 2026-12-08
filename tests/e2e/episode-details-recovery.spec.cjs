"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992752;
const TITLE = "Тихая бухта";
const TV = `/3/tv/${ID}`;
const PREVIEW = {name: "Название из списка", overview: "Описание из списка сезона.", runtime: 32};
const FULL = {name: "Полное название", overview: "Описание после загрузки.", runtime: 46};
const WRONG = "Сведения о другом эпизоде";

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json", "cache-control": "no-store"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, {season = 1, primary, secondary}) {
    const base = createCatalogHttpMock();
    const attempts = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const show = {
        id: ID, name: TITLE, original_name: TITLE, media_type: "tv", adult: false,
        original_language: "en", overview: "История о рыбаках.", first_air_date: "2020-03-01"
    };
    const position = {season_number: season, episode_number: 1};
    const endpoint = TV + `/season/${season}/episode/1`;
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === TITLE) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [show]});
                }
                if (url.pathname === TV) {
                    return reply({...show, seasons: [{season_number: season, episode_count: 1}]});
                }
                if (url.pathname === TV + "/videos") return reply({results: []});
                if (url.pathname === TV + `/season/${season}`) {
                    return reply({season_number: season, episodes: [{...position, ...PREVIEW}]});
                }
                if (url.pathname === endpoint) {
                    const language = url.searchParams.get("language");
                    const count = attempts.filter(item => item.language === language).length + 1;
                    const entry = {language, count, status: null};
                    attempts.push(entry);
                    const result = language === "en-US"
                        ? (secondary?.(position, count) ?? reply({...position, name: "Full episode"}))
                        : primary(position, count);
                    entry.status = result.status;
                    return result;
                }
                return base.dispatch(input);
            }
        }
    });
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
    const opener = parent.locator(`[data-series-episode="${season}:1"]`);
    await expect(opener).toBeVisible();
    const episode = page.locator("dialog.kg-episode-page[open]");
    return {
        async open() {
            await opener.click();
            await expect(episode).toBeVisible();
        },
        async back() {
            await episode.locator("[data-ep-back]").click();
            await expect(episode).toHaveCount(0);
            await expect(opener).toBeFocused();
        },
        results: language => attempts.filter(item => item.language === language).map(item => item.status),
        episode, errors,
        heading: episode.locator(".kg-ep-title h2"),
        synopsis: episode.locator("[data-ep-synopsis]"),
        titleDate: episode.locator(".kg-ep-title > p"),
        badges: episode.locator(".kg-ep-badges > span"),
        status: episode.locator(".kg-ep-status")
    };
}

for (const failure of [
    {label: "HTTP 503", status: 503, answer: () => reply({success: false}, 503)},
    {label: "mismatched episode number", status: 200, answer: position => reply({...position, episode_number: 2, name: WRONG})},
    {label: "null season number for a special", status: 200, season: 0, answer: position => reply({...position, season_number: null, name: WRONG})}
]) {
    test(`FT-05.05.2 Episode recovers after ${failure.label}`, async ({page, context}) => {
        const ui = await setup({page, context}, {
            season: failure.season,
            primary: (position, count) => count === 1 ? failure.answer(position) : reply({...position, ...FULL})
        });
        await ui.open();
        await expect(ui.status).toHaveText("Не удалось обновить сведения о серии.");
        await expect(ui.heading).toHaveText("1. " + PREVIEW.name);
        await expect(ui.synopsis).toHaveText(PREVIEW.overview);
        await expect(ui.badges).toHaveText(["32 мин"]);
        await expect(ui.episode).not.toContainText(WRONG);
        expect(ui.results("ru-RU")).toEqual([failure.status]);
        expect(ui.results("en-US")).toEqual([200]);
        pass(`The card keeps the correct season-list metadata after ${failure.label}`);

        await ui.back();
        await ui.open();
        await expect(ui.heading).toHaveText("1. " + FULL.name);
        await expect(ui.synopsis).toHaveText(FULL.overview);
        await expect(ui.badges).toHaveText(["46 мин"]);
        await expect(ui.titleDate).toHaveText("Full episode");
        await expect(ui.status).toHaveText("");
        expect(ui.results("ru-RU")).toEqual([failure.status, 200]);
        expect(ui.results("en-US")).toEqual([200, 200]);
        expect(ui.errors).toEqual([]);
        pass("Reopening fetches the exact episode again and clears the previous error");
    });
}

test("FT-05.05.2 The secondary language response must belong to the same episode", async ({page, context}) => {
    const ui = await setup({page, context}, {
        primary: position => reply({...position, ...FULL}),
        secondary: position => reply({...position, episode_number: 2, name: WRONG})
    });
    await ui.open();
    await expect(ui.heading).toHaveText("1. " + FULL.name);
    await expect(ui.synopsis).toHaveText(FULL.overview);
    await expect(ui.titleDate).toHaveText("");
    await expect(ui.status).toHaveText("");
    expect(ui.results("ru-RU")).toEqual([200]);
    expect(ui.results("en-US")).toEqual([200]);
    expect(ui.errors).toEqual([]);
    pass("Valid primary metadata renders without importing another episode's secondary title");
});
