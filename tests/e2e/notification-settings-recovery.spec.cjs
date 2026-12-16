"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 910001;
const KEY = `movie:${ID}`;
const STORAGE = "kg.releaseFollows.v1";
const DATE = "2026-12-17";
const NOW = new Date("2026-12-07T12:00:00+01:00");

test("FT-07.05 Notification settings preserve saved preferences on validation and storage failures", async ({page, context}) => {
    test.setTimeout(90000);
    const base = createCatalogHttpMock();
    async function dispatch(input) {
        const response = await base.dispatch(input);
        if (response.status !== 200 || new URL(input.url).pathname !== `/3/movie/${ID}`) return response;
        const body = typeof response.body === "string" ? JSON.parse(response.body) : response.body;
        return {...response, body: JSON.stringify({...body, release_date: DATE, release_dates: {results: []}})};
    }
    const response = await dispatch({
        url: `https://api.themoviedb.org/3/movie/${ID}?api_key=moven-test-key&language=ru-RU`, method: "GET", headers: {}
    });
    expect(response.status).toBe(200);
    const film = JSON.parse(response.body);
    const seed = {
        [KEY]: {key: KEY, kind: "movie", id: ID, title: film.title, date: DATE, followedAt: 123,
            settings: {releases: true, trailers: false, includeCalendar: true, lead: 99}},
        "movie:993051": {key: "movie:993051", kind: "movie", id: 993051, title: "Независимая подписка",
            date: "2026-12-18", followedAt: 456, settings: {releases: true, trailers: false, includeCalendar: false, lead: 1440}}
    };
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch}});
    await page.clock.setFixedTime(NOW);
    await page.addInitScript(({origin, storage, seed}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (localStorage.getItem("ft0705Initialized")) return;
        localStorage.setItem(storage, JSON.stringify(seed));
        localStorage.setItem("ft0705Initialized", "1");
    }, {origin: LOCAL_ORIGIN, storage: STORAGE, seed});

    const follow = page.locator(`[data-selected-film="${ID}"]:visible [data-kg-follow="${KEY}"]`);
    const sheet = page.locator("dialog.kg-release-settings[open]");
    const field = name => sheet.locator(`input[name="${name}"]`);
    const submit = sheet.locator('button[type="submit"]');
    const status = sheet.locator(".kg-rs-error");
    const day = sheet.locator('input[name="reminder-option"][value="release-day"]');
    const records = () => page.evaluate(storage => JSON.parse(localStorage.getItem(storage)), STORAGE);
    const calendarKeys = () => page.evaluate(() => window.KGReleaseFollow.calendarItems().map(item => item.key));

    async function openCard() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.evaluate(film => { void window.KGFilmCard.openDialog(film); }, film);
        await expect(follow).toHaveAttribute("aria-pressed", "true");
    }

    async function openSettings() {
        await follow.click();
        await expect(sheet.locator("[data-rs-remove]")).toBeVisible();
        await expect(sheet).toBeVisible();
    }

    async function toggle(name, checked) {
        const control = field(name);
        if ((await control.isChecked()) !== checked) await control.locator("..").click();
        await expect(control).toBeChecked({checked});
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openCard();
    await openSettings();
    await expect(day).not.toBeChecked();
    await expect(sheet.locator("[data-rs-reminders]")).toContainText("Сохранён прежний интервал");
    expect(await page.evaluate(item => window.KGReleaseAlerts.settings(item).lead, seed[KEY])).toBe(0);
    await expect(field("calendar")).toBeChecked();
    await toggle("releases", false);
    await expect(field("calendar")).toBeDisabled();
    await expect(day).toBeDisabled();
    await submit.click();
    await expect(status).toHaveText("Выберите, что отслеживать.");
    const before = await records();
    expect(before[KEY].settings).toEqual(seed[KEY].settings);
    expect(await calendarKeys()).toEqual([KEY]);
    console.log("PASS: Legacy lead falls back to release day and disabling both channels cannot alter the saved settings");

    await toggle("trailers", true);
    await page.evaluate(storage => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
            if (this === localStorage && key === storage) {
                Storage.prototype.setItem = original;
                throw new DOMException("Test settings write failure", "QuotaExceededError");
            }
            return original.call(this, key, value);
        };
    }, STORAGE);
    await submit.click();
    await expect(status).toHaveText("Не удалось сохранить подписку");
    await expect(field("trailers")).toBeChecked();
    await expect(field("releases")).not.toBeChecked();
    await expect(submit).toBeEnabled();
    expect(await records()).toEqual(before);
    await submit.click();
    await expect(sheet).toHaveCount(0);
    expect(await calendarKeys()).toEqual([]);
    const trailersOnly = await records();
    expect(trailersOnly[KEY]).toMatchObject({
        followedAt: 123, settings: {releases: false, trailers: true, includeCalendar: true, lead: 0}
    });
    expect(trailersOnly["movie:993051"].settings).toEqual(seed["movie:993051"].settings);
    console.log("PASS: A failed save keeps the old preferences and retry removes only this subscription from the release calendar");

    await page.reload({waitUntil: "domcontentloaded"});
    await openCard();
    await openSettings();
    await expect(field("trailers")).toBeChecked();
    await expect(field("calendar")).toBeDisabled();
    await toggle("releases", true);
    await expect(field("calendar")).toBeEnabled();
    await expect(field("calendar")).toBeChecked();
    await sheet.locator('input[value="previous-week"]').locator("..").click();
    const clock = field("reminder-clock");
    await clock.fill("09:00");
    await clock.dispatchEvent("change");
    await toggle("trailers", false);
    await submit.click();
    await expect(sheet.locator(".kg-rs-saved-reminder")).toContainText("09:00");
    await sheet.locator("[data-rs-done]").click();
    await expect(sheet).toHaveCount(0);
    expect(await calendarKeys()).toEqual([KEY]);
    expect((await records())[KEY]).toMatchObject({
        followedAt: 123, settings: {releases: true, trailers: false, includeCalendar: true, lead: 10080,
            reminder:{mode:"date-relative",daysBefore:7,time:"09:00"}}
    });
    expect(errors).toEqual([]);
    console.log("PASS: Reload restores trailer-only options and re-enabling releases restores calendar integration with the new lead");
});
