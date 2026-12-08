"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const TODAY = "2026-12-07";
const LATER = "2026-12-09";
const NEXT_MONTH = "2027-01-03";
const FIRST = {id: 993001, name: "Огни залива", adult: false, first_air_date: "2026-12-01", networks: [{name: "Netflix"}]};
const SECOND = {id: 993002, name: "Зимний рейс", adult: false, first_air_date: "2026-12-01", networks: [{name: "Apple TV+"}]};
const ID = 1000000000000 + FIRST.id;

const episode = (number, date, name) => ({
    id: 993300 + number, season_number: 1, episode_number: number, air_date: date, name,
    overview: "История о морском путешествии.", runtime: 45, vote_average: 8
});
const firstEpisode = episode(1, TODAY, "Первое плавание");
const laterEpisode = episode(2, LATER, "Новый берег");
const januaryEpisode = episode(3, NEXT_MONTH, "Северный порт");
const secondEpisode = episode(1, LATER, "Зимняя смена");

function json(body, status = 200) {
    return {status, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

async function setup(page, context) {
    const base = createCatalogHttpMock();
    const errors = [], schedule = [];
    let blocked = true;
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {async dispatch(input) {
        const url = new URL(input.url);
        const start = url.searchParams.get("air_date.gte");
        if (url.pathname === "/3/discover/tv" && start) {
            const number = Number(url.searchParams.get("page") || 1);
            schedule.push([start, url.searchParams.get("air_date.lte"), number]);
            if (blocked) return json({status_message: "Temporary test error"}, 503);
            const january = start === "2027-01-01";
            return json({page: number, total_pages: january ? 1 : 2,
                results: january || number === 1 ? [FIRST] : [FIRST, SECOND]});
        }
        if (url.pathname === "/3/discover/movie" && url.searchParams.has("primary_release_date.gte")) {
            return json({page: 1, total_pages: 1, results: []});
        }
        for (const [show, episodes] of [[FIRST, [firstEpisode, laterEpisode, januaryEpisode]], [SECOND, [secondEpisode]]]) {
            const root = `/3/tv/${show.id}`;
            if (url.pathname === root) return json({...show,
                seasons: [{season_number: 1, air_date: show.first_air_date, episode_count: episodes.length}],
                next_episode_to_air: episodes[0]});
            if (url.pathname === root + "/season/1") return json({season_number: 1, episodes});
            const entry = episodes.find(item => url.pathname === root + "/season/1/episode/" + item.episode_number);
            if (entry) return json(entry);
        }
        return base.dispatch(input);
    }}});
    await page.clock.setFixedTime(new Date(TODAY + "T12:00:00+01:00"));
    await page.addInitScript(({origin, id, first}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
        localStorage.setItem("kgSeries.bookmarks", JSON.stringify({[id]: {...first, id, title: first.name}}));
    }, {origin: LOCAL_ORIGIN, id: ID, first: FIRST});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    return {errors, schedule, recover() {blocked = false;}};
}

test("FT-07.01 Series releases recover through the calendar available from the profile", async ({page, context}) => {
    test.setTimeout(90000);
    const ui = await setup(page, context);
    await page.evaluate(() => window.KGStartDemoSession("", "MOVEN FT07 Calendar"));
    await page.locator('#kg-profile[open] [data-profile-action="calendar"][data-profile-calendar]').click();
    const calendar = page.locator("#kg-personal-calendar[open]");
    await calendar.locator('[data-mc-scope="all"]').click();
    await expect(calendar.getByText("Не удалось загрузить часть премьер.")).toBeVisible();
    ui.recover();
    await calendar.getByRole("button", {name: "Повторить"}).click();
    const releases = calendar.locator("[data-mc-release]");
    await expect(releases.filter({hasText: firstEpisode.name})).toHaveCount(1);
    await expect(releases.filter({hasText: laterEpisode.name})).toHaveCount(1);
    await expect(releases.filter({hasText: januaryEpisode.name})).toHaveCount(0);
    expect(ui.schedule.filter(([start]) => start === "2026-12-01")).toEqual([
        ["2026-12-01", "2026-12-31", 1], ["2026-12-01", "2026-12-31", 1]
    ]);
    console.log("PASS: A failed TV schedule retries the same month and deduplicates episode sources");

    await calendar.locator('[data-mc-date="2026-12-09"]').click();
    await calendar.getByRole("button", {name: "Показать ещё"}).click();
    await expect(releases.filter({hasText: laterEpisode.name})).toHaveCount(1);
    await expect(releases.filter({hasText: secondEpisode.name})).toHaveCount(1);
    await calendar.locator("[data-mc-expand]").press("Enter");
    await expect(calendar.locator("[data-mc-expand]")).toHaveAttribute("aria-expanded", "false");
    await calendar.locator('[data-mc-filter="Apple TV"]').press("Enter");
    await expect(releases).toHaveCount(1);
    await releases.filter({hasText: secondEpisode.name}).click();
    const details = page.locator("dialog.kg-episode-page[open]");
    await expect(details.getByRole("heading", {name: "1. " + secondEpisode.name, exact: true})).toBeVisible();
    await details.locator("[data-ep-back]").click();
    await expect(calendar).toBeVisible();
    await expect(calendar.locator('[data-mc-date="2026-12-09"]')).toHaveAttribute("aria-pressed", "true");
    expect(ui.errors).toEqual([]);
    console.log("PASS: Pagination, platform filtering and opening an episode preserve the selected schedule date");
});

test("FT-07.01 Standalone series calendar switches month and uses only bookmarked series in tracked mode", async ({page, context}) => {
    test.setTimeout(90000);
    const ui = await setup(page, context);
    ui.recover();
    // The standalone screen has no menu link. Dispatch its route through the existing navigation.
    await page.locator('[data-media-view="series"]:visible').click();
    await page.locator('[data-view="collections"]:visible').first().click();
    await page.locator('nav[data-media="tv"]:has([data-collection-route="series-gold"])').evaluate(nav => {
        const route = document.createElement("button");
        route.dataset.collectionRoute = "series-calendar";
        nav.append(route);
        route.click();
        route.remove();
    });
    const calendar = page.locator(".kg-cal:not([hidden])");
    const rows = calendar.locator(".kg-cal-episode");
    await expect(rows).toHaveCount(2);
    await expect(calendar.locator(`[data-cal-date="${TODAY}"]`)).toHaveAttribute("aria-current", "date");
    await calendar.locator("[data-cal-more]").click();
    await expect(rows).toHaveCount(3);
    await calendar.locator(`[data-cal-date="${LATER}"]`).click();
    await expect(rows).toHaveCount(2);
    await calendar.locator('[data-cal-service="Apple TV"]').click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(SECOND.name);
    await calendar.locator('[data-cal-mode="tracked"]').click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(laterEpisode.name);
    await expect(rows).not.toContainText(SECOND.name);
    console.log("PASS: Standalone calendar combines dates, platform filters and bookmarked-series selection");

    await calendar.locator('[data-cal-month="1"]').click();
    await expect(calendar.locator('[data-cal-date="2027-01-01"]')).toHaveAttribute("aria-pressed", "true");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(januaryEpisode.name);
    await calendar.locator("[data-cal-expand]").click();
    await expect(calendar.locator("#kg-cal-grid")).toBeHidden();
    await expect(rows).toContainText(januaryEpisode.name);
    await calendar.locator("[data-cal-back]").click();
    await expect(calendar).toHaveCount(0);
    await expect(page.locator("#view-series-collections")).toBeVisible();
    expect(ui.errors).toEqual([]);
    console.log("PASS: Month navigation crosses the year boundary and the standalone calendar returns to TV collections");
});
