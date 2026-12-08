"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const PROFILE_NAME = "MOVEN Registration";
const IDENTIFIER = "moven-register@example.test";
const PASSWORD = "Demo-only-pass-08!";

test("FT-08.02 Local account registration validates forms and saves the profile", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const accountButton = page.locator("#kg-account-open");
    const account = page.locator("#kg-account-dialog[open]");
    const login = page.locator("#kg-login[open]");
    const profile = page.locator("#kg-profile[open]");
    const name = account.locator("#kga-name");
    const identifier = account.locator("#kga-email");
    const password = account.locator("#kga-password");
    const strength = account.locator("[data-kga-strength]");
    const message = account.locator(".kga-message");
    const submit = account.locator("button[type=submit]");
    const readProfile = () => page.evaluate(() => window.KGProfileStorage.readStrict());

    async function expectCleanRegistration() {
        await expect(account).toBeVisible();
        await expect(name).toHaveValue("");
        await expect(identifier).toHaveValue("");
        await expect(password).toHaveValue("");
        await expect(password).toHaveAttribute("type", "password");
        await expect(strength).toHaveText("Введите пароль");
        await expect(message).toBeEmpty();
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await accountButton.click();
    await expectCleanRegistration();

    for (const provider of ["Google", "Apple", "Telegram"]) {
        await account.locator(`[data-kga-provider="${provider}"]`).click();
        await expect(message).toHaveText(`Вход через ${provider} станет доступен после подключения авторизации.`);
        await expect(profile).toHaveCount(0);
    }
    expect(await readProfile()).toBeFalsy();
    console.log("PASS: Registration explains that each provider needs authentication and leaves the profile empty");

    await name.fill("Discarded draft");
    await identifier.fill(IDENTIFIER);
    await password.fill(PASSWORD);
    await expect(strength).toHaveText("Надёжный пароль");
    await account.locator("[data-kga-eye]").click();
    await expect(password).toHaveAttribute("type", "text");
    await account.locator("[data-kga-mode]").click();
    await expect(account).toHaveCount(0);
    await expect(login).toBeVisible();
    await login.locator("[data-kg-login-register]").first().click();
    await expect(login).toHaveCount(0);
    await expectCleanRegistration();
    await account.locator("[data-kga-close]").click();
    await expect(account).toHaveCount(0);
    await accountButton.click();
    await expectCleanRegistration();
    console.log("PASS: Registration supports navigation to login and back and clears abandoned fields and password visibility");

    await submit.click();
    await expect(message).toHaveText("Проверьте заполнение обязательных полей.");
    await expect(identifier).toBeFocused();
    await name.fill(`  ${PROFILE_NAME}  `);
    await identifier.fill(IDENTIFIER);
    await password.fill("   ");
    await submit.click();
    await expect(message).toHaveText("Проверьте заполнение обязательных полей.");
    await expect(password).toBeFocused();
    await expect(profile).toHaveCount(0);
    expect(await readProfile()).toBeFalsy();
    console.log("PASS: Registration rejects missing and whitespace-only credentials without creating a profile");

    await password.fill(PASSWORD);
    await submit.click();
    await expect(account).toHaveCount(0);
    await expect(profile.locator("[data-profile-name]")).toHaveText(PROFILE_NAME);
    const created = await readProfile();
    expect(created).toMatchObject({name: PROFILE_NAME, registrationName: PROFILE_NAME, joinedAt: expect.any(Number)});
    expect(created.joinedAt).toBeGreaterThan(0);
    expect(JSON.stringify(created)).not.toContain(IDENTIFIER);
    expect(JSON.stringify(created)).not.toContain(PASSWORD);

    await page.reload({waitUntil: "domcontentloaded"});
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await accountButton.click();
    await expectCleanRegistration();
    expect(await readProfile()).toEqual(created);
    expect(errors).toEqual([]);
    console.log("PASS: Demo registration saves the trimmed name and preserves the same local profile after reload without saving credentials in it");
});
