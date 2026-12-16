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
const OUTSIDE = 993026;

function record(kind, id, title, data = {}) {
    return {kind, id, key: `${kind}:${id}`, title, followedAt: 1, ...data};
}

test("FT-07.02 Personal calendar merges tracked episodes and keeps undated releases separate", async ({page, context}) => {
    test.setTimeout(90000);
    const seasonRow = {season: 1, number: 2, date: AIR_DATE, title: "Старая подпись"};
    const items = [
        record("series", SERIES, "Полярный журнал", {dates: [seasonRow], service: "Netflix", poster: "/subscriptions.jpg"}),
        record("episode", SERIES, "Полярный журнал", {
            key: `episode:${SERIES}:1:2`, date: AIR_DATE, season: 1, number: 2,
            episodeTitle: "Новый берег", service: "Netflix"
        }),
        record("series", OTHER, "Ожидает дату", {dates: []}),
        record("series", ENDED, "Завершённый сериал", {dates: [], ended: true}),
        record("movie", TRAILER, "Только трейлер", {date: TODAY, settings: {releases: false, trailers: true, includeCalendar: true}}),
        record("movie", MOVIE, "Зимняя премьера", {date: AIR_DATE}),
        record("movie", OUTSIDE, "Премьера вне календаря", {
            date: AIR_DATE, settings: {releases: true, trailers: false, includeCalendar: false}
        }),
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
    const toggle = calendar.locator("[data-mc-subscriptions]");
    const screen = page.locator("#kg-subscriptions[open]");
    const list = screen.locator("#kg-mc-subscription-list");
    const settings = page.locator("dialog.kg-release-settings[open]");
    await expect(toggle).toHaveText("Все подписки");
    await expect(list).toBeHidden();
    expect(await toggle.evaluate(button => ({
        height: button.getBoundingClientRect().height,
        icon: button.querySelector("svg").getBoundingClientRect().height
    }))).toEqual({height: 36, icon: 16});
    const previousTheme = await page.locator("html").getAttribute("data-kg-theme");
    for (const theme of ["midnight", "steel", "cinematic", "oled", "golden-age", "cinema-amber"]) {
        await page.locator("html").evaluate((root, value) => root.dataset.kgTheme = value, theme);
        const styles = await calendar.evaluate(dialog => {
            const read = selector => {
                const node = dialog.querySelector(selector);
                const css = getComputedStyle(node);
                return [css.fontFamily, css.fontSize, css.fontWeight, css.lineHeight,
                    css.color, css.backgroundColor, node.getBoundingClientRect().height];
            };
            return [read("[data-mc-subscriptions]"), read("[data-mc-expand]")];
        });
        expect(styles[0], theme).toEqual(styles[1]);
    }
    await page.locator("html").evaluate((root, theme) => root.dataset.kgTheme = theme, previousTheme);
    await toggle.click();
    await expect(list).toBeVisible();
    await expect(screen.getByRole("heading",{name:"Все подписки",exact:true})).toBeVisible();
    const header = await screen.locator("header").evaluate(node => {
        const button = node.querySelector("button");
        const back = button.getBoundingClientRect();
        const title = node.querySelector("h1").getBoundingClientRect();
        const svg = button.querySelector("svg").getBoundingClientRect();
        const style = getComputedStyle(button);
        return {height: back.height, width: back.width, leftOfTitle: back.right <= title.left,
            aligned: Math.abs(back.top + back.bottom - title.top - title.bottom) < 2,
            icon: svg.width, glyph: button.querySelector("path").getAttribute("d"),
            background: style.backgroundColor, border: style.borderTopWidth,
            color: style.color, expectedColor: getComputedStyle(node.closest("dialog")).color};
    });
    expect(header).toMatchObject({height: 44, width: 44, leftOfTitle: true, aligned: true,
        icon: 20, glyph: "M20 12H4m7-7-7 7 7 7", background: "rgba(0, 0, 0, 0)", border: "0px",
        color: header.expectedColor});
    const series = screen.getByRole("button",{name:"Сериалы",exact:true});
    const movies = screen.getByRole("button",{name:"Фильмы",exact:true});
    await expect(series).toHaveAttribute("aria-pressed","true");
    await expect(movies).toHaveAttribute("aria-pressed","false");
    await expect(list.locator("article")).toHaveCount(3);
    await expect(list.locator('[data-mc-subscription^="movie:"]')).toHaveCount(0);
    await expect(list).not.toContainText("Зимняя премьера");
    await expect(cards).toHaveCount(1);
    const group = list.locator('[data-mc-subscription-group="tv:' + SERIES + '"]');
    const card = group.locator("xpath=ancestor::article");
    await expect(card.locator("img")).toHaveAttribute("src",/\/subscriptions\.jpg$/);
    await expect(card).toContainText("Эпизод 2");
    const themeColors = new Set();
    for (const theme of ["midnight", "steel", "cinematic", "oled", "golden-age", "cinema-amber"]) {
        await page.locator("html").evaluate((root, value) => root.dataset.kgTheme = value, theme);
        const metrics = await group.evaluate(button => {
            const theme = getComputedStyle(document.documentElement);
            const rgb = name => "rgb(" + theme.getPropertyValue(name).trim().split(/\s+/).join(", ") + ")";
            const css = getComputedStyle(button);
            const list = button.closest("#kg-mc-subscription-list");
            return {
                color: css.color, expected: rgb("--kg-primary"),
                surface: getComputedStyle(button.closest("article")).backgroundColor,
                expectedSurface: rgb("--kg-surface-panel"),
                buttonHeight: button.getBoundingClientRect().height,
                overflow: list.scrollWidth - list.clientWidth
            };
        });
        expect(metrics.color, theme).toBe(metrics.expected);
        expect(metrics.surface, theme).toBe(metrics.expectedSurface);
        expect(metrics.buttonHeight, theme).toBe(44);
        expect(metrics.overflow, theme).toBeLessThanOrEqual(1);
        themeColors.add(metrics.color);
    }
    expect(themeColors.size).toBe(6);
    await page.locator("html").evaluate((root, theme) => root.dataset.kgTheme = theme, previousTheme);
    await group.click();
    await expect(group).toHaveAttribute("aria-expanded","true");
    const individual = card.locator('[data-mc-subscription="episode:' + SERIES + ':1:2"]');
    await individual.click();
    await expect(settings).toBeVisible();
    await settings.locator("[data-rs-close]").click();
    await expect(individual).toBeFocused();
    expect(await state()).toEqual(saved);

    const finished = list.locator('[data-mc-subscription="series:' + ENDED + '"]');
    await expect(finished.locator("xpath=ancestor::article")).toContainText("Завершён");
    await finished.click();
    await expect(settings).toBeVisible();
    await settings.locator("[data-rs-remove]").click();
    await expect(finished).toHaveCount(0);
    await expect.poll(async () => (await state())["series:" + ENDED]).toBeUndefined();

    await movies.click();
    await expect(movies).toHaveAttribute("aria-pressed","true");
    await expect(series).toHaveAttribute("aria-pressed","false");
    await expect(list.locator("article")).toHaveCount(3);
    await expect(list.locator('[data-mc-subscription^="movie:"]')).toHaveCount(3);
    await expect(group).toHaveCount(0);
    await expect(list).not.toContainText("Полярный журнал");
    const hidden = list.locator('[data-mc-subscription="movie:' + OUTSIDE + '"]');
    await expect(hidden.locator("xpath=ancestor::article")).toContainText("Вне календаря");
    await hidden.click();
    await expect(settings).toBeVisible();
    const calendarChoice = settings.locator('input[name="calendar"]');
    await expect(calendarChoice).not.toBeChecked();
    await calendarChoice.locator("..").click();
    await expect(calendarChoice).toBeChecked();
    await settings.locator('button[type="submit"]').click();
    await expect(settings).toHaveCount(0);
    await expect(hidden.locator("xpath=ancestor::article")).not.toContainText("Вне календаря");
    const updated = await state();
    expect(updated["movie:" + OUTSIDE].settings.includeCalendar).toBe(true);
    for (const [key, item] of Object.entries(saved)) {
        if (key !== "movie:" + OUTSIDE && key !== "series:" + ENDED) expect(updated[key]).toEqual(item);
    }
    await expect(screen).toBeVisible();
    await expect(movies).toHaveAttribute("aria-pressed","true");
    await series.click();
    await expect(group).toHaveAttribute("aria-expanded","false");
    await expect(list.locator('[data-mc-subscription^="movie:"]')).toHaveCount(0);
    await screen.getByRole("button",{name:"Назад",exact:true}).click();
    await expect(screen).toHaveCount(0);
    await expect(toggle).toBeFocused();
    await expect(service).toHaveAttribute("aria-pressed","true");
    console.log("PASS: Finished and hidden follows remain manageable, and the control matches all six themes");
    await toggle.click();
    await expect(screen).toBeVisible();
    expect(await page.evaluate(() => window.KGHandleBack())).toBe(true);
    await expect(screen).toHaveCount(0);
    await expect(toggle).toBeFocused();
    await expect(service).toHaveAttribute("aria-pressed","true");
    expect(errors).toEqual([]);
    console.log("PASS: Reload restores subscription data after metadata failures and the service filter isolates the saved episode");
});
