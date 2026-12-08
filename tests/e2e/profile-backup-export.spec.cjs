"use strict";

const {readFile} = require("node:fs/promises");
const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const CREATED_AT = "2026-12-07T12:34:56.789Z";
const PROFILE = {
    name: "MOVEN Backup",
    registrationName: "MOVEN Backup",
    handle: "@backup_profile",
    status: "На фестивале",
    privatePage: true,
    joinedAt: 1760000000000,
};
const EXPORTED_PROFILE = {
    name: PROFILE.name,
    handle: PROFILE.handle,
    status: PROFILE.status,
    privatePage: PROFILE.privatePage,
    joinedAt: PROFILE.joinedAt,
};
const DATA = {
    kgBookmarks: JSON.stringify([992860]),
    kgCinemaDiaryHideSpoilers: JSON.stringify(true),
};
const UNEXPORTED_DATA = {
    tmdbKey: JSON.stringify("fixture-key-not-for-export"),
    unrelatedBackupFixture: JSON.stringify("unrelated-fixture"),
};

test("FT-08.09 Backup export retries a failed profile read and downloads the validated JSON file", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    const downloads = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("download", download => downloads.push(download));
    await page.clock.setFixedTime(new Date(CREATED_AT));
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgGlobeQuality", "economy");
        const get = IDBObjectStore.prototype.get;
        IDBObjectStore.prototype.get = function (key) {
            if (window.failNextBackupRead && this.transaction.db.name === "moven-profile" && this.name === "profiles" && key === "local") {
                window.failNextBackupRead = false;
                throw new DOMException("Test unavailable profile for backup", "UnknownError");
            }
            return get.call(this, key);
        };
    }, LOCAL_ORIGIN);

    const account = page.locator("#kg-account-dialog[open]");
    const login = page.locator("#kg-login[open]");
    const profile = page.locator("#kg-profile[open]");
    const settings = page.locator("#kg-profile-settings[open]");
    const backup = page.locator('[data-profile-settings-page="export"][open]');
    const exportButton = backup.locator("[data-bk-export]");
    const importButton = backup.locator("[data-bk-import]");
    const feedback = backup.getByRole("status");

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.evaluate(profile => window.KGProfileStorage.write(profile), PROFILE);
    await page.locator("#kg-account-open").click();
    await account.locator("[data-kga-mode]").click();
    await login.locator("#kg-login-id").fill("moven-backup@example.test");
    await login.locator("#kg-login-password").fill("Demo-backup-08");
    await login.locator("button[type=submit]").click();
    await profile.locator("[data-profile-edit]").click();
    await settings.locator('[data-ps-route="export"]').click();
    await expect(backup.getByRole("heading", {name: "Резервные копии"})).toBeVisible();
    await expect(backup.getByRole("heading", {name: "Что сохраняется"})).toBeVisible();
    await expect(backup.locator(".kg-bk-list").getByText("Личный профиль", {exact: true})).toBeVisible();
    await expect(backup.locator(".kg-bk-list").getByText("Настройки приложения", {exact: true})).toBeVisible();
    await page.evaluate(entries => {
        for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
        window.failNextBackupRead = true;
    }, {...DATA, ...UNEXPORTED_DATA});
    console.log("PASS: The backup screen opens from profile settings and identifies the data included");

    await exportButton.click();
    await expect(feedback).toHaveAttribute("data-state", "error");
    await expect(feedback).toHaveText("Не удалось создать резервную копию.");
    await expect(exportButton).toBeEnabled();
    await expect(importButton).toBeEnabled();
    expect(downloads).toHaveLength(0);
    console.log("PASS: A failed profile read reports the export error, starts no download, and allows retry");

    const [download] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
    expect(download.suggestedFilename()).toBe("Moven-backup-2026-12-07T12-34-56-789Z.json");
    expect(await download.failure()).toBeNull();
    const text = await readFile(await download.path(), "utf8");
    const exported = JSON.parse(text);
    expect(exported).toMatchObject({
        format: "moven-backup",
        version: 1,
        createdAt: CREATED_AT,
        localData: DATA,
    });
    expect(exported.profile).toEqual(EXPORTED_PROFILE);
    for (const key of Object.keys(UNEXPORTED_DATA)) {
        expect(exported.localData).not.toHaveProperty(key);
    }
    await expect(feedback).toHaveAttribute("data-state", "success");
    await expect(feedback).toContainText("Резервная копия создана. Скачивание запущено.");
    expect(downloads).toHaveLength(1);
    console.log("PASS: Retrying downloads versioned JSON with the profile and allowed data, excluding the API key and unrelated storage");

    const verified = await page.evaluate(async ({text, keys}) => {
        const {summary} = await window.KGBackupStorage.readFile(new Blob([text], {type: "application/json"}));
        return {
            summary,
            profile: await window.KGProfileStorage.readStrict(),
            localData: Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])),
        };
    }, {text, keys: Object.keys({...DATA, ...UNEXPORTED_DATA})});
    expect(verified.summary).toMatchObject({
        version: 1,
        createdAt: CREATED_AT,
        hasProfile: true,
        keys: Object.keys(exported.localData).length,
    });
    expect(verified.profile).toEqual(PROFILE);
    expect(verified.localData).toEqual({...DATA, ...UNEXPORTED_DATA});
    expect(errors).toEqual([]);
    console.log("PASS: The downloaded file passes the backup validator and exporting leaves the original data intact");
});
