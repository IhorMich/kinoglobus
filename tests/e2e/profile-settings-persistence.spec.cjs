"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const UPDATED_STATUS = "После сеанса";

const PROFILE = {
    name: "MOVEN Settings",
    registrationName: "MOVEN Settings",
    handle: "@profile_settings",
    status: "На показе",
    bio: "Заметки о кино",
    privatePage: true,
    joinedAt: 1760000000000,
};

test("FT-08.08 Profile settings persist viewing preferences and handle status save failures", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgGlobeQuality", "economy");
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
            const request = put.call(this, value, key);
            if (window.abortNextStatusWrite && this.transaction.db.name === "moven-profile" && this.name === "profiles" && key === "local") {
                window.abortNextStatusWrite = false;
                this.transaction.abort();
            }
            return request;
        };
    }, LOCAL_ORIGIN);

    const account = page.locator("#kg-account-dialog[open]");
    const login = page.locator("#kg-login[open]");
    const profile = page.locator("#kg-profile[open]");
    const settings = page.locator("#kg-profile-settings[open]");
    const statusPage = page.locator('[data-profile-settings-page="status"][open]');
    const spoilers = settings.locator("[data-ps-spoilers]");
    const recommendations = settings.locator('[data-ps-viewing="recommendations"]');
    const collections = settings.locator('[data-ps-viewing="collections"]');
    const roulette = settings.locator('[data-ps-viewing="roulette"]');
    const profileStatus = settings.locator("[data-ps-status]");
    const editStatus = settings.getByRole("button", {name: "Изменить статус"});
    const status = statusPage.getByRole("textbox", {name: "Статус"});
    const saveStatus = statusPage.getByRole("button", {name: "Сохранить"});
    const readProfile = () => page.evaluate(() => window.KGProfileStorage.readStrict());

    async function openSettings() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.locator("#kg-account-open").click();
        await account.locator("[data-kga-mode]").click();
        await login.locator("#kg-login-id").fill("moven-settings@example.test");
        await login.locator("#kg-login-password").fill("Demo-settings-08");
        await login.locator("button[type=submit]").click();
        await profile.locator("[data-profile-edit]").click();
        await expect(settings.getByRole("heading", {name: "Настройки", exact: true})).toBeVisible();
    }

    async function expectViewingStates(hiddenSpoilers, hiddenRecommendations, hiddenCollections, hiddenRoulette) {
        for (const [toggle, checked] of [
            [spoilers, hiddenSpoilers], [recommendations, hiddenRecommendations],
            [collections, hiddenCollections], [roulette, hiddenRoulette],
        ]) {
            await expect(toggle).toHaveAttribute("role", "switch");
            await expect(toggle).toHaveAttribute("aria-checked", String(checked));
        }
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await page.evaluate(profile => window.KGProfileStorage.write(profile), PROFILE);
    await openSettings();
    await expectViewingStates(false, false, false, false);
    await spoilers.click();
    await recommendations.click();
    await roulette.click();
    await expectViewingStates(true, true, false, true);
    console.log("PASS: Spoiler and watched-content switches start at their defaults and change independently");

    await expect(profileStatus).toHaveText(PROFILE.status);
    await editStatus.click();
    await expect(status).toHaveValue(PROFILE.status);
    await status.fill("Черновик");
    await statusPage.getByRole("button", {name: "Назад", exact: true}).click();
    await expect(statusPage).toHaveCount(0);
    await expect(profileStatus).toHaveText(PROFILE.status);
    expect(await readProfile()).toEqual(PROFILE);
    console.log("PASS: Leaving the dedicated status screen without saving keeps the previous profile status");

    await editStatus.click();
    await expect(status).toHaveValue(PROFILE.status);
    await status.fill(`  ${UPDATED_STATUS}  `);
    await page.evaluate(() => { window.abortNextStatusWrite = true; });
    await saveStatus.click();
    await expect(statusPage.getByRole("status")).toHaveText("Изменения не сохранены");
    await expect(status).toHaveValue(`  ${UPDATED_STATUS}  `);
    await expect(saveStatus).toBeEnabled();
    expect(await readProfile()).toEqual(PROFILE);
    await saveStatus.click();
    await expect(statusPage).toHaveCount(0);
    await expect(profileStatus).toHaveText(UPDATED_STATUS);
    expect(await readProfile()).toEqual({...PROFILE, status: UPDATED_STATUS});
    console.log("PASS: A failed status save preserves the draft and retry writes the trimmed value to the profile");

    await page.reload({waitUntil: "domcontentloaded"});
    await openSettings();
    await expectViewingStates(true, true, false, true);
    await expect(profileStatus).toHaveText(UPDATED_STATUS);
    await settings.locator("[data-ps-back]").click();
    await expect(profile.locator("[data-profile-user-status]")).toHaveText(UPDATED_STATUS);
    expect(errors).toEqual([]);
    console.log("PASS: Viewing switches and status survive reload and the dashboard displays the saved status");
});
