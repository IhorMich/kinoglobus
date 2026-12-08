"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992760;
const TITLE = "Три горизонта";
const TV = `/3/tv/${ID}`;
const entry = (season, number) => ({
    season_number: season, episode_number: number,
    name: `Серия ${season}:${number}`, overview: `Сюжет ${season}:${number}`
});

function reply(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, {seasons, lists}) {
    const base = createCatalogHttpMock();
    const requests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const show = {
        id: ID, name: TITLE, original_name: TITLE, media_type: "tv", adult: false,
        original_language: "en", overview: "История о горизонтах.", first_air_date: "2020-03-01"
    };
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === TITLE) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [show]});
                }
                if (url.pathname === TV) {
                    return reply({...show,
                        seasons: seasons.map(([season_number, episode_count]) => ({season_number, episode_count}))});
                }
                if (url.pathname === TV + "/videos") return reply({results: []});
                const match = new RegExp(`^${TV}/season/(\\d+)(?:/episode/(\\d+))?$`).exec(url.pathname);
                if (!match) return base.dispatch(input);
                const season = Number(match[1]);
                if (!match[2]) {
                    requests.push({season});
                    return reply({season_number: season, episodes: lists[season] || []});
                }
                const number = Number(match[2]);
                const language = url.searchParams.get("language");
                requests.push({season, number, language});
                return reply({...entry(season, number), name: language === "en-US"
                    ? `Episode ${season}:${number}` : `Полная серия ${season}:${number}`});
            }
        }
    });
    const marksKey = `kgSeries.episodes.v1.${ID}`;
    await page.addInitScript(({origin, marksKey}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem(marksKey, JSON.stringify(["1:1"]));
    }, {origin: LOCAL_ORIGIN, marksKey});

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
    const episode = page.locator("dialog.kg-episode-page[open]");
    const row = (season, number) => parent.locator(`[data-series-episode="${season}:${number}"]`);
    return {
        async open(season, number) {
            await row(season, number).click();
            await expect(episode).toHaveCount(1);
            await expect(episode).toBeVisible();
        },
        row, episode, errors,
        marks: () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), marksKey),
        seasonRequests: () => requests.filter(item => item.number === undefined).map(item => item.season),
        detailRequests: () => requests.filter(item => item.language === "ru-RU").map(item => [item.season, item.number]),
        heading: episode.locator(".kg-ep-title h2"),
        context: episode.locator(".kg-ep-context"),
        next: episode.locator("[data-ep-next]"),
        back: episode.locator("[data-ep-back]"),
        status: episode.locator(".kg-ep-status")
    };
}

async function expectEpisode(ui, season, number) {
    await expect(ui.heading).toHaveText(`${number}. Полная серия ${season}:${number}`);
    await expect(ui.context).toContainText(`Сезон ${season}`);
    await expect(ui.context).toContainText(`Эпизод ${number}`);
    await expect(ui.status).toHaveText("");
}

test("FT-05.06.1 Next episode follows numbers, retains viewing history and restores keyboard focus", async ({page, context}) => {
    const ui = await setup({page, context}, {
        seasons: [[1, 3]], lists: {1: [entry(1, 4), entry(1, 1), entry(1, 3)]}
    });
    await ui.open(1, 1);
    await expectEpisode(ui, 1, 1);
    await expect(ui.next).toContainText("Эпизод 3");
    await ui.next.focus();
    await page.keyboard.press("Enter");
    await expectEpisode(ui, 1, 3);
    await expect(ui.back).toBeFocused();
    expect(ui.seasonRequests()).toEqual([1]);
    expect(ui.detailRequests()).toEqual([[1, 1], [1, 3]]);
    expect(await ui.marks()).toEqual(["1:1"]);
    pass("Next picks the smallest larger episode number without marking it watched or jumping to the next season");

    await expect(ui.next).toContainText("Эпизод 4");
    await ui.next.click();
    await expectEpisode(ui, 1, 4);
    await expect(ui.next).toHaveCount(0);
    await ui.back.click();
    await expect(ui.episode).toHaveCount(0);
    await expect(ui.row(1, 1)).toBeFocused();
    expect(ui.detailRequests()).toEqual([[1, 1], [1, 3], [1, 4]]);
    expect(ui.errors).toEqual([]);
    pass("The final episode has no next action and Back returns to the original row after multiple moves");
});

test("FT-05.06.1 Cross-season transition skips empty seasons and chooses the first valid episode", async ({page, context}) => {
    const ui = await setup({page, context}, {
        seasons: [[1, 1], [2, 0], [3, 2]],
        lists: {1: [entry(1, 1)], 3: [entry(3, 4), null, entry(3, 0), entry(3, 2)]}
    });
    await ui.open(1, 1);
    await expectEpisode(ui, 1, 1);
    await expect(ui.next).toContainText("Сезон 3");
    expect(ui.seasonRequests()).toEqual([1]);
    await ui.next.click();
    await expectEpisode(ui, 3, 2);
    expect(ui.seasonRequests()).toEqual([1, 3]);
    expect(ui.detailRequests()).toEqual([[1, 1], [3, 2]]);
    await expect(ui.next).toContainText("Эпизод 4");
    expect(await ui.marks()).toEqual(["1:1"]);
    expect(ui.errors).toEqual([]);
    pass("Only the next nonempty season is requested and invalid entries cannot block its first valid episode");
});

test("FT-05.06.1 A final episode followed only by an empty season has no next action", async ({page, context}) => {
    const ui = await setup({page, context}, {
        seasons: [[1, 1], [2, 0]], lists: {1: [entry(1, 1)]}
    });
    await ui.open(1, 1);
    await expectEpisode(ui, 1, 1);
    await expect(ui.next).toHaveCount(0);
    expect(ui.seasonRequests()).toEqual([1]);
    expect(ui.detailRequests()).toEqual([[1, 1]]);
    expect(ui.errors).toEqual([]);
    pass("A declared but empty later season does not create an unusable Next button or request");
});
