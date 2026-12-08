"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const ADDRESS = "moven-code@example.test";
const SECOND_ADDRESS = "moven-updated@example.test";

test("FT-08.04 Recovery code preview validates input and supports retry and navigation", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const account = page.locator("#kg-account-dialog[open]");
    const login = page.locator("#kg-login[open]");
    const recovery = page.locator("#kg-recovery[open]");
    const email = recovery.locator("#kg-recovery-email");
    const openPreview = recovery.getByRole("button", {name: "Предпросмотр ввода кода"});
    const preview = page.locator("#kg-recovery-code[open]");
    const code = preview.getByRole("textbox", {name: "Четырёхзначный код"});
    const slots = preview.locator(".kg-code-slot");
    const status = preview.getByRole("status");
    const submit = preview.locator("button[type=submit]");

    async function expectEmptyPreview(address) {
        await expect(recovery).toHaveCount(0);
        await expect(preview.getByRole("heading", {name: "Введите кино-код"})).toBeVisible();
        await expect(preview.locator("[data-address]")).toHaveText(address);
        await expect(code).toHaveValue("");
        await expect(code).toBeEditable();
        await expect(code).toHaveAttribute("aria-invalid", "false");
        await expect(status).toHaveText("Осталось цифр: 4");
        await expect(submit).toBeDisabled();
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator("#kg-account-open").click();
    await account.locator("[data-kga-mode]").click();
    await login.locator("[data-kg-login-recovery]").click();
    await openPreview.click();
    await expect(email).toHaveAttribute("aria-invalid", "true");
    await expect(preview).toHaveCount(0);
    await email.fill(ADDRESS);
    await openPreview.click();
    await expectEmptyPreview(ADDRESS);
    console.log("PASS: A valid recovery address opens a fresh code preview with the delivery address");

    await code.fill("1a2?");
    await expect(code).toHaveValue("12");
    await expect(status).toHaveText("Осталось цифр: 2");
    await expect(submit).toBeDisabled();
    await preview.locator('[data-digit="3"]').click();
    await preview.locator("[data-delete]").click();
    await expect(code).toHaveValue("12");
    await preview.locator('[data-digit="0"]').click();
    await preview.locator('[data-digit="4"]').click();
    await preview.locator('[data-digit="5"]').click();
    await expect(code).toHaveValue("1204");
    await expect(slots).toHaveText(["1", "2", "0", "4"]);
    await expect(status).toHaveText("Код введён");
    await expect(submit).toBeEnabled();
    console.log("PASS: Text input filters non-digits, the keypad can edit the code, and four digits enable submission");

    await expect(submit).toHaveAccessibleName("Показать пример ошибки");
    await submit.click();
    await expect(preview.getByRole("heading", {name: "Код недействителен"})).toBeVisible();
    await expect(code).toHaveAttribute("aria-invalid", "true");
    await expect(code).not.toBeEditable();
    await expect(status).toHaveText("Код устарел или введён с опечаткой.");
    await expect(submit).toHaveAccessibleName("Ввести код заново");
    await submit.click();
    await expectEmptyPreview(ADDRESS);
    await expect(slots).toHaveText(["", "", "", ""]);
    console.log("PASS: Preview submission shows a simulated error, and retry resets the form");

    await preview.getByRole("button", {name: "Сменить", exact: true}).click();
    await expect(preview).toHaveCount(0);
    await expect(email).toHaveValue(ADDRESS);
    await email.fill(SECOND_ADDRESS);
    await openPreview.click();
    await expectEmptyPreview(SECOND_ADDRESS);
    await code.fill("8271");
    await submit.click();
    await preview.getByRole("button", {name: "Вернуться ко входу в личный кабинет"}).click();
    await expect(preview).toHaveCount(0);
    await expect(login).toBeVisible();
    expect(errors).toEqual([]);
    console.log("PASS: The preview returns to email for address changes and returns to login from the error screen");
});
