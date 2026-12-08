"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const PROFILE = {
    name: "MOVEN Gestures",
    registrationName: "MOVEN Gestures",
    handle: "@gestures",
    city: "Варшава",
    country: "PL",
    joinedAt: 1760000000000
};

async function swipe(sheet, {x = 0, y, twoFingers = false, cancel = false}) {
    await sheet.locator(".kg-edit-sheet-handle").evaluate((handle, gesture) => {
        const {left, top} = handle.getBoundingClientRect();
        const touch = (identifier, x, y) => ({
            identifier, target: handle, clientX: left + x, clientY: top + y
        });
        function dispatch(type, touches, changedTouches) {
            const event = new Event(type, {bubbles: true, cancelable: true});
            Object.defineProperties(event, {
                touches: {value: touches},
                changedTouches: {value: changedTouches}
            });
            handle.dispatchEvent(event);
        }

        const first = touch(1, 10, 2);
        const second = touch(2, 35, 2);
        const moved = touch(1, 10 + gesture.x, 2 + gesture.y);
        dispatch("touchstart", [first], [first]);
        if (gesture.twoFingers) dispatch("touchstart", [first, second], [second]);
        const remaining = gesture.twoFingers ? [second] : [];
        dispatch("touchmove", [moved, ...remaining], [moved]);
        dispatch(gesture.cancel ? "touchcancel" : "touchend", remaining, [moved]);
        if (gesture.twoFingers) dispatch("touchend", [], [second]);
    }, {x, y, twoFingers, cancel});
}

test("FT-09.08 only a deliberate downward swipe dismisses the profile sheet", async ({page, context}) => {
    test.setTimeout(90000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context);
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await page.evaluate(profile => window.KGProfileStorage.write(profile), PROFILE);
    await page.locator("#kg-account-open").click();
    await page.locator("#kg-account-dialog[open] [data-kga-mode]").click();
    const login = page.locator("#kg-login[open]");
    await login.locator("#kg-login-id").fill("moven-gestures@example.test");
    await login.locator("#kg-login-password").fill("Demo-password-08");
    await login.locator("button[type=submit]").click();
    await page.locator("#kg-profile[open] [data-profile-edit]").click();
    await page.locator('#kg-profile-settings[open] [data-ps-route="edit"]').click();

    const editor = page.locator("#kg-profile-editor[open]");
    const sheet = page.locator("#kg-edit-sheet");
    const city = editor.locator("#kg-edit-city");
    const draftCity = "Несохранённый город";
    await city.fill(draftCity);
    const openSheet = async () => {
        await editor.locator("#topCancelBtn").click();
        await expect(sheet).toHaveAttribute("open", "");
        await expect(sheet.getByRole("heading", {name: "Несохранённые изменения"})).toBeVisible();
    };

    await openSheet();
    for (const [label, gesture] of [
        ["short downward drag", {y: 60}],
        ["upward swipe", {y: -90}],
        ["predominantly horizontal swipe", {x: 115, y: 80}],
        ["two-finger gesture", {y: 100, twoFingers: true}],
        ["cancelled gesture", {y: 100, cancel: true}]
    ]) {
        await test.step(label, async () => {
            await swipe(sheet, gesture);
            await expect(sheet).toHaveAttribute("open", "");
            await expect(sheet).not.toHaveAttribute("data-closing", "");
        });
    }

    for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) await openSheet();
        await swipe(sheet, {x: 8, y: 100});
        await expect(sheet).not.toHaveAttribute("open", "");
        await expect(editor).toBeVisible();
        await expect(city).toHaveValue(draftCity);
    }
    expect(await page.evaluate(() => window.KGProfileStorage.readStrict())).toEqual(PROFILE);
    expect(errors).toEqual([]);
});
