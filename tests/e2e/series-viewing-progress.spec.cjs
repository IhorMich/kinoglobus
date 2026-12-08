"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

test.describe.configure({timeout: 60000});

const ID = 992770;
const TITLE = "Меридианы просмотра";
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

async function setup({page, context}) {
    const seasons = [[0, 1], [1, 3], [2, 1], [3, 0]];
    const lists = {0: [entry(0, 1)], 1: [entry(1, 1), entry(1, 3), entry(1, 4)], 2: [entry(2, 1)]};
    const base = createCatalogHttpMock();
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
                    return reply({season_number: season, episodes: lists[season] || []});
                }
                const number = Number(match[2]);
                const language = url.searchParams.get("language");
                return reply({...entry(season, number), name: language === "en-US"
                    ? `Episode ${season}:${number}` : `Полная серия ${season}:${number}`});
            }
        }
    });
    const marksKey = `kgSeries.episodes.v1.${ID}`;
    await page.addInitScript(origin => {
        if (location.origin === origin) {
            localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        }
    }, LOCAL_ORIGIN);

    const parent = page.locator("dialog.kg-film-dialog[open] .kg-series-detail");
    const episode = page.locator("dialog.kg-episode-page[open]");
    const note = page.locator("#kg-viewing-note[open]");
    const confirmation = page.locator("dialog.kg-confirm-dialog[open]");
    const mark = (season, number) => parent.locator(`[data-series-watched="${season}:${number}"]`);

    async function openSeries() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.locator("[data-kg-search-open]:visible").first().click();
        const search = page.locator("#kg-global-search");
        await search.locator('input[type="search"]').fill(TITLE);
        const result = search.locator("[data-kgs-item]").and(
            search.getByRole("button", {name: "Открыть сериал " + TITLE, exact: true})
        );
        await expect(result).toHaveCount(1, {timeout: 15000});
        await result.click();
    }

    async function saveNote() {
        await expect(note).toBeVisible();
        await note.locator('[data-date-preset="today"]').click();
        await note.locator('button[type="submit"]').click();
        await expect(note).toHaveCount(0);
    }

    async function exactProgress(count, total, percent) {
        const region = parent.locator(".kg-sd-progress");
        const progress = region.getByRole("progressbar", {name: "Прогресс просмотра"});
        await expect(progress).toHaveAttribute("value", String(count));
        await expect(progress).toHaveAttribute("max", String(total));
        await expect(region.locator("b")).toHaveText(`${count} из ${total} серий · ${percent}%`);
    }

    const started = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(started.status()).toBe(200);
    await openSeries();

    return {
        parent, episode, note, confirmation, mark, exactProgress, saveNote, openSeries, errors,
        marks: () => page.evaluate(key => JSON.parse(localStorage.getItem(key) || "[]").sort(), marksKey),
        select: season => parent.locator(`[data-series-season="${season}"]`).click(),
        row: (season, number) => parent.locator(`[data-series-episode="${season}:${number}"]`)
    };
}

test("FT-05.07 Season progress follows saved marks and survives reload", async ({page, context}) => {
    test.setTimeout(90000);
    const ui = await setup({page, context});
    await ui.exactProgress(0, 3, 0);

    await ui.mark(1, 1).click();
    await expect(ui.note).toBeVisible();
    await ui.note.locator("[data-close]").first().click();
    await ui.exactProgress(0, 3, 0);
    expect(await ui.marks()).toEqual([]);
    pass("Cancelling a viewing note preserves the zero count and storage");

    await ui.mark(1, 1).click();
    await ui.saveNote();
    await ui.exactProgress(1, 3, 33);
    await expect(ui.mark(1, 1)).toHaveAttribute("aria-pressed", "true");
    await expect(ui.mark(1, 3)).toHaveAttribute("aria-pressed", "false");

    await ui.row(1, 3).click();
    const episodeMark = ui.episode.locator("[data-ep-watched]");
    await expect(episodeMark).toHaveAttribute("aria-pressed", "false");
    await episodeMark.click();
    await ui.saveNote();
    await expect(episodeMark).toHaveAttribute("aria-pressed", "true");
    await ui.episode.locator("[data-ep-back]").click();
    await ui.exactProgress(2, 3, 67);
    expect(await ui.marks()).toEqual(["1:1", "1:3"]);
    pass("Marking from both screens updates exact count, maximum and rounded percentage");

    await ui.mark(1, 4).click();
    await ui.saveNote();
    await ui.exactProgress(3, 3, 100);

    await ui.mark(1, 1).click();
    await ui.confirmation.locator("[data-removal-cancel]").click();
    await ui.exactProgress(3, 3, 100);
    expect(await ui.marks()).toEqual(["1:1", "1:3", "1:4"]);
    await ui.mark(1, 1).click();
    await ui.confirmation.locator("[data-removal-confirm]").click();
    await ui.exactProgress(2, 3, 67);
    await expect(ui.mark(1, 1)).toHaveAttribute("aria-pressed", "false");
    expect(await ui.marks()).toEqual(["1:3", "1:4"]);
    pass("Completion reaches 100 percent and only confirmed removal reduces progress");

    await page.reload({waitUntil: "domcontentloaded"});
    await ui.openSeries();
    await ui.exactProgress(2, 3, 67);
    await expect(ui.mark(1, 3)).toHaveAttribute("aria-pressed", "true");
    expect(await ui.marks()).toEqual(["1:3", "1:4"]);
    expect(ui.errors).toEqual([]);
    pass("Reload restores exact progress and watched state");
});

test("FT-05.07 Specials, regular seasons and empty seasons have independent progress", async ({page, context}) => {
    const ui = await setup({page, context});
    await ui.exactProgress(0, 3, 0);
    await ui.mark(1, 1).click();
    await ui.saveNote();
    await ui.exactProgress(1, 3, 33);

    await ui.select(2);
    await ui.exactProgress(0, 1, 0);
    await expect(ui.mark(2, 1)).toHaveAttribute("aria-pressed", "false");
    await ui.mark(2, 1).click();
    await ui.saveNote();
    await ui.exactProgress(1, 1, 100);

    await ui.select(0);
    await ui.exactProgress(0, 1, 0);
    await expect(ui.mark(0, 1)).toHaveAttribute("aria-pressed", "false");
    await ui.mark(0, 1).click();
    await ui.saveNote();
    await ui.exactProgress(1, 1, 100);
    pass("The same episode number has independent progress in both seasons and specials");

    await ui.select(3);
    await expect(ui.parent.getByText("Эпизоды пока не объявлены.", {exact: true})).toBeVisible();
    await expect(ui.parent.getByRole("progressbar")).toHaveCount(0);
    await ui.select(1);
    await ui.exactProgress(1, 3, 33);
    await expect(ui.mark(1, 1)).toHaveAttribute("aria-pressed", "true");
    expect(await ui.marks()).toEqual(["0:1", "1:1", "2:1"]);
    expect(ui.errors).toEqual([]);
    pass("Empty season has no stale progress and switching back restores the original count");
});
