"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 910001;
const KEY = `movie:${ID}`;
const DATE = "2026-12-10";
const MOVED = "2026-12-12";
const NOW = new Date("2026-12-07T12:00:00+01:00");

async function setup(page, context, withAndroidBridge) {
    const base = createCatalogHttpMock();
    let date = DATE;
    async function dispatch(input) {
        const response = await base.dispatch(input);
        if (response.status !== 200 || new URL(input.url).pathname !== `/3/movie/${ID}`) return response;
        const body = typeof response.body === "string" ? JSON.parse(response.body) : response.body;
        return {...response, body: JSON.stringify({...body, release_date: date, release_dates: {results: []}})};
    }
    const response = await dispatch({
        url: `https://api.themoviedb.org/3/movie/${ID}?api_key=moven-test-key&language=ru-RU`, method: "GET", headers: {}
    });
    expect(response.status).toBe(200);
    const film = JSON.parse(response.body);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch}});
    await page.clock.setFixedTime(NOW);
    await page.addInitScript(({origin, withAndroidBridge}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (!withAndroidBridge) return;
        const probe = {allowed: false, requests: 0, calls: []};
        window.releaseNotificationProbe = probe;
        window.Capacitor = {
            getPlatform: () => "android",
            isPluginAvailable: name => name === "ReleaseAlerts",
            Plugins: {ReleaseAlerts: {
                enable: async () => {
                    probe.requests++;
                    return {enabled: probe.allowed};
                },
                synchronize: async ({events}) => {
                    probe.calls.push(events);
                    return {enabled: probe.allowed};
                }
            }}
        };
    }, {origin: LOCAL_ORIGIN, withAndroidBridge});

    const follow = page.locator(`[data-selected-film="${ID}"]:visible [data-kg-follow="${KEY}"]`);
    const sheet = page.locator("dialog.kg-release-settings[open]");
    const confirm = page.locator("dialog.kg-confirm-dialog[open]");
    const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("kg.releaseFollows.v1")) ?? {});
    const probe = () => page.evaluate(() => window.releaseNotificationProbe);
    async function openSettings() {
        await expect(follow).toBeVisible();
        await follow.click();
        if (await follow.getAttribute("aria-pressed") === "true") {
            await confirm.locator("[data-removal-settings]").click();
        }
        await expect(sheet).toBeVisible();
    }
    async function lead(value) {
        const input = sheet.locator(`input[name="lead"][value="${value}"]`);
        await input.locator("..").click();
        await expect(input).toBeChecked();
    }
    async function save() {
        await sheet.locator('button[type="submit"]').click();
        await expect(sheet).toHaveCount(0);
    }
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.evaluate(film => { void window.KGFilmCard.openDialog(film); }, film);
    await expect(follow).toHaveAttribute("aria-pressed", "false");
    return {follow, sheet, confirm, state, probe, openSettings, lead, save, errors, reschedule() {date = MOVED;}};
}

test("FT-07.04 Notification permissions and alarm updates use the Android bridge contract", async ({page, context}) => {
    test.setTimeout(90000);
    const ui = await setup(page, context, true);
    await ui.openSettings();
    await expect(ui.sheet.locator("[data-rs-export]")).toHaveCount(0);
    await ui.lead(120);
    await ui.save();
    await expect(page.locator(".kg-release-toast")).toContainText("Разрешите уведомления в Android.");
    await expect(ui.follow).toHaveAttribute("aria-pressed", "true");
    const denied = (await ui.state())[KEY];
    expect(denied.settings).toMatchObject({releases: true, lead: 120});
    expect((await ui.probe()).requests).toBe(1);
    console.log("PASS: A denied Android permission leaves follow preferences saved and displays the permission message");

    await page.evaluate(() => { window.releaseNotificationProbe.allowed = true; });
    await ui.openSettings();
    await ui.save();
    await expect.poll(async () => (await ui.probe()).requests).toBe(2);
    await expect.poll(async () => (await ui.probe()).calls.at(-1)).toMatchObject([{
        id: `${KEY}:${DATE}:120`, date: DATE, lead: 120, hour: 9,
        at: Date.parse(DATE + "T07:00:00+01:00")
    }]);
    expect((await ui.state())[KEY].followedAt).toBe(denied.followedAt);
    console.log("PASS: Granting permission keeps subscription identity and sends the expected local reminder time");

    ui.reschedule();
    await page.clock.setFixedTime(new Date(NOW.getTime() + 2 * 3600000));
    await page.evaluate(() => window.KGReleaseFollow.refresh());
    await expect.poll(async () => (await ui.probe()).calls.at(-1)?.map(event => event.id)).toEqual([`${KEY}:${MOVED}:120`]);
    await ui.follow.click();
    await ui.confirm.locator("[data-removal-confirm]").click();
    await expect(ui.follow).toHaveAttribute("aria-pressed", "false");
    await expect.poll(async () => (await ui.probe()).calls.at(-1)).toEqual([]);
    expect(await ui.state()).toEqual({});
    expect(ui.errors).toEqual([]);
    console.log("PASS: A new date replaces the scheduled alarm and unfollow sends an empty schedule");
});

test("FT-07.04 Browser fallback exports the release reminder with exact iCalendar fields", async ({page, context}) => {
    test.setTimeout(90000);
    const ui = await setup(page, context, false);
    await ui.openSettings();
    await ui.sheet.locator("[data-rs-info]").click();
    await expect(ui.sheet.locator("[data-rs-help]")).toContainText("Экспортируйте напоминание в календарь устройства.");
    await ui.lead(1440);
    const downloadEvent = page.waitForEvent("download");
    await ui.sheet.locator("[data-rs-export]").click();
    const download = await downloadEvent;
    expect(download.suggestedFilename()).toBe("Moven.ics");
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const calendar = Buffer.concat(chunks).toString("utf8");
    expect(calendar).toContain("BEGIN:VCALENDAR\r\n");
    expect(calendar).toContain(`UID:movie:${ID}@moven\r\n`);
    expect(calendar).toContain("DTSTART:20261210T090000\r\n");
    expect(calendar).toContain("TRIGGER:-P1D\r\n");
    expect(calendar).toContain("ACTION:DISPLAY\r\n");
    expect(await ui.state()).toEqual({});
    await expect(ui.follow).toHaveAttribute("aria-pressed", "false");
    expect(ui.errors).toEqual([]);
    console.log("PASS: Web export downloads an iCalendar alarm with the selected lead without creating a subscription");
});
