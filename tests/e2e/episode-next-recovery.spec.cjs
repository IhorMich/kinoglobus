"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992761;
const TITLE = "Порт на рассвете";
const TV = `/3/tv/${ID}`;
const NEXT_SEASON = TV + "/season/2";
const ERROR = "Не удалось загрузить следующий эпизод.";
const entry = (season, number) => ({
    season_number: season, episode_number: number,
    name: `Серия ${season}:${number}`, overview: `Сюжет ${season}:${number}`
});

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json", "cache-control": "no-store"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, onNextSeason, beforeDetails = () => {}) {
    const base = createCatalogHttpMock();
    const attempts = [];
    const detailRequests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const show = {
        id: ID, name: TITLE, original_name: TITLE, media_type: "tv", adult: false,
        original_language: "en", overview: "История о порте.", first_air_date: "2020-03-01"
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
                        seasons: [1, 2].map(season_number => ({season_number, episode_count: 1}))});
                }
                if (url.pathname === TV + "/videos") return reply({results: []});
                if (url.pathname === TV + "/season/1") {
                    return reply({season_number: 1, episodes: [entry(1, 1)]});
                }
                if (url.pathname === NEXT_SEASON) {
                    const attempt = {status: null};
                    attempts.push(attempt);
                    const result = await onNextSeason(attempts.length);
                    attempt.status = result.status;
                    return result;
                }
                const match = new RegExp(`^${TV}/season/(\\d+)/episode/(\\d+)$`).exec(url.pathname);
                if (!match) return base.dispatch(input);
                const [season, number] = match.slice(1).map(Number);
                const language = url.searchParams.get("language");
                if (language === "ru-RU") {
                    detailRequests.push([season, number]);
                    await beforeDetails(season, number);
                }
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
    const row = parent.locator('[data-series-episode="1:1"]');
    const episode = page.locator("dialog.kg-episode-page[open]");
    return {
        async open() {
            await row.click();
            await expect(episode).toHaveCount(1);
            await expect(episode).toBeVisible();
        },
        row, episode, errors, detailRequests,
        marks: () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), marksKey),
        statuses: () => attempts.map(item => item.status),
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
}

for (const failure of [
    {label: "HTTP 503", response: reply({success: false}, 503), keyboard: true},
    {label: "wrong season envelope", response: reply({season_number: 1, episodes: [entry(1, 1)]}), keyboard: false}
]) {
    test(`FT-05.06.2 Cross-season transition can retry after ${failure.label}`, async ({page, context}) => {
        const ui = await setup({page, context}, count =>
            count === 1 ? failure.response : reply({season_number: 2, episodes: [entry(2, 1)]})
        );
        await ui.open();
        await expectEpisode(ui, 1, 1);
        if (failure.keyboard) {
            await ui.next.focus();
            await page.keyboard.press("Enter");
        } else {
            await ui.next.click();
        }
        await expect(ui.status).toHaveText(ERROR);
        await expectEpisode(ui, 1, 1);
        await expect(ui.next).toBeEnabled();
        expect(ui.detailRequests).toEqual([[1, 1]]);
        expect(ui.statuses()).toEqual([failure.response.status]);
        pass(`The card stays on the current episode and permits retry after ${failure.label}`);

        if (failure.keyboard) {
            await expect(ui.next).toBeFocused();
            await page.keyboard.press("Enter");
        } else {
            await ui.next.click();
        }
        await expectEpisode(ui, 2, 1);
        await expect(ui.status).toHaveText("");
        expect(ui.statuses()).toEqual([failure.response.status, 200]);
        expect(ui.detailRequests).toEqual([[1, 1], [2, 1]]);
        expect(await ui.marks()).toEqual(["1:1"]);
        expect(ui.errors).toEqual([]);
        pass("Retry loads the intended season and episode without modifying viewing history");
    });
}

test("FT-05.06.2 A foreign episode in the next season response cannot become the target", async ({page, context}) => {
    const ui = await setup({page, context}, () => reply({season_number: 2, episodes: [
        entry(1, 1), {...entry(2, 1), season_number: null}, entry(2, 2)
    ]}));
    await ui.open();
    await expectEpisode(ui, 1, 1);
    await ui.next.click();
    await expectEpisode(ui, 2, 2);
    await expect(ui.status).toHaveText("");
    expect(ui.statuses()).toEqual([200]);
    expect(ui.detailRequests).toEqual([[1, 1], [2, 2]]);
    expect(ui.errors).toEqual([]);
    pass("Only episodes identified as belonging to the requested season can be opened");
});

test("FT-05.06.2 A late next-season response cannot change a newly reopened episode", async ({page, context}) => {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const ui = await setup({page, context}, async count => {
        if (count === 1) await pending;
        return reply({season_number: 2, episodes: [entry(2, 1)]});
    });
    try {
        await ui.open();
        await expectEpisode(ui, 1, 1);
        await ui.next.click();
        await expect(ui.next).toBeDisabled();
        await expect.poll(ui.statuses).toEqual([null]);
        await ui.back.click();
        await expect(ui.episode).toHaveCount(0);
        await expect(ui.row).toBeFocused();

        await ui.open();
        await expectEpisode(ui, 1, 1);
        const lateResponse = page.waitForResponse(item =>
            new URL(item.url()).pathname === NEXT_SEASON && item.status() === 200
        );
        release();
        await (await lateResponse).finished();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await expectEpisode(ui, 1, 1);
        await expect(ui.status).toHaveText("");
        await expect(ui.next).toBeEnabled();
        expect(ui.detailRequests).toEqual([[1, 1]]);
        pass("A late response for the closed dialog cannot open an episode in the newly opened dialog");

        await ui.next.click();
        await expectEpisode(ui, 2, 1);
        expect(ui.statuses()).toEqual([200, 200]);
        expect(ui.detailRequests).toEqual([[1, 1], [2, 1]]);
        expect(ui.errors).toEqual([]);
        pass("The newly opened dialog can still request and navigate to the correct season");
    } finally {
        release();
    }
});

test("FT-05.06.2 Episode hydration keeps Next disabled until the season response arrives", async ({page, context}) => {
    let releaseDetails;
    let releaseSeason;
    const heldDetails = new Promise(resolve => { releaseDetails = resolve; });
    const heldSeason = new Promise(resolve => { releaseSeason = resolve; });
    const ui = await setup({page, context}, async () => {
        await heldSeason;
        return reply({season_number: 2, episodes: [entry(2, 1)]});
    }, season => season === 1 ? heldDetails : undefined);

    try {
        await ui.open();
        await expect(ui.heading).toHaveText("1. Серия 1:1");
        await ui.next.click();
        await expect(ui.next).toBeDisabled();
        await expect.poll(ui.statuses).toEqual([null]);

        releaseDetails();
        await expectEpisode(ui, 1, 1);
        await expect(ui.next).toBeDisabled();
        expect(ui.statuses()).toEqual([null]);

        releaseSeason();
        await expectEpisode(ui, 2, 1);
        expect(ui.statuses()).toEqual([200]);
        expect(ui.detailRequests).toEqual([[1, 1], [2, 1]]);
        expect(ui.errors).toEqual([]);
        pass("Rendering newly loaded current metadata leaves the pending Next action locked");
    } finally {
        releaseDetails();
        releaseSeason();
    }
});
