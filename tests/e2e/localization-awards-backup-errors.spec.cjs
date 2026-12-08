"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const locales = {
    ru: {
        network: "Ошибка соединения с TMDB. Проверьте интернет и повторите поиск.",
        rejected: "Ключ не подошёл. Проверьте его и введите заново.",
        empty: "Список лауреатов не содержит фильмов с датой выхода.",
        invalidFile: "Не удалось прочитать резервную копию. Не удалось прочитать JSON-файл",
        previewFailure: "Не удалось проверить резервную копию. Попробуйте ещё раз.",
        ready: "Резервная копия успешно проверена."
    },
    en: {
        network: "Could not connect to TMDB. Check your internet connection and search again.",
        rejected: "Your TMDB key was rejected. Check it and enter it again.",
        empty: "The winners list has no films with a release date.",
        invalidFile: "Could not read the backup. Could not read the JSON file",
        previewFailure: "Could not validate the backup. Try again.",
        ready: "The backup passed validation."
    }
};

async function boot(page, context, locale) {
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(({origin, locale}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, locale});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    return errors;
}

for (const [locale, text] of Object.entries(locales)) {
    test(`Oscars catalogue localizes loading errors and retries in ${locale}`, async ({page, context}) => {
        const errors = await boot(page, context, locale);
        let state = "network";
        const requests = [];
        const film = {id: 982563, title: "Award Fixture", original_title: "Award Fixture",
            adult: false, media_type: "movie", release_date: "1980-01-01"};
        await page.route(/https:\/\/api\.themoviedb\.org\/3\/movie\/(?:581734|776503|545611|872585|1064213|1054867)(?:\?|$)/,
            route => route.fulfill({status: 404, json: {status_message: "Fixture has no recent films"}}));
        await page.route(/https:\/\/api\.themoviedb\.org\/3\/list\/101353(?:\?|$)/, route => {
            requests.push(state);
            if (state === "network") return route.abort("failed");
            if (state === "rejected") return route.fulfill({status: 401, json: {status_message: "Fixture technical details"}});
            return route.fulfill({json: {page: 1, total_pages: 1, items: state === "empty" ? [] : [film]}});
        });

        await page.locator('[data-view="collections"]:visible').first().click();
        await page.locator('[data-collection-route="oscar"]:visible').click();
        const root = page.locator("#view-oscar");
        const message = root.locator("#oscar-error");
        const retry = root.locator("#oscar-retry");
        await expect.soft(message).toHaveText(text.network, {timeout: 4000});
        for (const next of ["rejected", "empty"]) {
            state = next;
            await retry.click();
            await expect.soft(message).toHaveText(text[next], {timeout: 4000});
        }

        state = "ready";
        await retry.click();
        await expect(root.locator("#oscar-list [data-oscar-open]")).toHaveCount(1);
        await expect(message).toBeHidden();
        await expect(retry).toBeHidden();
        expect(requests).toEqual(["network", "rejected", "empty", "ready"]);
        expect(errors).toEqual([]);
    });

    test(`Backup import preserves validation details and localizes storage failures in ${locale}`, async ({page, context}) => {
        const errors = await boot(page, context, locale);
        const snapshot = () => page.evaluate(() => window.KGBackupStorage.create());
        await page.evaluate(async () => {
            const profile = {name: "Backup Fixture", handle: "@backup_fixture", privatePage: true, joinedAt: 1760000000000};
            await window.KGProfileStorage.write(profile);
            window.KGOpenProfileSettings(profile, {});
        });
        await page.locator('#kg-profile-settings [data-ps-route="export"]').click();
        const dialog = page.locator('[data-profile-settings-page="export"][open]');
        const feedback = dialog.getByRole("status");
        const preview = dialog.locator("[data-bk-preview]");
        const continueButton = dialog.locator("[data-bk-continue]");
        const initial = await snapshot();

        async function selectFile(content) {
            const [chooser] = await Promise.all([
                page.waitForEvent("filechooser"), dialog.locator("[data-bk-import]").click()
            ]);
            await chooser.setFiles({name: "fixture.json", mimeType: "application/json", buffer: Buffer.from(content)});
        }

        await selectFile("{not json");
        await expect(feedback).toHaveText(text.invalidFile);
        await expect(preview).toBeHidden();
        await expect(continueButton).toBeDisabled();

        await page.evaluate(() => {
            const get = IDBObjectStore.prototype.get;
            IDBObjectStore.prototype.get = function (key) {
                if (this.transaction.db.name === "moven-profile" && this.name === "profiles" && key === "local") {
                    IDBObjectStore.prototype.get = get;
                    throw new DOMException("Fixture storage technical details", "InvalidStateError");
                }
                return get.call(this, key);
            };
        });
        await selectFile(JSON.stringify(initial));
        await expect.soft(feedback).toHaveText(text.previewFailure, {timeout: 4000});
        await expect(preview).toBeHidden();
        await expect(continueButton).toBeDisabled();

        await selectFile(JSON.stringify(initial));
        await expect(feedback).toContainText(text.ready);
        await expect(preview).toBeVisible();
        await expect(continueButton).toBeEnabled();
        const after = await snapshot();
        expect(after.profile).toEqual(initial.profile);
        expect(after.localData).toEqual(initial.localData);
        expect(errors).toEqual([]);
    });
}
