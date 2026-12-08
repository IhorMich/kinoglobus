"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992771;
const TV_ID = 1000000000000 + ID;
const TITLE = "Портовые огни";
const MOVIE = "Другой берег";
const TV = `/3/tv/${ID}`;
const EPISODE_KEY = `${TV_ID}:1:1`;

function reply(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

test("FT-06.04 Series viewing history preserves independent episode and movie entries", async ({page, context}) => {
    test.setTimeout(90000);
    const show = {
        id: ID, name: TITLE, original_name: TITLE, media_type: "tv", adult: false,
        original_language: "ru", overview: "История о городе у моря.", first_air_date: "2020-03-01"
    };
    const episode = {id: 4242, season_number: 1, episode_number: 1, name: "Огни", runtime: 40};
    const second = {id: 4243, season_number: 1, episode_number: 2, name: "Порт", runtime: 40};
    const base = createCatalogHttpMock();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === TITLE) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [show]});
                }
                switch (url.pathname) {
                    case TV: return reply({...show, seasons: [{season_number: 1, episode_count: 2}]});
                    case TV + "/videos": return reply({results: []});
                    case TV + "/season/1": return reply({season_number: 1, episodes: [episode, second]});
                    default: return base.dispatch(input);
                }
            }
        }
    });
    await page.addInitScript(({origin, id, movieTitle}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (localStorage.getItem("ft0604Initialized")) return;
        localStorage.setItem("watched", JSON.stringify([{
            id, title: movieTitle, adult: false, release_date: "2021-08-03",
            runtime: 94, watchedAt: "2026-03-15T12:00:00.000Z"
        }]));
        localStorage.setItem("seen", JSON.stringify([id]));
        localStorage.setItem("ft0604Initialized", "1");
    }, {origin: LOCAL_ORIGIN, id: ID, movieTitle: MOVIE});

    const filmDialog = page.locator("dialog.kg-film-dialog[open]");
    const series = filmDialog.locator(`[data-selected-film="${TV_ID}"]`);
    const seriesMark = series.locator(`[data-film-watched="${TV_ID}"]`);
    const episodeMark = series.locator('[data-series-watched="1:1"]');
    const secondMark = series.locator('[data-series-watched="1:2"]');
    const note = page.locator("#kg-viewing-note[open]");
    const confirm = page.locator("dialog.kg-confirm-dialog[open]");
    const history = page.locator("#kg-viewing-history[open]");
    const filter = type => history.locator(`[data-vh-filter="${type}"]`);
    const movieRow = history.locator(`[data-vh-open="${ID}"]`);
    const seriesRow = history.locator(`[data-vh-open="${TV_ID}"]`);
    const episodeRow = history.locator(`[data-vh-open="${EPISODE_KEY}"]`);

    async function openSeriesFromSearch() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.locator("[data-kg-search-open]:visible").first().click();
        const search = page.locator("#kg-global-search");
        await search.locator('input[type="search"]').fill(TITLE);
        await search.locator("[data-kgs-item]").and(
            search.getByRole("button", {name: "Открыть сериал " + TITLE, exact: true})
        ).click({timeout: 15000});
    }

    async function saveNote() {
        await expect(note).toBeVisible();
        await note.locator('[data-date-preset="today"]').click();
        await note.locator('button[type="submit"]').click();
        await expect(note).toHaveCount(0);
    }

    async function openSeriesHistory() {
        await page.evaluate(() => window.KGStartDemoSession("", "MOVEN FT06 TV"));
        await page.locator('[data-profile-action="series-history"]:visible').click();
        await expect(filter("series")).toHaveAttribute("aria-pressed", "true");
    }

    const response = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(response.status()).toBe(200);
    await openSeriesFromSearch();

    await expect(seriesMark).toHaveAttribute("aria-pressed", "false");
    await episodeMark.click();
    await saveNote();
    await expect(episodeMark).toHaveAttribute("aria-pressed", "true");
    await expect(seriesMark).toHaveAttribute("aria-pressed", "false");
    await filmDialog.locator("[data-kg-film-back]").click();
    await page.locator("#kg-global-search [data-kgs-close]").click();
    await openSeriesHistory();
    await expect(episodeRow).toBeVisible();
    await expect(seriesRow).toHaveCount(0);
    await expect(movieRow).toHaveCount(0);
    await history.locator("[data-vh-close]").click();
    console.log("PASS: An episode appears in series history without marking the entire series");

    await page.locator("#kg-profile[open] [data-profile-back]").click();
    await openSeriesFromSearch();
    await seriesMark.click();
    await saveNote();
    await expect(seriesMark).toHaveAttribute("aria-pressed", "true");
    await expect(episodeMark).toHaveAttribute("aria-pressed", "true");
    await expect(secondMark).toHaveAttribute("aria-pressed", "false");
    await filmDialog.locator("[data-kg-film-back]").click();
    await page.locator("#kg-global-search [data-kgs-close]").click();
    await openSeriesHistory();
    await expect(seriesRow).toBeVisible();
    await expect(episodeRow).toBeVisible();
    await filter("all").click();
    await expect(history.locator("[data-vh-open]")).toHaveCount(3);
    await expect(movieRow).toBeVisible();
    await page.reload({waitUntil: "domcontentloaded"});
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await openSeriesHistory();
    await filter("all").click();
    await expect(history.locator("[data-vh-open]")).toHaveCount(3);
    await expect(seriesRow).toBeVisible();
    await expect(episodeRow).toBeVisible();
    await expect(movieRow).toBeVisible();
    console.log("PASS: Series, episode and movie with the same TMDB ID keep distinct history rows after reload");

    await seriesRow.click();
    await seriesMark.click();
    await confirm.locator("[data-removal-cancel]").click();
    await expect(seriesMark).toHaveAttribute("aria-pressed", "true");
    await seriesMark.click();
    await confirm.locator("[data-removal-confirm]").click();
    await expect(seriesMark).toHaveAttribute("aria-pressed", "false");
    await expect(episodeMark).toHaveAttribute("aria-pressed", "true");
    await filmDialog.locator("[data-kg-film-back]").click();
    await expect(seriesRow).toHaveCount(0);
    await expect(episodeRow).toBeVisible();
    await expect(movieRow).toBeVisible();
    console.log("PASS: Only confirmed series removal changes history and preserves the other records");

    await page.reload({waitUntil: "domcontentloaded"});
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await openSeriesHistory();
    await expect(episodeRow).toBeVisible();
    await expect(seriesRow).toHaveCount(0);
    await filter("film").click();
    await expect(movieRow).toBeVisible();
    await expect(episodeRow).toHaveCount(0);
    expect(errors).toEqual([]);
    console.log("PASS: Reload keeps the episode and movie and leaves the removed series out of history");
});
