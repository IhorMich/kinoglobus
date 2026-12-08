"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const ADDRESS = "moven-recovery@example.test";
const INVALID_ADDRESS_MESSAGE = "Укажите действительный адрес электронной почты.";

test("FT-08.03 Password recovery form validates email and reports unavailable delivery", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const account = page.locator("#kg-account-dialog[open]");
    const login = page.locator("#kg-login[open]");
    const identifier = login.locator("#kg-login-id");
    const recoveryLink = login.locator("[data-kg-login-recovery]");
    const recovery = page.locator("#kg-recovery[open]");
    const email = recovery.locator("#kg-recovery-email");
    const message = recovery.getByRole("status", {includeHidden: true});
    const sendLink = recovery.locator(".kg-recovery-submit");

    async function openRecovery(loginIdentifier) {
        await expect(login).toBeVisible();
        await identifier.fill(loginIdentifier);
        await recoveryLink.click();
        await expect(login).toHaveCount(0);
        await expect(recovery.getByRole("heading", {name: "Восстановление доступа"})).toBeVisible();
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator("#kg-account-open").click();
    await account.locator("[data-kga-mode]").click();
    await openRecovery(`  ${ADDRESS}  `);
    await expect(email).toHaveValue(ADDRESS);
    await expect(recovery.locator(".kg-recovery-valid")).not.toHaveAttribute("hidden");
    await recovery.getByRole("button", {name: "Назад", exact: true}).click();
    await openRecovery("demo-word");
    await expect(email).toHaveValue("");
    await expect(message).toBeEmpty();
    console.log("PASS: Recovery prefills a valid login email and leaves the field empty for a demo identifier");

    await sendLink.click();
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute("aria-invalid", "true");
    await expect(email).toHaveAttribute("aria-describedby", "kg-recovery-message");
    await expect(message).toHaveText(INVALID_ADDRESS_MESSAGE);
    await email.fill("missing-domain@");
    await expect(email).not.toHaveAttribute("aria-invalid");
    await expect(message).toBeEmpty();
    await sendLink.click();
    await expect(email).toBeFocused();
    await expect(message).toHaveText(INVALID_ADDRESS_MESSAGE);
    console.log("PASS: Empty and malformed addresses show an accessible error and return focus to email");

    await email.fill(ADDRESS);
    await expect(email).not.toHaveAttribute("aria-invalid");
    await expect(message).toBeEmpty();
    await sendLink.click();
    await expect(message).toHaveText("Отправка письма пока недоступна.");
    await expect(email).toHaveValue(ADDRESS);
    await sendLink.click();
    await expect(message).toHaveText("Отправка письма пока недоступна.");
    await expect(page.locator("#kg-recovery-code[open]")).toHaveCount(0);
    console.log("PASS: A valid address and a retry report unavailable email delivery without opening the code screen");

    await recovery.getByRole("button", {name: "Войти", exact: true}).click();
    await expect(recovery).toHaveCount(0);
    await expect(identifier).toHaveValue("");
    await openRecovery("");
    await expect(email).toHaveValue("");
    await expect(message).toBeEmpty();
    await recovery.locator("[data-kg-recovery-register]").click();
    await expect(recovery).toHaveCount(0);
    await expect(account).toBeVisible();
    expect(errors).toEqual([]);
    console.log("PASS: Recovery can return to login and open registration, and reopening clears the previous attempt");
});
