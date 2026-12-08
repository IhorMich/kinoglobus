"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const PROFILE = {
    name: "Профиль",
    registrationName: "Профиль",
    status: "Настройки",
    privatePage: true,
    joinedAt: 1760000000000,
};

test("FT-09.04 English text covers sign-in, recovery and local backups while preserving profile content", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify("en"));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const account = page.locator("#kg-account-dialog[open]");
    const login = page.locator("#kg-login[open]");
    const recovery = page.locator("#kg-recovery[open]");
    const profile = page.locator("#kg-profile[open]");
    const settings = page.locator("#kg-profile-settings[open]");
    const backup = page.locator('[data-profile-settings-page="export"][open]');
    const feedback = backup.getByRole("status");
    const confirmation = page.locator("dialog.kg-bk-confirm[open]");
    const loginPassword = login.locator("#kg-login-password");
    const loginSubmit = login.locator("button[type=submit]");
    const originalBackup = () => page.evaluate(() => window.KGBackupStorage.create());

    async function importFile(text) {
        const [chooser] = await Promise.all([
            page.waitForEvent("filechooser"),
            backup.locator("[data-bk-import]").click(),
        ]);
        await chooser.setFiles({name: "english-backup-fixture.json", mimeType: "application/json", buffer: Buffer.from(text)});
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.evaluate(profile => window.KGProfileStorage.write(profile), PROFILE);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("body > header [data-kg-search-open]")).toHaveAccessibleName("Search for films, actors, and directors");
    await page.locator("#kg-account-open").click();
    await expect(account.getByRole("heading", {name: "Discover world cinema"})).toBeVisible();
    await account.getByRole("button", {name: "Sign in", exact: true}).first().click();
    await expect(login.getByRole("heading", {name: "Welcome back to Moven"})).toBeVisible();
    await expect(loginPassword).toHaveAttribute("placeholder", "Enter a password");
    await login.getByRole("button", {name: "Show password"}).click();
    await expect(login.getByRole("button", {name: "Hide password"})).toBeVisible();
    await loginSubmit.click();
    await expect(login.locator("[data-kg-login-message]")).toHaveText("Check the required fields.");
    console.log("PASS: The English header and sign-in show translated labels, placeholder, and required-field feedback");

    await login.getByRole("button", {name: "Forgot password?"}).click();
    await expect(recovery.getByRole("heading", {name: "Recover access"})).toBeVisible();
    await recovery.locator(".kg-recovery-submit").click();
    await expect(recovery.getByRole("status")).toHaveText("Enter a valid email address.");
    await recovery.locator("#kg-recovery-email").fill("moven-english@example.test");
    await recovery.locator(".kg-recovery-submit").click();
    await expect(recovery.getByRole("status")).toHaveText("Email delivery is currently unavailable.");
    await recovery.getByRole("button", {name: "Back", exact: true}).click();
    await login.locator("#kg-login-id").fill("moven-english@example.test");
    await loginPassword.fill("Demo-english-09");
    await loginSubmit.click();
    await expect(profile.getByRole("heading", {name: "My account"})).toBeVisible();
    await expect(profile.getByRole("status")).toContainText("Signed in");
    await expect(profile.locator("[data-profile-name]")).toHaveText(PROFILE.name);
    await expect(profile.locator("[data-profile-user-status]")).toHaveText(PROFILE.status);
    console.log("PASS: Recovery and sign-in feedback are English while Russian profile fields retain their original text");

    await profile.locator("[data-profile-edit]").click();
    await expect(settings.locator('[data-ps-route="export"]')).toHaveAccessibleName(/Backups/);
    await settings.locator('[data-ps-route="export"]').click();
    await expect(backup.getByRole("heading", {name: "Backups", exact: true})).toBeVisible();
    await expect(backup.getByRole("heading", {name: "What is included"})).toBeVisible();
    await expect(backup.locator(".kg-bk-list .kg-bk-row > span:not([aria-hidden])")).toHaveText([
        "Local profile", "Favorite films and people", "Bookmarks", "Viewing history",
        "Watched episodes", "Ratings and reviews", "Cinema diary", "App settings",
    ]);
    await expect(backup.locator("[data-bk-export]")).toHaveAccessibleName(/Create backup/);
    await expect(backup.locator("[data-bk-import]")).toHaveAccessibleName(/Restore from file/);
    await importFile("{broken JSON");
    await expect(feedback).toHaveText("Could not read the backup. Could not read the JSON file");
    const original = await originalBackup();
    const invalidKey = "unrelated-fixture-key";
    await importFile(JSON.stringify({...original, localData: {...original.localData, [invalidKey]: "true"}}));
    await expect(feedback).toHaveText(`Could not read the backup. Unsupported key: ${invalidKey}`);
    console.log("PASS: Backup labels and both fixed and parameterized import validation errors are translated");

    const [download] = await Promise.all([page.waitForEvent("download"), backup.locator("[data-bk-export]").click()]);
    expect(await download.failure()).toBeNull();
    await expect(feedback).toHaveText(/^Backup created\. Download started\. \([\d.]+ KB\)$/);
    await importFile(JSON.stringify(original));
    await expect(backup.getByRole("heading", {name: "Backup verified", exact: true})).toBeVisible();
    await expect(backup.locator("[data-bk-profile-action]")).toHaveText("The local profile will be restored from the file.");
    const [safety] = await Promise.all([page.waitForEvent("download"), backup.locator("[data-bk-continue]").click()]);
    expect(await safety.failure()).toBeNull();
    await expect(confirmation.getByRole("heading", {name: "Restore data", exact: true})).toBeVisible();
    await expect(confirmation.getByText(/^JSON · [\d.]+ KB$/)).toBeVisible();
    await expect(confirmation.locator("[data-bk-confirm]")).toBeDisabled();
    await confirmation.getByRole("button", {name: "Cancel", exact: true}).click();
    await expect(feedback).toHaveText("Restore canceled. Your data was not changed.");
    expect(errors).toEqual([]);
    console.log("PASS: Export feedback, file size, restore preview, and safety confirmation use English labels");
});
