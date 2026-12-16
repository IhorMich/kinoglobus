"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const FILM = {id: 993191, title: "Lighthouse Film", adult: false, release_date: "2026-12-10"};
const TIMED_FILM = {...FILM, releaseMetadata: {
    date: FILM.release_date, precision: "exact", verified: true, source: "fixture",
    at: Date.parse("2026-12-10T12:00:00+01:00")
}};
const SERIES = {id: 1_000_000_993_192, title: "Harbor Series", adult: false};
const EPISODE = {id: 993193, name: "First Light", season_number: 1, episode_number: 2, air_date: "2026-12-11"};
const FILM_KEY = `movie:${FILM.id}`;
const EPISODE_KEY = "episode:993192:1:2";

const copy = {
    ru: {
        title: "Отслеживание релизов", channel: "Новые серии и премьеры", trailers: "Трейлеры и промоматериалы",
        info: "О напоминаниях", lead: "За 2 часа", day: "В день выхода",
        clock: "Время напоминания", set: "Напоминание установлено", done: "Готово", reminder: "Напоминание о выходе",
        help: "Напоминания приходят по известным датам выхода.", validation: "Выберите, что отслеживать.",
        save: "Сохранить настройки", unfollow: "Перестать следить", storageError: "Не удалось сохранить подписку", denied: "Настройки сохранены. Разрешите уведомления в Android.",
        saved: "Настройки отслеживания сохранены", exports: "Экспортировать напоминание",
        exportHelp: "Экспортируйте напоминание в календарь устройства.", premiere: "Премьера фильма",
        episode: "Сезон 1 · Эпизод 2", trailer: "Новый трейлер"
    },
    en: {
        title: "Release tracking", channel: "New episodes and premieres", trailers: "Trailers and promos",
        info: "About reminders", lead: "2 hours before", day: "On release day",
        clock: "Reminder time", set: "Reminder set", done: "Done", reminder: "Release reminder",
        help: "Reminders use announced release dates.", validation: "Choose what to follow.",
        save: "Save settings", unfollow: "Unfollow", storageError: "Could not save subscription", denied: "Settings saved. Enable Android notifications.",
        saved: "Tracking settings saved", exports: "Export reminder",
        exportHelp: "Export reminders to your device calendar.", premiere: "Film premiere",
        episode: "Season 1 · Episode 2", trailer: "New trailer"
    }
};

async function setup({page, context, locale, android}) {
    const errors = [];
    const catalog = createCatalogHttpMock();
    let newTrailer = false;
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const path = new URL(input.url).pathname;
        if (path === `/3/movie/${FILM.id}`) return json(android ? TIMED_FILM : FILM);
        if (path === `/3/movie/${FILM.id}/videos`) {
            return json({results: newTrailer ? [{official: true, type: "Trailer", site: "YouTube",
                key: "fixture123", name: "Official preview", published_at: "2026-12-07T12:00:00Z"}] : []});
        }
        if (path === "/3/tv/993192/season/1/episode/2") return json(EPISODE);
        return catalog.dispatch(input);
    }}});
    await page.clock.setFixedTime(new Date("2026-12-07T12:00:00+01:00"));
    await page.addInitScript(({origin, locale, android}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (!android) return;
        const probe = {allowed: false, alarms: [], trailers: []};
        window.notificationLocalizationProbe = probe;
        window.Capacitor = {
            getPlatform: () => "android",
            isPluginAvailable: name => name === "ReleaseAlerts",
            Plugins: {ReleaseAlerts: {
                enable: async () => ({enabled: probe.allowed}),
                synchronize: async ({events}) => { probe.alarms = events; return {enabled: probe.allowed}; },
                trailer: async message => { probe.trailers.push(message); }
            }}
        };
    }, {origin: LOCAL_ORIGIN, locale, android});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    return {errors, publishTrailer() {newTrailer = true;}};
}

function json(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

async function chooseDay(sheet, text) {
    await sheet.getByRole("radio", {name: text.day, exact: true}).locator("..").click();
    const clock = sheet.getByLabel(text.clock, {exact: true});
    await clock.fill("09:00");
    await clock.dispatchEvent("change");
}

async function confirmReminder(sheet, text) {
    const confirmation = sheet.getByRole("group", {name: text.set, exact: true});
    await expect(confirmation.getByRole("heading")).toHaveText(text.set);
    await confirmation.getByRole("button", {name: text.done, exact: true}).click();
    await expect(sheet).toBeHidden();
}

async function openFilm(page, movie = FILM) {
    await page.evaluate(film => { void window.KGFilmCard.openDialog(film); }, movie);
    const card = page.locator(`[data-selected-film="${FILM.id}"]:visible`);
    await card.locator(`[data-kg-follow="${FILM_KEY}"]`).click();
    return card;
}

async function assertEnglishUI(root) {
    const untranslated = await root.evaluate(element => {
        const attributes = ["aria-label", "title", "placeholder"];
        const visible = [...element.querySelectorAll("[aria-label],[title],[placeholder]")]
            .filter(node => node.getClientRects().length && !node.closest('[aria-hidden="true"]'));
        return [element.innerText, ...visible.flatMap(node => attributes.map(name => node.getAttribute(name)))].filter(
            value => value && /[А-Яа-яЁё]/.test(value)
        );
    });
    expect(untranslated).toEqual([]);
}

for (const [locale, text] of Object.entries(copy)) {
    test(`Notification settings and Android message localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const {errors, publishTrailer} = await setup({page, context, locale, android: true});
        const card = await openFilm(page, TIMED_FILM);
        const sheet = page.getByRole("dialog", {name: text.title, exact: true});
        const follow = card.locator(`[data-kg-follow="${FILM_KEY}"]`);
        const lead = sheet.locator('input[name="reminder-option"][value="before-120"]');
        const toggle = name => sheet.locator(`input[name="${name}"]`).locator("..");
        const save = sheet.getByRole("button", {name: text.save, exact: true});
        const toast = page.locator(".kg-release-toast [role=status]");
        await expect(toggle("releases")).toContainText(text.channel);
        await expect(toggle("trailers")).toContainText(text.trailers);
        await sheet.getByRole("button", {name: text.info, exact: true}).click();
        await expect(sheet.locator("[data-rs-help]")).toContainText(text.help);
        await expect(lead).toBeVisible();
        await expect(lead.locator("..").locator("strong")).toHaveText(text.lead);
        await expect(lead).toHaveAccessibleName(new RegExp("^" + text.lead + ".*10:00"));
        if (locale === "en") await assertEnglishUI(sheet);
        await toggle("releases").click();
        await save.click();
        await expect(sheet.getByRole("status")).toHaveText(text.validation);
        await toggle("releases").click();
        await toggle("trailers").click();
        await lead.locator("..").click();
        await expect(lead).toBeChecked();
        await page.evaluate(() => {
            const setItem = Storage.prototype.setItem;
            Storage.prototype.setItem = function(key, value) {
                if (this === localStorage && key === "kg.releaseFollows.v1") {
                    Storage.prototype.setItem = setItem;
                    throw new DOMException("Test settings write failure", "QuotaExceededError");
                }
                return setItem.call(this, key, value);
            };
        });
        await save.click();
        await expect(sheet.getByRole("status")).toHaveText(text.storageError);
        await expect(lead).toBeChecked();
        await save.click();
        await expect(toast).toHaveText(text.denied);
        await expect(follow).toHaveAttribute("aria-pressed", "true");

        await page.evaluate(() => { window.notificationLocalizationProbe.allowed = true; });
        await follow.click();
        await expect(sheet.getByRole("button", {name: text.unfollow, exact: true})).toBeVisible();
        await expect(lead).toBeChecked();
        await save.click();
        await confirmReminder(sheet, text);
        await page.locator("dialog.kg-film-dialog[open] [data-kg-film-back]").click();
        await page.evaluate(({series, episode}) => window.KGEpisodePage.open(series, episode, episode.season_number),
            {series: SERIES, episode: EPISODE});
        const episode = page.locator("dialog.kg-episode-page[open]");
        await expect(episode.getByRole("heading", {name: "2. First Light", exact: true})).toBeVisible();
        await episode.locator(`[data-kg-follow="${EPISODE_KEY}"]`).click();
        await expect(sheet.getByText(EPISODE.name, {exact: true})).toBeVisible();
        if (locale === "en") await assertEnglishUI(sheet);
        await chooseDay(sheet, text);
        await save.click();
        await confirmReminder(sheet, text);
        await expect(toast).toHaveText(text.saved);

        const probe = () => page.evaluate(() => window.notificationLocalizationProbe);
        await expect.poll(async () => (await probe()).alarms).toMatchObject([
            {id: `${FILM_KEY}:${FILM.release_date}:120:v2:${TIMED_FILM.releaseMetadata.at - 7200000}`,
                at: Date.parse("2026-12-10T10:00:00+01:00"), body: text.premiere, title: FILM.title,
                reminder: {mode: "exact-relative", minutesBefore: 120}},
            {id: `${EPISODE_KEY}:${EPISODE.air_date}:0:v2:${Date.parse("2026-12-11T09:00:00Z")}`,
                at: Date.parse("2026-12-11T09:00:00+01:00"), body: text.episode, title: SERIES.title,
                reminder: {mode: "date-relative", daysBefore: 0, time: "09:00"}}
        ]);
        publishTrailer();
        await page.evaluate(key => window.KGReleaseFollow.checkTrailer(key), FILM_KEY);
        await page.evaluate(key => window.KGReleaseFollow.checkTrailer(key), FILM_KEY);
        expect((await probe()).trailers).toEqual([{id: "YouTube:fixture123", title: FILM.title, body: text.trailer}]);
        expect(errors).toEqual([]);
    });

    test(`Browser fallback reminder localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const {errors} = await setup({page, context, locale, android: false});
        await openFilm(page);
        const sheet = page.getByRole("dialog", {name: text.title, exact: true});
        await sheet.getByRole("button", {name: text.info, exact: true}).click();
        await expect(sheet.locator("[data-rs-help]")).toContainText(text.exportHelp);
        if (locale === "en") await assertEnglishUI(sheet);
        const exportButton = sheet.getByRole("button", {name: text.exports, exact: true});
        await expect(exportButton).toBeDisabled();
        await chooseDay(sheet, text);
        await expect(exportButton).toBeEnabled();
        const pending = page.waitForEvent("download");
        await exportButton.click();
        const download = await pending;
        expect(download.suggestedFilename()).toBe("Moven.ics");
        const chunks = [];
        for await (const chunk of await download.createReadStream()) chunks.push(chunk);
        const content = Buffer.concat(chunks).toString("utf8");
        expect(content).toContain(`UID:${FILM_KEY}@moven\r\n`);
        expect(content).toContain(`SUMMARY:${text.reminder}: ${FILM.title}\r\n`);
        expect(content).toContain("DTSTART:20261210T080000Z\r\n");
        expect(await page.evaluate(() => localStorage.getItem("kg.releaseFollows.v1"))).toBeNull();
        expect(errors).toEqual([]);
    });
}
