"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 993201;
const API = `/3/tv/${ID}`;
const SHOW = {id: ID, name: "Harbor Series", adult: false, first_air_date: "2024-01-01", number_of_seasons: 2,
    number_of_episodes: 3, seasons: [{season_number: 1, episode_count: 2}, {season_number: 2, episode_count: 1}]};
const MARKS = `kgSeries.episodes.v1.${ID}`;
const names = {ru: ["Первый свет", "Прилив"], en: ["First Light", "The Tide"]};
const overview = {ru: "Маяк снова зажёгся.", en: "The lighthouse shines again."};
const text = {
    ru: {
        seasons: "Сезоны", episode: "Серия", season1: "Сезон 1 (2)", season2: "Сезон 2 (1)",
        count: "3 серии", progress: "Прогресс просмотра", zero: "0 из 2 серий · 0%", half: "1 из 2 серий · 50%",
        spoiler: "Возможны спойлеры", hidden: "Описание скрыто — возможны спойлеры",
        mark: "Отметить серию просмотренной", unknown: "Не помню дату", confirm: "Подтвердить без даты",
        watched: "Просмотрен в дневнике", unwatched: "Ещё не просмотрено", next: "Следующий эпизод",
        nextSeason: "Следующий сезон", error: "Не удалось загрузить следующий эпизод.",
        unnamed: "1. Эпизод 1", emptySynopsis: "Описание серии пока недоступно.", unknownRelease: "Дата пока неизвестна",
        date: "29 февраля 2024 г.", runtime: "42 мин", back: "Назад"
    },
    en: {
        seasons: "Seasons", episode: "Episode", season1: "Season 1 (2)", season2: "Season 2 (1)",
        count: "3 episodes", progress: "Watch progress", zero: "0 of 2 episodes · 0%", half: "1 of 2 episodes · 50%",
        spoiler: "Spoilers ahead", hidden: "Description hidden — spoilers ahead",
        mark: "Mark episode as watched", unknown: "I don't remember the date", confirm: "Confirm without date",
        watched: "Logged as watched", unwatched: "Not watched yet", next: "Next episode",
        nextSeason: "Next season", error: "Could not load the next episode.",
        unnamed: "1. Episode 1", emptySynopsis: "An episode synopsis is currently unavailable.", unknownRelease: "Date to be announced",
        date: "February 29, 2024", runtime: "42 min", back: "Back"
    }
};

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function episode(language, season, number) {
    return {id: ID + season * 10 + number, season_number: season, episode_number: number,
        name: season === 1 ? names[language][number - 1] : "",
        overview: season === 1 ? overview[language] : "",
        air_date: season === 1 ? "2024-02-29" : "", runtime: season === 1 ? 42 : 0};
}

async function setup({page, context, locale}) {
    const base = createCatalogHttpMock();
    const errors = [];
    const detailLanguages = [];
    const seasonLanguages = [];
    let blocked = true;
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const url = new URL(input.url);
        if (url.pathname === API) return reply(SHOW);
        if (url.pathname === API + "/videos") return reply({results: []});
        const match = /\/season\/(\d+)(?:\/episode\/(\d+))?$/.exec(url.pathname);
        if (!match || !url.pathname.startsWith(API + "/")) return base.dispatch(input);
        const language = url.searchParams.get("language");
        const responseLocale = language === "en-US" ? "en" : "ru";
        const season = Number(match[1]);
        if (match[2]) {
            detailLanguages.push({season, number: Number(match[2]), language});
            return reply(episode(responseLocale, season, Number(match[2])));
        }
        seasonLanguages.push({season, language});
        if (season === 2 && blocked) return reply({status_message: "Fixture season unavailable"}, 503);
        return reply({season_number: season, episodes: (season === 1 ? [1, 2] : [1]).map(number =>
            episode(responseLocale, season, number))});
    }}});
    await page.addInitScript(({origin, locale}) => {
        if (location.origin !== origin) return;
        const values = {tmdbKey: "moven-test-key", kgInterfaceLanguage: locale, kgCinemaDiaryHideSpoilers: true};
        for (const [key, value] of Object.entries(values)) localStorage.setItem(key, JSON.stringify(value));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, locale});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await page.evaluate(show => { void window.KGFilmCard.openDialog(window.KGSeries.normalize(show)); }, SHOW);
    return {errors, seasonLanguages, detailLanguages, recover() {blocked = false;}};
}

async function assertEnglishUI(root) {
    const untranslated = await root.evaluate(element => {
        const attributes = ["aria-label", "alt", "title", "placeholder"];
        const visible = [...element.querySelectorAll("[aria-label],[alt],[title],[placeholder]")]
            .filter(node => node.getClientRects().length && !node.closest('[aria-hidden="true"]'));
        return [element.innerText, ...visible.flatMap(node => attributes.map(name => node.getAttribute(name)))].filter(
            value => value && /[А-Яа-яЁё]/.test(value)
        );
    });
    expect(untranslated).toEqual([]);
}

for (const [locale, copy] of Object.entries(text)) {
    test(`Series episode list, details and next episode localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const ui = await setup({page, context, locale});
        const list = page.locator("dialog.kg-film-dialog[open] .kg-sd-episodes");
        const details = page.getByRole("dialog", {name: copy.episode, exact: true});
        const next = details.locator("[data-ep-next]");
        const status = details.locator("[role=status]");
        const row = list.locator('[data-series-episode="1:1"]');
        const tabs = list.getByRole("tablist", {name: copy.seasons});
        const progress = list.getByRole("progressbar", {name: copy.progress});
        const expectedLanguage = locale === "en" ? "en-US" : "ru-RU";
        await expect(tabs.getByRole("tab", {name: copy.season1, exact: true})).toHaveAttribute("aria-selected", "true");
        await expect(tabs.getByRole("tab", {name: copy.season2, exact: true})).toBeVisible();
        await expect(list.locator(".kg-sd-section-heading")).toContainText(copy.count);
        await expect(list.locator(".kg-sd-progress b")).toHaveText(copy.zero);
        await expect(progress).toHaveAttribute("value", "0");
        await expect(row).toContainText(names[locale][0]);
        await expect(row).toContainText(copy.hidden);
        await expect(row.locator("time")).toHaveText(copy.date);
        if (locale === "en") await assertEnglishUI(list);

        await row.click();
        await expect(details.getByRole("heading", {name: `1. ${names[locale][0]}`, exact: true})).toBeVisible();
        await expect(details.locator(".kg-ep-frame-foot")).toContainText(copy.unwatched);
        await expect(details.locator(".kg-ep-badges")).toContainText(copy.runtime);
        const reveal = details.getByRole("button", {name: new RegExp(copy.spoiler)});
        await expect(details.locator("[data-ep-synopsis]")).toHaveCount(0);
        await reveal.click();
        await expect(details.locator("[data-ep-synopsis]")).toHaveText(overview[locale]);
        if (locale === "en") await assertEnglishUI(details);
        await details.getByRole("button", {name: copy.back, exact: true}).click();
        await expect(row).toBeFocused();

        await list.getByRole("button", {name: copy.mark, exact: true}).first().click();
        const note = page.locator("#kg-viewing-note[open]");
        await note.getByRole("checkbox", {name: copy.unknown, exact: true}).check();
        await note.getByRole("button", {name: copy.confirm, exact: true}).click();
        await expect(note).toHaveCount(0);
        await expect(progress).toHaveAttribute("value", "1");
        await expect(list.locator(".kg-sd-progress b")).toHaveText(copy.half);

        await row.click();
        await expect(details.locator(".kg-ep-frame-foot")).toContainText(copy.watched);
        await expect(details.getByRole("heading", {name: copy.next, exact: true})).toBeVisible();
        await expect(next).toContainText(names[locale][1]);
        await next.press("Enter");
        await expect(details.getByRole("heading", {name: `2. ${names[locale][1]}`, exact: true})).toBeVisible();
        await expect(next).toContainText(copy.nextSeason);
        await next.press("Enter");
        await expect(status).toHaveText(copy.error);
        await expect(next).toBeFocused();
        await expect(details.locator(".kg-ep-title h2")).toHaveText(`2. ${names[locale][1]}`);

        ui.recover();
        await next.press("Enter");
        await expect(details.getByRole("heading", {name: copy.unnamed, exact: true})).toBeVisible();
        await expect(details.locator(".kg-ep-frame-foot")).toContainText(copy.unwatched);
        await expect(details.locator("[data-ep-synopsis]")).toHaveText(copy.emptySynopsis);
        await expect(status).toBeEmpty();
        await expect(next).toHaveCount(0);
        if (locale === "en") await assertEnglishUI(details);
        await details.getByRole("button", {name: copy.back, exact: true}).click();
        await expect(row).toBeFocused();

        await tabs.getByRole("tab", {name: copy.season2, exact: true}).click();
        await expect(list.locator('[data-series-episode="2:1"] time')).toHaveText(copy.unknownRelease);
        expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), MARKS)).toEqual(["1:1"]);
        expect(ui.seasonLanguages).toEqual([
            {season: 1, language: expectedLanguage}, {season: 2, language: expectedLanguage},
            {season: 2, language: expectedLanguage}, {season: 2, language: expectedLanguage}
        ]);
        for (const [season, number] of [[1, 1], [1, 2], [2, 1]]) {
            const languages = ui.detailLanguages.filter(item => item.season === season && item.number === number)
                .map(item => item.language).sort();
            expect(languages).toEqual(locale === "en" ? ["en-US"] : ["en-US", "ru-RU"]);
        }
        expect(ui.errors).toEqual([]);
    });
}
