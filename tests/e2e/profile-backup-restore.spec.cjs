"use strict";

const {readFile} = require("node:fs/promises");
const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const PROFILE = {
    name: "MOVEN Current Profile",
    registrationName: "MOVEN Current Profile",
    handle: "@current_profile",
    status: "До восстановления",
    privatePage: true,
    joinedAt: 1760000000000,
};
const RESTORED = {
    name: "MOVEN Restored Profile",
    handle: "@restored_profile",
    status: "После восстановления",
    privatePage: false,
    joinedAt: 1750000000000,
};
const UNRELATED_KEY = "local-data-outside-backup";
const UNRELATED_VALUE = "keep-existing-value";

test("FT-08.10 Backup restore validates files, requires confirmation, rolls back failures, and reloads restored data", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    const downloads = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("download", download => downloads.push(download));
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        if (localStorage.getItem("kgGlobeQuality") === null) {
            localStorage.setItem("kgGlobeQuality", "economy");
        }
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
            const request = put.call(this, value, key);
            if (window.abortNextRestoreWrite && this.transaction.db.name === "moven-profile" && this.name === "profiles" && key === "local") {
                window.abortNextRestoreWrite = false;
                this.transaction.abort();
            }
            return request;
        };
    }, LOCAL_ORIGIN);

    const account = page.locator("#kg-account-dialog[open]");
    const login = page.locator("#kg-login[open]");
    const profile = page.locator("#kg-profile[open]");
    const settings = page.locator("#kg-profile-settings[open]");
    const backup = page.locator('[data-profile-settings-page="export"][open]');
    const preview = backup.locator("[data-bk-preview]");
    const feedback = backup.getByRole("status");
    const importButton = backup.locator("[data-bk-import]");
    const continueButton = backup.locator("[data-bk-continue]");
    const confirmation = page.locator("dialog.kg-bk-confirm[open]");
    const restoreButton = confirmation.locator("[data-bk-confirm]");
    const savedCheckbox = confirmation.locator("[data-bk-saved]");
    const snapshot = () => page.evaluate(() => window.KGBackupStorage.create());
    const readProfile = () => page.evaluate(() => window.KGProfileStorage.readStrict());

    async function signIn() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.locator("#kg-account-open").click();
        await account.locator("[data-kga-mode]").click();
        await login.locator("#kg-login-id").fill("moven-restore@example.test");
        await login.locator("#kg-login-password").fill("Demo-restore-08");
        await login.locator("button[type=submit]").click();
        await expect(profile).toBeVisible();
    }

    async function selectFile(text) {
        const [chooser] = await Promise.all([page.waitForEvent("filechooser"), importButton.click()]);
        await chooser.setFiles({name: "restore-fixture.json", mimeType: "application/json", buffer: Buffer.from(text)});
    }

    async function startConfirmation() {
        const [download] = await Promise.all([page.waitForEvent("download"), continueButton.click()]);
        await expect(confirmation.getByRole("heading", {name: "Восстановление данных"})).toBeVisible();
        await expect(savedCheckbox).not.toBeChecked();
        await expect(restoreButton).toBeDisabled();
        expect(await download.failure()).toBeNull();
        expect(download.suggestedFilename()).toMatch(/^Moven-before-restore-.+\.json$/);
        return JSON.parse(await readFile(await download.path(), "utf8"));
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await page.evaluate(profile => window.KGProfileStorage.write(profile), PROFILE);
    await signIn();
    await profile.locator("[data-profile-edit]").click();
    await settings.locator('[data-ps-route="export"]').click();
    await expect(backup.getByRole("heading", {name: "Резервные копии"})).toBeVisible();
    await page.evaluate(({key, value}) => {
        localStorage.setItem("kgBookmarks", JSON.stringify([992860]));
        localStorage.setItem("kgHideWatchedRoulette", JSON.stringify(true));
        localStorage.removeItem("kgCinemaDiaryHideSpoilers");
        localStorage.setItem(key, value);
    }, {key: UNRELATED_KEY, value: UNRELATED_VALUE});
    const before = await snapshot();
    const restoredData = {
        ...before.localData,
        kgBookmarks: JSON.stringify([992861]),
        kgCinemaDiaryHideSpoilers: JSON.stringify(true),
    };
    delete restoredData.kgHideWatchedRoulette;
    const validFile = JSON.stringify({...before, profile: RESTORED, localData: restoredData});

    await selectFile("{broken JSON");
    await expect(feedback).toHaveAttribute("data-state", "error");
    await expect(feedback).toContainText("Не удалось прочитать резервную копию.");
    await expect(preview).toBeHidden();
    await expect(continueButton).toBeDisabled();
    expect((await snapshot()).localData).toEqual(before.localData);
    expect(await readProfile()).toEqual(PROFILE);

    await selectFile(validFile);
    await expect(preview).toBeVisible();
    await expect(preview.locator("[data-bk-version]")).toHaveText("1");
    await expect(preview.locator("[data-bk-keys]")).toHaveText(String(Object.keys(restoredData).length));
    for (const change of ["added", "replaced", "removed"]) {
        await expect(preview.locator(`[data-bk-${change}]`)).toHaveText("1");
    }
    await expect(preview.locator("[data-bk-unchanged]")).toHaveText(String(Object.keys(restoredData).length - 2));
    await expect(preview.locator("[data-bk-profile-action]")).toHaveText("Личный профиль будет восстановлен из файла.");
    await expect(continueButton).toBeEnabled();
    expect((await snapshot()).localData).toEqual(before.localData);
    expect(await readProfile()).toEqual(PROFILE);
    console.log("PASS: Import rejects invalid JSON and previews added, replaced, and removed data without changing storage");

    const safety = await startConfirmation();
    expect(safety).toMatchObject({format: before.format, version: before.version, profile: before.profile});
    expect(safety.localData).toEqual(before.localData);
    await confirmation.locator("[data-bk-decline]").click();
    await expect(confirmation).toHaveCount(0);
    await expect(feedback).toHaveText("Восстановление отменено. Данные не изменены.");
    expect((await snapshot()).localData).toEqual(before.localData);
    expect(await readProfile()).toEqual(PROFILE);
    console.log("PASS: A downloadable safety copy contains the current data and declining confirmation keeps it intact");

    await startConfirmation();
    await savedCheckbox.check();
    await expect(restoreButton).toBeEnabled();
    await page.evaluate(() => { window.abortNextRestoreWrite = true; });
    await restoreButton.click();
    await expect(feedback).toHaveAttribute("data-state", "error");
    await expect(feedback).toHaveText("Не удалось выполнить восстановление.");
    await expect(continueButton).toBeEnabled();
    expect((await snapshot()).localData).toEqual(before.localData);
    expect(await readProfile()).toEqual(PROFILE);
    console.log("PASS: An aborted profile write rolls back localStorage, preserves the original profile, and allows retry");

    await startConfirmation();
    await savedCheckbox.check();
    await Promise.all([page.waitForEvent("domcontentloaded"), restoreButton.click()]);
    await signIn();
    await expect(profile.locator("[data-profile-name]")).toHaveText(RESTORED.name);
    await expect(profile.locator("[data-profile-user-status]")).toHaveText(RESTORED.status);
    expect(await readProfile()).toEqual({...RESTORED, registrationName: PROFILE.registrationName});
    const after = await snapshot();
    expect(after.localData.kgBookmarks).toBe(restoredData.kgBookmarks);
    expect(after.localData.kgCinemaDiaryHideSpoilers).toBe(restoredData.kgCinemaDiaryHideSpoilers);
    expect(after.localData).not.toHaveProperty("kgHideWatchedRoulette");
    expect(await page.evaluate(key => localStorage.getItem(key), UNRELATED_KEY)).toBe(UNRELATED_VALUE);
    expect(downloads).toHaveLength(3);
    expect(errors).toEqual([]);
    console.log("PASS: Confirmed retry restores the profile and expected storage changes after reload while preserving unrelated data");
});
