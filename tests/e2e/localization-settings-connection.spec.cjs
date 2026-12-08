"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {API_KEY: key} = require("../helpers/tmdb-http-mock.cjs");

const configuration = /^https:\/\/api\.themoviedb\.org\/3\/configuration(?:\?|$)/;
const copy = {
    ru: {
        loading: "Проверяем соединение…",
        connected: "TMDB ответил успешно — соединение работает.",
        401: "TMDB отклонил ключ. Проверьте его и введите заново.",
        503: "TMDB недоступен, попробуйте ещё раз.",
        network: "Не удалось подключиться к TMDB. Проверьте интернет-соединение и попробуйте ещё раз."
    },
    en: {
        loading: "Testing connection…",
        connected: "Connected to TMDB.",
        401: "TMDB rejected your key. Check it and enter it again.",
        503: "TMDB is unavailable. Try again.",
        network: "Could not connect to TMDB. Check your internet connection and try again."
    }
};

async function openSettings(page, context, locale) {
    await installHttpMock(context);
    await page.addInitScript(({origin, locale, key}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify(key));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, locale, key});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await page.locator('[data-path="nastrojki"]:visible').first().click();
    const settings = page.locator("#settings[open]");
    await expect(settings).toBeVisible();
    return {
        settings,
        check: settings.locator("[data-kgs-check]"),
        message: settings.locator("[data-kgs-message]"),
        readKey: () => page.evaluate(() => JSON.parse(localStorage.getItem("tmdbKey")))
    };
}

for (const [locale, text] of Object.entries(copy)) {
    test(`Settings localize TMDB connection failures and recovery in ${locale}`, async ({page, context}) => {
        const {check, message, readKey} = await openSettings(page, context, locale);

        await check.click();
        await expect(message).toHaveText(text.connected);
        for (const failure of [401, 503, "network"]) {
            let release;
            const pending = new Promise(resolve => { release = resolve; });
            await page.route(configuration, async route => {
                await pending;
                if (failure === "network") await route.abort("failed");
                else await route.fulfill({status: failure, json: {status_message: "Fixture technical message"}});
            }, {times: 1});

            try {
                await check.click();
                await expect(message).toHaveText(text.loading);
                await expect.soft(check).toBeDisabled({timeout: 1000});
            } finally {
                release();
            }

            await expect.soft(message).toHaveText(text[failure], {timeout: 4000});
            expect(await readKey()).toBe(key);
        }

        await check.click();
        await expect(message).toHaveText(text.connected);
        await expect(check).toBeEnabled();
        expect(await readKey()).toBe(key);
    });
}

test("A pending TMDB check does not overwrite the confirmation for a newly saved key", async ({page, context}) => {
    const {settings, check, message, readKey} = await openSettings(page, context, "en");
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route(configuration, async route => {
        await pending;
        await route.fulfill({status: 401, json: {status_message: "Old key rejected"}});
    }, {times: 1});

    const newKey = "replacement-fixture-key";
    try {
        await check.click();
        await expect(message).toHaveText(copy.en.loading);
        await expect(check).toBeDisabled({timeout: 1000});
        await settings.locator("#kgs-token").fill(newKey);
        await settings.locator("[data-kgs-save]").click();
        await expect(message).toHaveText("Key saved. You can now test the connection.");
    } finally {
        release();
    }

    await expect(check).toBeEnabled();
    await expect(message).toHaveText("Key saved. You can now test the connection.");
    expect(await readKey()).toBe(newKey);
});
