"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const PROFILE = {name: "MOVEN Local Session", registrationName: "MOVEN Local Session", joinedAt: 1760000000000};
const IDENTIFIER = "moven-test@example.test";
const PASSWORD = "Test-only-password-08";

test("FT-08.01 Local demo login validates fields and logout preserves the saved profile", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const accountButton = page.locator("#kg-account-open");
    const account = page.locator("#kg-account-dialog[open]");
    const login = page.locator("dialog[open]:has(#kg-login-id)");
    const profile = page.locator("#kg-profile[open]");
    const identifier = login.locator("#kg-login-id");
    const password = login.locator("#kg-login-password");
    const status = login.locator("[data-kg-login-message]");
    const submit = login.locator('button[type="submit"]');
    const readProfile = () => page.evaluate(() => window.KGProfileStorage.readStrict());

    async function openLogin() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await accountButton.click();
        await account.locator("[data-kga-mode]").click();
        await expect(login).toBeVisible();
        await expect(identifier).toHaveValue("");
        await expect(password).toHaveValue("");
        await expect(password).toHaveAttribute("type", "password");
    }

    async function signIn() {
        await identifier.fill(IDENTIFIER);
        await password.fill(PASSWORD);
        await submit.click();
        await expect(login).toHaveCount(0);
        await expect(profile.locator("[data-profile-name]")).toHaveText(PROFILE.name);
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await page.evaluate(profile => window.KGProfileStorage.write(profile), PROFILE);
    await openLogin();
    await submit.click();
    await expect(status).toHaveText("Проверьте заполнение обязательных полей.");
    await expect(identifier).toBeFocused();
    await identifier.fill(IDENTIFIER);
    await password.fill("   ");
    await submit.click();
    await expect(password).toBeFocused();
    await expect(profile).toHaveCount(0);
    expect(await readProfile()).toEqual(PROFILE);
    console.log("PASS: Empty and whitespace-only credentials cannot open the demo profile");

    await password.fill(PASSWORD);
    await login.locator("[data-kg-login-eye]").click();
    await expect(password).toHaveAttribute("type", "text");
    await login.locator("[data-kg-login-eye]").click();
    await expect(password).toHaveAttribute("type", "password");
    await signIn();
    await expect(profile.getByRole("status")).toContainText("Вход выполнен");
    await profile.locator("[data-profile-back]").click();
    await accountButton.click();
    await expect(profile.locator("[data-profile-name]")).toHaveText(PROFILE.name);
    await expect(account).toHaveCount(0);
    console.log("PASS: Valid demo input opens the stored profile and closing the dashboard keeps the session open");

    await profile.locator("[data-profile-logout]").click();
    await expect(profile).toHaveCount(0);
    await openLogin();
    expect(await readProfile()).toEqual(PROFILE);
    await signIn();
    console.log("PASS: Logout returns to a cleared login form and a new login restores the same profile");

    await page.reload({waitUntil: "domcontentloaded"});
    await openLogin();
    await signIn();
    expect(await readProfile()).toEqual(PROFILE);
    expect(errors).toEqual([]);
    console.log("PASS: Reload requires a fresh demo login and preserves the IndexedDB profile without storing the credentials there");
});
