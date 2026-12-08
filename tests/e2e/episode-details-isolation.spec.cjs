"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992753;
const TITLE = "Два огня";
const TV = `/3/tv/${ID}`;
const NOTE = "Персонаж находит тайник за маяком.";
const metadata = {
    1: {name: "Первый огонь", overview: "Самый первый маяк оказывается секретным знаком."},
    2: {name: "Второй огонь", overview: "Второй маяк указывает маршрут к архиву."}
};

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json", "cache-control": "no-store"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, {spoilers = false, onPrimary = episode => reply(episode)} = {}) {
    const base = createCatalogHttpMock();
    const attempts = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const show = {
        id: ID, name: TITLE, original_name: TITLE, media_type: "tv", adult: false,
        original_language: "en", overview: "История о двух маяках.", first_air_date: "2020-03-01"
    };
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === TITLE) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [show]});
                }
                if (url.pathname === TV) {
                    return reply({...show, seasons: [{season_number: 1, episode_count: 2}],
                        number_of_seasons: 1, number_of_episodes: 2});
                }
                if (url.pathname === TV + "/videos") return reply({results: []});
                if (url.pathname === TV + "/season/1") {
                    return reply({season_number: 1, episodes: [1, 2].map(number => ({
                        season_number: 1, episode_number: number,
                        name: `Эпизод из списка ${number}`, overview: `Предварительный сюжет ${number}.`
                    }))});
                }
                const match = new RegExp(`^${TV}/season/1/episode/([12])$`).exec(url.pathname);
                if (!match) return base.dispatch(input);
                const number = Number(match[1]);
                const episode = {season_number: 1, episode_number: number, ...metadata[number]};
                if (url.searchParams.get("language") === "en-US") return reply({...episode, name: `Episode ${number}`});
                const entry = {number, status: null};
                attempts.push(entry);
                const count = attempts.filter(item => item.number === number).length;
                const result = await onPrimary(episode, count);
                entry.status = result.status;
                return result;
            }
        }
    });
    await page.addInitScript(({origin, id, note, hideSpoilers}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgCinemaDiaryHideSpoilers", JSON.stringify(hideSpoilers));
        if (hideSpoilers) {
            localStorage.setItem(`kgSeries.episodes.v1.${id}`, JSON.stringify(["1:2"]));
            localStorage.setItem(`kgSeries.episodeNotes.v1.${id}`, JSON.stringify({"1:2": {text: note, spoiler: true}}));
        }
    }, {origin: LOCAL_ORIGIN, id: ID, note: NOTE, hideSpoilers: spoilers});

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
    const row = number => parent.locator(`[data-series-episode="1:${number}"]`);
    const episode = page.locator("dialog.kg-episode-page[open]");
    return {
        async open(number) {
            await row(number).click();
            await expect(episode).toHaveCount(1);
            await expect(episode).toBeVisible();
        },
        async back(number) {
            await episode.locator("[data-ep-back]").click();
            await expect(episode).toHaveCount(0);
            await expect(row(number)).toBeFocused();
        },
        outcome: number => attempts.filter(item => item.number === number).map(item => item.status),
        episode, row, errors,
        heading: episode.locator(".kg-ep-title h2"),
        synopsis: episode.locator("[data-ep-synopsis]"),
        status: episode.locator(".kg-ep-status")
    };
}

for (const status of [200, 503]) {
    test(`FT-05.05.3 Late HTTP ${status} for a closed episode cannot alter the next opened episode`, async ({page, context}) => {
        let release;
        const held = new Promise(resolve => { release = resolve; });
        const ui = await setup({page, context}, {
            async onPrimary(episode, count) {
                if (episode.episode_number !== 1 || count !== 1) return reply(episode);
                await held;
                return status === 200 ? reply(episode) : reply({success: false}, status);
            }
        });
        try {
            await ui.open(1);
            await expect(ui.heading).toHaveText("1. Эпизод из списка 1");
            await expect.poll(() => ui.outcome(1)).toEqual([null]);
            await ui.back(1);
            await ui.open(2);
            await expect(ui.heading).toHaveText("2. " + metadata[2].name);
            await expect(ui.synopsis).toHaveText(metadata[2].overview);

            const lateResponse = page.waitForResponse(item =>
                new URL(item.url()).pathname === TV + "/season/1/episode/1" &&
                new URL(item.url()).searchParams.get("language") === "ru-RU"
            );
            release();
            const delivered = await lateResponse;
            expect(delivered.status()).toBe(status);
            if (status === 200) await delivered.finished();
            // The application handles HTTP errors at the headers without reading the body.
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            await expect(ui.heading).toHaveText("2. " + metadata[2].name);
            await expect(ui.synopsis).toHaveText(metadata[2].overview);
            await expect(ui.status).toHaveText("");
            await expect(ui.episode).not.toContainText(metadata[1].overview);
            pass(`Late HTTP ${status} changes neither the current episode identity nor its error state`);

            await ui.back(2);
            await ui.open(1);
            await expect(ui.heading).toHaveText("1. " + metadata[1].name);
            await expect(ui.synopsis).toHaveText(metadata[1].overview);
            expect(ui.outcome(1)).toEqual(status === 200 ? [200] : [503, 200]);
            expect(ui.outcome(2)).toEqual([200]);
            expect(ui.errors).toEqual([]);
            pass("Reopening the original episode uses only its cache or retries its own failed request");
        } finally {
            release();
        }
    });
}

test("FT-05.05.3 Unwatched synopsis stays out of the DOM until reveal and keyboard focus survives toggling", async ({page, context}) => {
    const ui = await setup({page, context}, {spoilers: true});
    await expect(ui.row(1)).toContainText("Описание скрыто");
    await expect(ui.row(1)).not.toContainText("Предварительный сюжет 1.");
    await ui.open(1);
    await expect(ui.heading).toHaveText("1. " + metadata[1].name);
    const toggle = ui.episode.locator("[data-ep-reveal-synopsis]");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(ui.synopsis).toHaveCount(0);
    await expect(ui.episode).not.toContainText(metadata[1].overview);
    pass("Unwatched episode does not insert the synopsis into the list or episode dialog before reveal");

    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(ui.synopsis).toHaveText(metadata[1].overview);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(toggle).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(ui.synopsis).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toBeFocused();
    await ui.back(1);
    await ui.open(1);
    await expect(ui.synopsis).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(ui.errors).toEqual([]);
    pass("Reveal and hide retain keyboard focus and reopening restores the default spoiler protection");
});

test("FT-05.05.3 Watched synopsis is visible while a spoiler-tagged personal note requires explicit reveal", async ({page, context}) => {
    const ui = await setup({page, context}, {spoilers: true});
    await ui.open(2);
    await expect(ui.heading).toHaveText("2. " + metadata[2].name);
    await expect(ui.synopsis).toHaveText(metadata[2].overview);
    await expect(ui.episode.locator("[data-ep-reveal-synopsis]")).toHaveCount(0);
    const note = ui.episode.locator(".kg-ep-note-text");
    const reveal = note.locator("[data-ep-reveal-note]");
    await expect(note).toContainText("Заметка содержит спойлеры");
    await expect(note).not.toContainText(NOTE);
    await reveal.click();
    await expect(note).toContainText(NOTE);
    await expect(reveal).toHaveCount(0);
    await ui.back(2);
    await ui.open(2);
    await expect(note).not.toContainText(NOTE);
    await expect(reveal).toBeVisible();
    expect(ui.errors).toEqual([]);
    pass("A watched episode exposes its synopsis but its spoiler note stays hidden until local reveal");
});
