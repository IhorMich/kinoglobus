"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const TODAY = "2026-12-07";
const PAST = "2026-12-06";
const TOMORROW = "2026-12-08";
const JANUARY = "2027-01-03";
const SERIES = {id: 993081, name: "Harbor Series", adult: false, first_air_date: "2026-12-01",
    networks: [{name: "Netflix"}]};
const SERIES_ID = 1_000_000_000_000 + SERIES.id;
const EPISODES = [
    {episode_number: 1, air_date: PAST, name: "The Arrival"},
    {episode_number: 2, air_date: TODAY, name: "The Lighthouse"},
    {episode_number: 3, air_date: TOMORROW, name: "The Crossing"},
    {episode_number: 4, air_date: JANUARY, name: "The Return"}
].map(item => ({...item, id: 993100 + item.episode_number, season_number: 1,
    overview: "A story from the harbor.", runtime: 45, credits: {cast: [{id: 993150, name: "Dana Shore"}]}}));

const labels = {
    ru: {
        seriesCalendar: "Календарь сериалов", personal: "Мой календарь", december: "декабрь 2026 г.", january: "январь 2027 г.",
        weekdays: ["пн", "вт", "ср", "чт", "пт", "сб", "вс"], upcoming: "Выйдет", released: "Вышел",
        today: "Сегодня", tomorrow: "Завтра", nextMonth: "Следующий месяц", previousMonth: "Предыдущий месяц",
        nextWeek: "Следующая неделя", showMonth: "Показать месяц", collapse: "Свернуть календарь", expand: "Развернуть календарь",
        tracked: "Отслеживаемые", allServices: "Все сервисы", episode: "Серия", episodeMeta: n => `Сезон 1 · Эпизод ${n}`,
        reminder: "Напомнить", reminderTitle: "Напомнить о релизе", reminderScope: "Только этот эпизод", lead: "За 15 минут",
        close: "Закрыть", waiting: "Ждём дату", empty: "На этот день нет серий в расписании.",
        notWatched: "Ещё не просмотрено", watched: "Просмотрен в дневнике", actor: "Актёр",
        scheduleError: "Не удалось загрузить расписание.", retry: "Повторить"
    },
    en: {
        seriesCalendar: "Series calendar", personal: "My Calendar", december: "December 2026", january: "January 2027",
        weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], upcoming: "Scheduled for", released: "Released",
        today: "Today", tomorrow: "Tomorrow", nextMonth: "Next month", previousMonth: "Previous month",
        nextWeek: "Next week", showMonth: "Show month", collapse: "Collapse calendar", expand: "Expand calendar",
        tracked: "Tracked", allServices: "All services", episode: "Episode", episodeMeta: n => `Season 1 · Episode ${n}`,
        reminder: "Remind me", reminderTitle: "Release reminder", reminderScope: "This episode only", lead: "15 minutes before",
        close: "Close", waiting: "Waiting for a date", empty: "No episodes scheduled for this day.",
        notWatched: "Not watched yet", watched: "Logged as watched", actor: "Actor",
        scheduleError: "Could not load the schedule.", retry: "Try again"
    }
};

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function localDate(value, locale, options) {
    return new Intl.DateTimeFormat(locale, {...options, timeZone: "UTC"}).format(new Date(value + "T12:00:00Z"));
}

async function assertEnglishUI(root) {
    const untranslated = await root.evaluate(element => {
        const attributes = ["aria-label", "alt", "title", "placeholder"];
        const visible = [...element.querySelectorAll(attributes.map(name => "[" + name + "]").join(","))]
            .filter(node => node.getClientRects().length && !node.closest('[aria-hidden="true"]'));
        return [element.innerText, ...visible.flatMap(node => attributes.map(name => node.getAttribute(name)))].filter(
            value => value && /[А-Яа-яЁё]/.test(value)
        );
    });
    expect(untranslated).toEqual([]);
}

async function setup({page, context, locale, failSchedule = false}) {
    const errors = [];
    let blocked = failSchedule;
    const catalog = createCatalogHttpMock();
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const url = new URL(input.url);
        if (url.pathname === "/3/discover/tv" && url.searchParams.has("air_date.gte")) {
            return blocked ? reply({status_message: "Fixture schedule unavailable"}, 503)
                : reply({page: 1, total_pages: 1, results: [SERIES]});
        }
        const root = `/3/tv/${SERIES.id}`;
        if (url.pathname === root) return reply({...SERIES, seasons: [{season_number: 1, air_date: SERIES.first_air_date, episode_count: 4}]});
        if (url.pathname === root + "/season/1") return reply({season_number: 1, episodes: EPISODES});
        const episode = EPISODES.find(item => url.pathname === root + "/season/1/episode/" + item.episode_number);
        if (episode) return reply(episode);
        if (url.pathname === "/3/tv/993082") return reply({status_message: "Fixture metadata unavailable"}, 503);
        return catalog.dispatch(input);
    }}});
    await page.clock.setFixedTime(new Date(TODAY + "T12:00:00+01:00"));
    await page.addInitScript(({origin, locale, series, id, episodes, today}) => {
        if (location.origin !== origin) return;
        const follows = {};
        for (const episode of episodes.slice(0, 3)) {
            const key = `episode:${series.id}:1:${episode.episode_number}`;
            follows[key] = {key, kind: "episode", id: series.id, title: series.name, season: 1,
                number: episode.episode_number, date: episode.air_date, episodeTitle: episode.name, service: "Netflix", followedAt: 1};
        }
        const waitingKey = "series:993082";
        follows[waitingKey] = {key: waitingKey, kind: "series", id: 993082, title: "Waiting Show", dates: [], followedAt: 1};
        const data = {
            tmdbKey: "moven-test-key", kgInterfaceLanguage: locale,
            "kgSeries.bookmarks": {[id]: {...series, id, title: series.name}},
            "kg.releaseFollows.v1": follows,
            [`kgSeries.episodes.v1.${series.id}`]: ["1:1"],
            [`kgSeries.episodeNotes.v1.${series.id}`]: {"1:1": {date: today, diary: true}}
        };
        for (const [key, value] of Object.entries(data)) localStorage.setItem(key, JSON.stringify(value));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, locale, series: SERIES, id: SERIES_ID, episodes: EPISODES, today: TODAY});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    return {errors, recover() {blocked = false;}};
}

for (const [locale, text] of Object.entries(labels)) {
    test(`Series calendar localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const {errors, recover} = await setup({page, context, locale, failSchedule: true});
        await page.locator('[data-media-view="series"]:visible').click();
        await page.locator('[data-view="collections"]:visible').first().click();
        // This screen has a collections route without a visible menu entry.
        await page.locator('nav[data-media="tv"]:has([data-collection-route="series-gold"])').evaluate(nav => {
            const route = document.createElement("button");
            route.dataset.collectionRoute = "series-calendar";
            nav.append(route);
            route.click();
            route.remove();
        });
        const calendar = page.locator(".kg-cal:not(dialog):not([hidden])");
        const day = value => calendar.locator(`[data-cal-date="${value}"]`);
        const rows = calendar.locator(".kg-cal-episode");
        await expect(calendar.getByRole("heading", {name: text.seriesCalendar, exact: true})).toBeVisible();
        await expect(calendar.getByRole("heading", {name: text.december, exact: true})).toBeVisible();
        await expect(calendar.locator(".kg-cal-weekday")).toHaveText(text.weekdays, {ignoreCase: true});
        const formatted = localDate(TODAY, locale, {weekday: "long", day: "numeric", month: "long"});
        await expect(day(TODAY)).toHaveAccessibleName(formatted);
        await expect(day(TODAY)).toHaveAttribute("aria-current", "date");
        await expect(calendar.getByRole("heading", {name: `${text.today}, ${formatted}`, exact: true})).toBeVisible();
        await expect(calendar.getByRole("status")).toHaveText(text.scheduleError);
        recover();
        await calendar.getByRole("button", {name: text.retry, exact: true}).click();
        await expect(rows).toHaveCount(2);
        await expect(rows.first()).toContainText(text.episodeMeta(2));
        await expect(rows.last()).toContainText(text.episodeMeta(3));
        await expect(calendar.getByRole("button", {name: text.allServices, exact: true})).toBeVisible();
        await calendar.getByRole("button", {name: text.tracked, exact: true}).click();
        await expect(rows).toHaveCount(2);
        await day("2026-12-20").click();
        await expect(calendar.getByText(text.empty, {exact: true})).toBeVisible();
        await expect(rows).toHaveCount(0);
        await calendar.getByRole("button", {name: text.nextMonth, exact: true}).click();
        await expect(calendar.getByRole("heading", {name: text.january, exact: true})).toBeVisible();
        await expect(rows).toHaveCount(1);
        await expect(rows.first()).toContainText(EPISODES[3].name);
        await calendar.getByRole("button", {name: text.collapse, exact: true}).click();
        await expect(calendar.locator("#kg-cal-grid")).toBeHidden();
        await calendar.getByRole("button", {name: text.expand, exact: true}).click();
        await expect(calendar.locator("#kg-cal-grid")).toBeVisible();
        await expect(calendar.getByRole("button", {name: text.previousMonth, exact: true})).toBeVisible();
        if (locale === "en") await assertEnglishUI(calendar);
        expect(errors).toEqual([]);
    });

    test(`Personal calendar and episode status localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const {errors} = await setup({page, context, locale});
        await page.evaluate(() => window.KGStartDemoSession("", "MOVEN Localization"));
        await page.locator('#kg-profile[open] [data-profile-action="week"]').click();
        const calendar = page.getByRole("dialog", {name: text.personal, exact: true});
        const day = value => calendar.locator(`[data-mc-date="${value}"]`);
        const details = page.getByRole("dialog", {name: text.episode, exact: true});
        const card = name => calendar.locator("[data-mc-release]").filter({hasText: name});
        const readable = value => localDate(value, locale, {day: "numeric", month: "long"});
        const fullDate = value => localDate(value, locale, {day: "numeric", month: "long", year: "numeric"});
        await expect(calendar.locator(".kg-mc-weekday")).toHaveText(text.weekdays, {ignoreCase: true});
        await expect(calendar.getByRole("heading", {name: text.december, exact: true})).toBeVisible();
        await expect(calendar.getByRole("button", {name: text.nextWeek, exact: true})).toBeVisible();
        await expect(day(TODAY)).toHaveAccessibleName(localDate(TODAY, locale, {dateStyle: "full"}));
        await expect(calendar.getByRole("heading", {name: `${text.today}, ${readable(TODAY)}`, exact: true})).toBeVisible();
        await expect(calendar.getByRole("heading", {name: `${text.tomorrow}, ${readable(TOMORROW)}`, exact: true})).toBeVisible();
        await expect(calendar.getByRole("heading", {name: text.waiting, exact: true})).toBeVisible();
        await expect(calendar.locator(".kg-mc-wait")).toContainText("Waiting Show");
        await expect(card(EPISODES[2].name)).toContainText(text.episodeMeta(3));
        if (locale === "en") await assertEnglishUI(calendar);

        const opener = calendar.getByRole("button", {name: text.reminder, exact: true});
        await opener.click();
        const reminder = page.getByRole("dialog", {name: text.reminderTitle, exact: true});
        await expect(reminder.getByRole("radio", {name: text.reminderScope, exact: true})).toBeChecked();
        await expect(reminder.getByRole("radio", {name: text.lead, exact: true})).toBeChecked();
        if (locale === "en") await assertEnglishUI(reminder);
        await reminder.getByRole("button", {name: text.close, exact: true}).click();
        await expect(reminder).toHaveCount(0);

        await card(EPISODES[1].name).click();
        await expect(details.getByRole("heading", {name: "2. The Lighthouse", exact: true})).toBeVisible();
        await expect(details.locator(".kg-ep-title > p")).toHaveText(`${text.released} ${fullDate(TODAY)}`);
        await details.locator("[data-ep-back]").click();
        await expect(details).toHaveCount(0);

        await card(EPISODES[2].name).click();
        await expect(details.getByRole("heading", {name: "3. The Crossing", exact: true})).toBeVisible();
        await expect(details.locator(".kg-ep-frame-foot")).toContainText(text.notWatched);
        await expect.soft(details.locator(".kg-ep-title > p")).toHaveText(`${text.upcoming} ${fullDate(TOMORROW)}`);
        await expect.soft(details.getByRole("button", {name: `Dana Shore ${text.actor}`, exact: true})).toBeVisible();
        if (locale === "en") await assertEnglishUI(details);
        await details.locator("[data-ep-back]").click();
        await expect(details).toHaveCount(0);
        await expect(day(TODAY)).toHaveAttribute("aria-pressed", "true");
        await calendar.getByRole("button", {name: text.showMonth, exact: true}).click();
        await expect(calendar.getByRole("button", {name: text.nextMonth, exact: true})).toBeVisible();
        await day(PAST).click();
        await card(EPISODES[0].name).click();
        await expect(details.getByRole("heading", {name: "1. The Arrival", exact: true})).toBeVisible();
        await expect(details.locator(".kg-ep-title > p")).toHaveText(`${text.released} ${fullDate(PAST)}`);
        await expect(details.locator(".kg-ep-frame-foot")).toContainText(text.watched);
        if (locale === "en") await assertEnglishUI(details);
        expect(errors).toEqual([]);
    });
}
