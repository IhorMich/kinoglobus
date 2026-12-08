"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const PROFILE = {
    name: "MOVEN Original",
    registrationName: "MOVEN Original",
    handle: "@original",
    country: "PL",
    city: "Варшава",
    status: "На фестивале",
    bio: "Заметки о кино",
    joinedAt: 1760000000000,
};
const UPDATED = {
    name: "MOVEN Updated",
    handle: "@moven_new",
    country: "FR",
    city: "Париж",
    status: "На показе",
    bio: "Новые заметки о кино",
};
const AVATAR = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwTjsDAAI1AWaKkkQyAAAAAElFTkSuQmCC",
    "base64"
);
const AVATAR_URL = `data:image/png;base64,${AVATAR.toString("base64")}`;

test("FT-08.06 Profile editor validates, discards drafts, and retries an aborted save", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgGlobeQuality", "economy");
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
            const request = put.call(this, value, key);
            if (window.abortNextProfileWrite && this.transaction.db.name === "moven-profile" && this.name === "profiles" && key === "local") {
                window.abortNextProfileWrite = false;
                this.transaction.abort();
            }
            return request;
        };
    }, LOCAL_ORIGIN);

    const account = page.locator("#kg-account-dialog[open]");
    const login = page.locator("#kg-login[open]");
    const profile = page.locator("#kg-profile[open]");
    const settings = page.locator("#kg-profile-settings[open]");
    const editor = page.locator("#kg-profile-editor[open]");
    const discardDialog = page.locator("#kg-edit-sheet[open]");
    const name = editor.locator("#kg-edit-name");
    const handle = editor.locator("#kg-edit-handle");
    const city = editor.locator("#kg-edit-city");
    const country = editor.locator("#kg-edit-country");
    const status = editor.locator("#kg-edit-status");
    const bio = editor.locator("#kg-edit-bio");
    const save = editor.locator("#saveChangesBtn");
    const cancel = editor.locator("#topCancelBtn");
    const toast = editor.locator(".kg-edit-toast[data-show] strong");
    const readProfile = () => page.evaluate(() => window.KGProfileStorage.readStrict());

    async function signIn() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.locator("#kg-account-open").click();
        await account.locator("[data-kga-mode]").click();
        await login.locator("#kg-login-id").fill("moven-edit@example.test");
        await login.locator("#kg-login-password").fill("Demo-password-08");
        await login.locator("button[type=submit]").click();
        await expect(profile).toBeVisible();
    }

    async function openEditor() {
        await settings.locator('[data-ps-route="edit"]').click();
        await expect(editor.getByRole("heading", {name: "Редактировать профиль"})).toBeVisible();
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await page.evaluate(profile => window.KGProfileStorage.write(profile), PROFILE);
    await signIn();
    await profile.locator("[data-profile-edit]").click();
    await openEditor();
    await expect(name).toHaveValue(PROFILE.name);
    await expect(handle).toHaveValue("original");
    await name.fill("   ");
    await save.click();
    await expect(name).toHaveValue("");
    expect(await name.evaluate(field => field.validity.valueMissing)).toBe(true);
    await name.fill(PROFILE.name);
    await handle.fill("invalid handle!");
    await save.click();
    expect(await handle.evaluate(field => field.validity.customError)).toBe(true);
    expect(await readProfile()).toEqual(PROFILE);
    console.log("PASS: The editor loads saved data and rejects a blank name or invalid nickname without changing the saved record");

    await handle.fill("original");
    await city.fill("Несохранённый город");
    await cancel.click();
    await expect(discardDialog.getByRole("heading", {name: "Несохранённые изменения"})).toBeVisible();
    await discardDialog.getByRole("button", {name: /Продолжить редактирование/}).click();
    await expect(discardDialog).toHaveCount(0);
    await expect(city).toHaveValue("Несохранённый город");
    await cancel.click();
    await discardDialog.locator('[data-discard="exit"]').click();
    await expect(editor).toHaveCount(0);
    expect(await readProfile()).toEqual(PROFILE);
    await openEditor();
    await expect(city).toHaveValue(PROFILE.city);
    console.log("PASS: Continuing preserves the draft and discarding restores the saved fields when the editor reopens");

    await name.fill(`  ${UPDATED.name}  `);
    await handle.fill("moven_new");
    await country.selectOption(UPDATED.country);
    await city.fill(`  ${UPDATED.city}  `);
    await status.fill(UPDATED.status);
    await bio.fill(UPDATED.bio);
    const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        editor.locator('button[data-media="avatar"]').click(),
    ]);
    await chooser.setFiles({name: "profile.png", mimeType: "image/png", buffer: AVATAR});
    await expect(editor.locator("[data-avatar]")).toHaveAttribute("src", AVATAR_URL);

    await page.evaluate(() => { window.abortNextProfileWrite = true; });
    await save.click();
    await expect(toast).toHaveText("Изменения не сохранены");
    await expect(save).toBeEnabled();
    await expect(city).toHaveValue(`  ${UPDATED.city}  `);
    await expect(editor.locator("[data-avatar]")).toHaveAttribute("src", AVATAR_URL);
    expect(await readProfile()).toEqual(PROFILE);
    console.log("PASS: An aborted IndexedDB write leaves the saved profile intact and keeps the text and avatar draft for retry");

    await save.click();
    await expect(toast).toHaveText("Профиль обновлён");
    await expect(save).toBeEnabled();
    await cancel.click();
    await expect(editor).toHaveCount(0);
    await settings.locator("[data-ps-back]").click();
    await expect(profile.locator("[data-profile-name]")).toHaveText(UPDATED.name);
    await expect(profile.locator("[data-profile-caption]")).toHaveText(UPDATED.handle);
    await expect(profile.locator("[data-profile-city]")).toHaveText("🇫🇷 Франция, Париж");
    await expect(profile.locator("[data-profile-user-status]")).toHaveText(UPDATED.status);
    await expect(profile.locator("[data-profile-avatar]")).toHaveAttribute("src", AVATAR_URL);
    const saved = await readProfile();
    expect(saved).toMatchObject({...PROFILE, ...UPDATED, avatar: AVATAR_URL});

    await page.reload({waitUntil: "domcontentloaded"});
    await signIn();
    await expect(profile.locator("[data-profile-name]")).toHaveText(UPDATED.name);
    await expect(profile.locator("[data-profile-avatar]")).toHaveAttribute("src", AVATAR_URL);
    expect(await readProfile()).toEqual(saved);
    expect(errors).toEqual([]);
    console.log("PASS: Retrying saves the trimmed fields and avatar, updates the dashboard, and persists after reload");
});
