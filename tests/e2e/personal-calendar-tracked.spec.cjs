"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const STORAGE = "kg.releaseFollows.v1";
const TODAY = "2026-12-28";
const AIR_DATE = "2027-01-03";
const SERIES = 993021;
const OTHER = 993022;
const ENDED = 993023;
const TRAILER = 993024;
const MOVIE = 993025;

function record(kind, id, title, data = {}) {
    return {kind, id, key: `${kind}:${id}`, title, followedAt: 1, ...data};
}

test("FT-07.02 Personal calendar merges tracked episodes and keeps undated releases separate", async ({page, context}) => {
    test.setTimeout(90000);
    const seasonRow = {season: 1, number: 2, date: AIR_DATE, title: "Старая подпись"};
    const items = [
        record("series", SERIES, "Полярный журнал", {dates: [seasonRow], service: "Netflix"}),
        record("episode", SERIES, "Полярный журнал", {
            key: `episode:${SERIES}:1:2`, date: AIR_DATE, season: 1, number: 2,
            episodeTitle: "Новый берег", service: "Netflix"
        }),
        record("series", OTHER, "Ожидает дату", {dates: []}),
        record("series", ENDED, "Завершённый сериал", {dates: [], ended: true}),
        record("movie", TRAILER, "Только трейлер", {date: TODAY, settings: {releases: false, trailers: true, includeCalendar: true}}),
        record("movie", MOVIE, "Зимняя премьера", {date: AIR_DATE}),
    ];
    const saved = Object.fromEntries(items.map(item => [item.key, item]));
    const targets = new Set(items.map(item => item.id));
    const base = createCatalogHttpMock();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const path = new URL(input.url).pathname;
        const id = Number(/^\/3\/(?:tv|movie)\/(\d+)/.exec(path)?.[1]);
        if (targets.has(id)) {
            return {status: 503, headers: {"content-type": "application/json"}, body: '{"status_message":"Test metadata unavailable"}'};
        }
        return base.dispatch(input);
    }}});
    await page.clock.setFixedTime(new Date(TODAY + "T12:00:00+01:00"));
    await page.addInitScript(({origin, storage, saved}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (localStorage.getItem("ft0702Initialized")) return;
        localStorage.setItem(storage, JSON.stringify(saved));
        localStorage.setItem("ft0702Initialized", "1");
    }, {origin: LOCAL_ORIGIN, storage: STORAGE, saved});

    const calendar = page.locator("#kg-personal-calendar[open]");
    const day = value => calendar.locator(`[data-mc-date="${value}"]`);
    const cards = calendar.locator("article.kg-mc-release");
    const waiting = calendar.locator(".kg-mc-wait");
    const state = () => page.evaluate(storage => JSON.parse(localStorage.getItem(storage)), STORAGE);

    async function openFromProfile(action) {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.evaluate(() => {
            if (!window.KGOpenDemoProfile()) return window.KGStartDemoSession("", "MOVEN FT07 Personal calendar");
        });
        await page.locator(`#kg-profile[open] ${action}`).click();
        await expect(calendar).toBeVisible();
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openFromProfile('[data-profile-action="week"]');
    await expect(calendar.locator("[data-mc-expand]")).toHaveAttribute("aria-expanded", "false");
    await expect(calendar.locator("[data-mc-date]")).toHaveCount(7);
    await expect(day(TODAY)).toHaveAttribute("aria-current", "date");
    await expect(day(AIR_DATE)).toBeVisible();
    await expect(calendar.locator('[data-mc-scope="tracked"] small')).toHaveText("5");
    await expect(waiting).toHaveCount(1);
    await expect(waiting).toContainText("Ожидает дату");
    await expect(calendar).not.toContainText("Завершённый сериал");
    await expect(calendar).not.toContainText("Только трейлер");
    console.log("PASS: The profile week entry shows the seven-day grid and distinguishes undated, ended and trailer-only subscriptions");

    await day(AIR_DATE).click();
    await expect(day(AIR_DATE)).toHaveAttribute("aria-pressed", "true");
    await expect(day(AIR_DATE).locator(".kg-mc-dots i")).toHaveCount(2);
    await expect(cards).toHaveCount(2);
    await expect(cards.filter({hasText: "Полярный журнал"})).toHaveCount(1);
    await expect(cards.filter({hasText: "Полярный журнал"})).toContainText("Новый берег");
    await expect(cards.filter({hasText: "Зимняя премьера"})).toHaveCount(1);
    await expect(calendar).not.toContainText("Старая подпись");
    console.log("PASS: The calendar merges series and specific episode subscriptions and keeps the separate movie premiere");

    await calendar.locator("[data-mc-expand]").press("Enter");
    await expect(calendar.locator("[data-mc-expand]")).toHaveAttribute("aria-expanded", "true");
    await expect(day(AIR_DATE)).toHaveAttribute("aria-pressed", "true");
    await calendar.locator('[data-mc-move="1"]').click();
    await expect(day("2027-02-01")).toHaveAttribute("aria-pressed", "true");
    await expect(cards).toHaveCount(0);
    const previousMonth = calendar.locator('[data-mc-move="-1"]');
    await previousMonth.click();
    await expect(day("2027-01-01")).toHaveAttribute("aria-pressed", "true");
    await previousMonth.click();
    await day(TODAY).click();
    await expect(day(TODAY)).toHaveAttribute("aria-pressed", "true");
    expect(await state()).toEqual(saved);
    console.log("PASS: Week-to-month navigation preserves selection and previous-month navigation recovers from an empty month without editing subscriptions");

    await page.reload({waitUntil: "domcontentloaded"});
    await openFromProfile("[data-profile-calendar]");
    await expect(calendar.locator("[data-mc-expand]")).toHaveAttribute("aria-expanded", "true");
    await expect(day(TODAY)).toHaveAttribute("aria-pressed", "true");
    await calendar.locator("[data-mc-expand]").press("Enter");
    await day(AIR_DATE).click();
    await expect(cards).toHaveCount(2);
    const service = calendar.locator('[data-mc-filter="Netflix"]');
    await service.press("Enter");
    await expect(service).toHaveAttribute("aria-pressed", "true");
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("Новый берег");
    expect(await state()).toEqual(saved);
    expect(errors).toEqual([]);
    console.log("PASS: Reload restores subscription data after metadata failures and the service filter isolates the saved episode");
});
