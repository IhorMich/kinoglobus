"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const key = (kind, id) => `${kind}:${id}`;
const WINTER = 993061;
const YEAR_START = 993062;
const STORAGE = "kg.releaseFollows.v1";

async function open(page, context, now, subscriptions = {}) {
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context);
    await page.clock.setFixedTime(new Date(now));
    await page.addInitScript(({origin, subscriptions, storage}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgGlobeQuality", "economy");
        if (!localStorage.getItem(storage)) localStorage.setItem(storage, JSON.stringify(subscriptions));
    }, {origin: LOCAL_ORIGIN, subscriptions, storage: STORAGE});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    return errors;
}

function movie(id, title, date, lead = 0) {
    return {id, key: key("movie", id), kind: "movie", title, date,
        settings: {releases: true, trailers: false, includeCalendar: true, lead}};
}

test.describe("Warsaw time", () => {
    test.use({timezoneId: "Europe/Warsaw"});

    test("FT-07.06 Reminders honor daylight-saving boundaries and reject impossible dates", async ({page, context}) => {
        test.setTimeout(90000);
        const errors = await open(page, context, "2026-03-26T12:00:00Z");
        const items = [
            movie(1, "After the spring switch", "2026-03-29"),
            movie(2, "One day before spring switch", "2026-03-29", 1440),
            movie(3, "After the autumn switch", "2026-10-25"),
            movie(4, "One day before autumn switch", "2026-10-25", 1440),
        ];
        const timestamps = await page.evaluate(items => items.map(item =>
            new Date(window.KGReleaseAlerts.events(item)[0].at).toISOString()
        ), items);
        expect(timestamps).toEqual([
            "2026-03-29T07:00:00.000Z", "2026-03-28T08:00:00.000Z",
            "2026-10-25T08:00:00.000Z", "2026-10-24T07:00:00.000Z"
        ]);
        console.log("PASS: Warsaw reminders keep 09:00 local across both daylight-saving transitions");

        const invalid = ["2027-02-29", "2026-04-31", "2026-13-01", "2026-12-00"];
        const emitted = await page.evaluate(items => items.flatMap(item => window.KGReleaseAlerts.events(item)),
            invalid.map((date, index) => movie(index + 10, "Impossible date", date)));
        expect(emitted).toEqual([]);
        const valid = await page.evaluate(item => window.KGReleaseAlerts.events(item), movie(21, "Leap day", "2028-02-29"));
        expect(valid).toMatchObject([{date: "2028-02-29", at: Date.parse("2028-02-29T08:00:00Z")}]);
        expect(errors).toEqual([]);
        console.log("PASS: Impossible dates create no reminder and a real leap day is accepted");
    });
});

test.describe("Los Angeles time", () => {
    test.use({timezoneId: "America/Los_Angeles"});

    test("FT-07.06 Personal calendar uses the local year and retains release dates at midnight UTC", async ({page, context}) => {
        test.setTimeout(90000);
        const winter = movie(WINTER, "Последний сеанс года", "2026-12-31");
        const january = movie(YEAR_START, "Первая премьера года", "2027-01-01", 120);
        const subscriptions = {[winter.key]: winter, [january.key]: january};
        const errors = await open(page, context, "2027-01-01T00:30:00Z", subscriptions);
        await page.evaluate(() => window.KGStartDemoSession("", "MOVEN FT07 Local Calendar"));
        await page.locator("#kg-profile[open] [data-profile-calendar]").click();
        const calendar = page.locator("#kg-personal-calendar[open]");
        const date = value => calendar.locator(`[data-mc-date="${value}"]`);
        const firstGroup = calendar.locator(".kg-mc-day").first();
        await expect(date("2026-12-31")).toHaveAttribute("aria-current", "date");
        await expect(date("2026-12-31")).toHaveAttribute("aria-pressed", "true");
        await expect(firstGroup).toContainText(winter.title);
        await expect(firstGroup).not.toContainText(january.title);
        console.log("PASS: After midnight UTC the Los Angeles calendar still starts on December 31");

        await calendar.locator('[data-mc-move="1"]').click();
        await expect(date("2027-01-01")).toHaveAttribute("aria-pressed", "true");
        await expect(date("2027-01-01")).not.toHaveAttribute("aria-current", "date");
        await expect(firstGroup).toContainText(january.title);
        await expect(firstGroup).not.toContainText(winter.title);
        const alarms = await page.evaluate(({winter, january}) => [
            window.KGReleaseAlerts.events(winter), window.KGReleaseAlerts.events(january)
        ], {winter, january});
        expect(alarms[0]).toEqual([]);
        expect(alarms[1]).toMatchObject([{date: "2027-01-01", at: Date.parse("2027-01-01T15:00:00Z")}]);
        expect(errors).toEqual([]);
        console.log("PASS: Year rollover keeps premiere dates separate and omits the already elapsed reminder");
    });
});
