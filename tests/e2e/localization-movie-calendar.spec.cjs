"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const TODAY = "2026-12-07";
const TOMORROW = "2026-12-08";
const JANUARY = "2027-01-03";
function movie(id, title, release_date) {
    return {id, title, original_title: title, original_language: "en", release_date, adult: false,
        runtime: 92, vote_average: 7.5, vote_count: 21, overview: "A film from the harbor."};
}
const DIGITAL = movie(993181, "Digital Harbor", "2026-12-04");
const CURRENT = movie(993182, "Lighthouse Film", TODAY);
const UPCOMING = movie(993183, "The Crossing", TOMORROW);
const JANUARY_MOVIE = movie(993184, "The Return", JANUARY);
const MALFORMED = movie(993185, "Timestamp Fixture", TODAY + "T00:00:00Z");
const IMPOSSIBLE = movie(993186, "Impossible Day Fixture", "2026-11-31");
const WAITING = movie(993187, "Waiting Film", "");
const TV = {id: 993188, name: "Harbor Series", adult: false, first_air_date: TODAY};
const EPISODE = {id: 993189, episode_number: 1, season_number: 1, name: "The Arrival", air_date: TODAY};

const labels = {
    ru: {
        digital: "Новинки в качестве", digitalBadge: "Цифровой релиз", cinema: "Сейчас в кинотеатрах",
        upcoming: "Скоро в кинотеатрах", region: "Польша", calendarButton: "Открыть календарь", rating: "★ 7,5",
        calendar: "Мой календарь", all: "Все премьеры", today: "Сегодня", tomorrow: "Завтра", films: "Фильмы",
        series: "Сериалы", premiere: "Премьера фильма", waiting: "Ждём дату", empty: "Релизов на эту дату нет.",
        error: "Не удалось загрузить часть премьер.", retry: "Повторить", next: "Следующий месяц",
        december: "декабрь 2026 г.", january: "январь 2027 г."
    },
    en: {
        digital: "New digital releases", digitalBadge: "Digital release", cinema: "In cinemas now",
        upcoming: "Coming to cinemas", region: "Poland", calendarButton: "Open calendar", rating: "★ 7.5",
        calendar: "My Calendar", all: "All premieres", today: "Today", tomorrow: "Tomorrow", films: "Films",
        series: "TV series", premiere: "Film premiere", waiting: "Waiting for a date", empty: "No releases on this date.",
        error: "Some premieres could not be loaded.", retry: "Try again", next: "Next month",
        december: "December 2026", january: "January 2027"
    }
};

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}
function listing(results) {
    return reply({page: 1, total_pages: 1, total_results: results.length, results});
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

async function setup({page, context, locale, failCalendar = false}) {
    const errors = [];
    let blocked = failCalendar;
    const base = createCatalogHttpMock();
    const movies = [DIGITAL, CURRENT, UPCOMING, JANUARY_MOVIE, MALFORMED, IMPOSSIBLE, WAITING];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const url = new URL(input.url);
        const query = url.searchParams;
        if (url.pathname === "/3/discover/movie") {
            if (query.has("primary_release_date.gte")) {
                if (blocked) return reply({status_message: "Fixture movie schedule unavailable"}, 503);
                return listing(query.get("primary_release_date.gte") === "2027-01-01"
                    ? [JANUARY_MOVIE] : [CURRENT, UPCOMING, MALFORMED]);
            }
            if (query.get("with_release_type") === "4") return listing([DIGITAL, IMPOSSIBLE]);
            if (query.get("with_release_type") === "3|2") {
                return listing(query.get("release_date.gte") === TOMORROW ? [UPCOMING] : [CURRENT]);
            }
        }
        if (url.pathname === "/3/discover/tv" && query.has("air_date.gte")) {
            return listing(query.get("air_date.gte") === "2026-12-01" ? [TV] : []);
        }
        if (url.pathname === `/3/tv/${TV.id}`) return reply({...TV, next_episode_to_air: EPISODE, seasons: []});
        const film = movies.find(item => url.pathname === `/3/movie/${item.id}`);
        if (film) return reply(film);
        return base.dispatch(input);
    }}});
    await page.clock.setFixedTime(new Date(TODAY + "T12:00:00+01:00"));
    await page.addInitScript(({origin, locale, films}) => {
        if (location.origin !== origin) return;
        const follows = Object.fromEntries(films.map(film => {
            const key = `movie:${film.id}`;
            return [key, {id: film.id, kind: "movie", key, title: film.title, date: film.release_date, followedAt: 1}];
        }));
        const data = {tmdbKey: "moven-test-key", kgInterfaceLanguage: locale, kgWatchRegion: "PL", "kg.releaseFollows.v1": follows};
        for (const [key, value] of Object.entries(data)) localStorage.setItem(key, JSON.stringify(value));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, locale, films: [UPCOMING, WAITING]});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    return {errors, recover() {blocked = false;}};
}

for (const [locale, text] of Object.entries(labels)) {
    test(`Movie release rails localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const {errors} = await setup({page, context, locale});
        for (const [id, title, film] of [
            ["digital", text.digital, DIGITAL], ["cinema", text.cinema, CURRENT], ["upcoming", text.upcoming, UPCOMING]
        ]) {
            const region = page.getByRole("region", {name: title, exact: true});
            await expect(region.locator("[data-release-subtitle]")).toContainText(text.region);
            const card = region.locator(`[data-release-action="film"][data-id="${film.id}"]`);
            await expect(card).toContainText(film.title);
            await expect(card.getByText(localDate(film.release_date, locale, {day: "numeric", month: "short"}),
                {exact: true})).toBeVisible();
            await expect(card.locator(".whitespace-nowrap")).toHaveText(text.rating);
            await expect(region.getByRole("button", {name: text.calendarButton, exact: true})).toBeVisible();
            if (locale === "en") await assertEnglishUI(region);
        }
        const digital = page.getByRole("region", {name: text.digital, exact: true});
        await expect(digital.locator(".kg-digital-release-badge").first()).toHaveText(text.digitalBadge);
        const impossible = digital.locator(`[data-release-action="film"][data-id="${IMPOSSIBLE.id}"]`);
        await expect(impossible.locator(".font-micro-caption")).toBeEmpty();
        expect(errors).toEqual([]);
    });

    test(`Movie premiere calendar localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const {errors, recover} = await setup({page, context, locale, failCalendar: true});
        await page.getByRole("region", {name: text.cinema, exact: true})
            .getByRole("button", {name: text.calendarButton, exact: true}).click();
        const calendar = page.getByRole("dialog", {name: text.calendar, exact: true});
        const cards = calendar.locator("article.kg-mc-release");
        const selected = date => calendar.locator(`[data-mc-date="${date}"]`);
        const dayTitle = (prefix, date) => `${prefix}, ${localDate(date, locale, {day: "numeric", month: "long"})}`;
        await expect(calendar.getByRole("heading", {name: text.december, exact: true})).toBeVisible();
        await expect(selected(TODAY)).toHaveAccessibleName(localDate(TODAY, locale, {dateStyle: "full"}));
        await expect(selected(TODAY)).toHaveAttribute("aria-current", "date");
        await expect(calendar.getByRole("heading", {name: dayTitle(text.today, TODAY), exact: true})).toBeVisible();
        await expect(calendar.getByRole("heading", {name: dayTitle(text.tomorrow, TOMORROW), exact: true})).toBeVisible();
        await expect(calendar.getByRole("heading", {name: text.waiting, exact: true})).toBeVisible();
        await expect(calendar.locator(".kg-mc-wait")).toContainText(WAITING.title);
        await expect(cards.filter({hasText: UPCOMING.title})).toContainText(text.premiere);
        if (locale === "en") await assertEnglishUI(calendar);

        await calendar.getByRole("button", {name: text.all, exact: true}).click();
        await expect(calendar.getByRole("status")).toContainText(text.error);
        await expect(cards.filter({hasText: TV.name})).toHaveCount(1);
        recover();
        await calendar.getByRole("button", {name: text.retry, exact: true}).click();
        await expect(cards.filter({hasText: CURRENT.title})).toHaveCount(1);
        await expect(calendar.getByRole("status")).toHaveCount(0);
        await expect(calendar.getByRole("heading", {name: dayTitle(text.tomorrow, TOMORROW), exact: true})).toBeVisible();
        await expect(cards.filter({hasText: MALFORMED.title})).toHaveCount(0);
        await expect(calendar.getByText("Invalid Date", {exact: true})).toHaveCount(0);
        await expect(selected(TODAY).locator(".kg-mc-dots i")).toHaveCount(2);

        await calendar.getByRole("button", {name: text.series, exact: true}).click();
        await expect(cards).toHaveCount(1);
        await expect(cards.first()).toContainText(TV.name);
        await calendar.getByRole("button", {name: text.films, exact: true}).click();
        await expect(cards).toHaveCount(2);
        await expect(cards.filter({hasText: CURRENT.title})).toContainText(text.premiere);
        await selected(TOMORROW).click();
        await expect(cards).toHaveCount(1);
        await cards.first().locator("[data-mc-release]").click();
        const details = page.locator(`dialog.kg-film-dialog[open]:has([data-selected-film="${UPCOMING.id}"])`);
        await expect(details.locator("[data-kg-film-title]")).toHaveText(UPCOMING.title);
        await details.locator("[data-kg-film-back]").click();
        await expect(calendar).toBeVisible();
        await expect(selected(TOMORROW)).toHaveAttribute("aria-pressed", "true");
        await calendar.getByRole("button", {name: text.next, exact: true}).click();
        await expect(calendar.getByRole("heading", {name: text.january, exact: true})).toBeVisible();
        await expect(calendar.getByText(text.empty, {exact: true})).toBeVisible();
        await selected(JANUARY).click();
        await expect(cards).toHaveCount(1);
        await expect(cards.first()).toContainText(JANUARY_MOVIE.title);
        if (locale === "en") await assertEnglishUI(calendar);
        expect(errors).toEqual([]);
    });
}
