"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const PROFILE_NAME = "MOVEN Storage";
const IDENTIFIER = "moven-storage@example.test";
const PASSWORD = "Demo-storage-08";
const STORAGE_ERROR = "Хранилище браузера недоступно. Запись не сохранена.";

test("FT-08.07 Local profile storage preserves data across failed writes and reads", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgGlobeQuality", "economy");
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (name, ...args) {
            if (name === "moven-profile" && window.failNextProfileOpen) {
                window.failNextProfileOpen = false;
                throw new DOMException("Test profile open failure", "UnknownError");
            }
            return open.call(this, name, ...args);
        };
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
            const request = put.call(this, value, key);
            if (this.name === "profiles" && this.transaction.db.name === "moven-profile" && key === "local") {
                window.profileWriteAttempts = (window.profileWriteAttempts || 0) + 1;
                if (window.abortNextProfilePut) {
                    window.abortNextProfilePut = false;
                    this.transaction.abort();
                }
            }
            return request;
        };
    }, LOCAL_ORIGIN);

    const accountButton = page.locator("#kg-account-open");
    const account = page.locator("#kg-account-dialog[open]");
    const register = account.locator("button[type=submit]");
    const login = page.locator("#kg-login[open]");
    const signIn = login.locator("button[type=submit]");
    const profile = page.locator("#kg-profile[open]");
    const readProfile = () => page.evaluate(() => window.KGProfileStorage.readStrict());

    async function boot(reload = false) {
        const options = {waitUntil: "domcontentloaded"};
        const response = reload ? await page.reload(options) : await page.goto("/", options);
        expect(response.status()).toBe(200);
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    }

    await boot();
    expect(await readProfile()).toBeUndefined();
    await accountButton.click();
    await account.locator("#kga-name").fill(PROFILE_NAME);
    await account.locator("#kga-email").fill(IDENTIFIER);
    await account.locator("#kga-password").fill(PASSWORD);
    await page.evaluate(() => { window.abortNextProfilePut = true; });
    await register.click();
    await expect(account.locator(".kga-message")).toHaveText(STORAGE_ERROR);
    await expect(account.locator("#kga-name")).toHaveValue(PROFILE_NAME);
    await expect(register).toBeEnabled();
    await expect(profile).toHaveCount(0);
    expect(await readProfile()).toBeUndefined();
    console.log("PASS: An aborted first write leaves storage empty, keeps the registration form, and permits retry");

    await register.click();
    await expect(profile.locator("[data-profile-name]")).toHaveText(PROFILE_NAME);
    const saved = await readProfile();
    expect(saved).toMatchObject({name: PROFILE_NAME, registrationName: PROFILE_NAME, joinedAt: expect.any(Number)});
    expect(await page.evaluate(() => window.profileWriteAttempts)).toBe(2);
    console.log("PASS: Retrying registration creates the profile once and opens the stored profile");

    await boot(true);
    await accountButton.click();
    await account.locator("[data-kga-mode]").click();
    await login.locator("#kg-login-id").fill(IDENTIFIER);
    await login.locator("#kg-login-password").fill(PASSWORD);
    await page.evaluate(() => { window.failNextProfileOpen = true; });
    await signIn.click();
    await expect(login.locator("[data-kg-login-message]")).toHaveText(STORAGE_ERROR);
    await expect(login.locator("#kg-login-id")).toHaveValue(IDENTIFIER);
    await expect(signIn).toBeEnabled();
    await expect(profile).toHaveCount(0);
    expect(await page.evaluate(() => window.profileWriteAttempts || 0)).toBe(0);
    console.log("PASS: A failed storage read leaves the login form ready for retry without attempting to replace the saved profile");

    await signIn.click();
    await expect(profile.locator("[data-profile-name]")).toHaveText(PROFILE_NAME);
    expect(await readProfile()).toEqual(saved);
    expect(await page.evaluate(() => window.profileWriteAttempts || 0)).toBe(0);
    expect(errors).toEqual([]);
    console.log("PASS: A fresh storage connection restores the exact record after reload without another write");
});
