"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const {registeredLanguages} = require("../helpers/interface-locale-contract.cjs");

const LOCALES = {
    ru: {
        settings: "Настройки",
        back: "Назад",
        section: "Язык и региональные стандарты",
        regionNote: "Регион для блока «Где смотреть»: Польша.",
    },
    en: {
        settings: "Settings",
        back: "Back",
        section: "Language and region",
        regionNote: "Region used for Where to watch: Poland.",
    },
};

test("FT-09.03 Interface language switches between supported locales and falls back for an unknown preference", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgGlobeQuality", "economy");
        if (localStorage.getItem("kgFilmLanguage") === null) {
            localStorage.setItem("kgFilmLanguage", JSON.stringify("original"));
        }
        if (localStorage.getItem("kgTrailerSubtitles") === null) {
            localStorage.setItem("kgTrailerSubtitles", JSON.stringify("off"));
        }
    }, LOCAL_ORIGIN);

    const root = page.locator("html");
    const settings = page.locator("#settings[open]");
    const opener = page.locator('[data-path="nastrojki"]').filter({visible: true});
    const language = settings.locator("#kgs-language");
    const region = settings.locator("#kgs-watch-region");
    const regionNote = settings.locator("#kgs-watch-region-note");
    const readLanguage = () => page.evaluate(() => JSON.parse(localStorage.getItem("kgInterfaceLanguage")));

    async function openSettings(locale) {
        const labels = LOCALES[locale];
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await expect(root).toHaveAttribute("lang", locale);
        await expect(opener).toHaveAccessibleName(labels.settings);
        await opener.click();
        await expect(settings).toHaveAccessibleName(labels.settings);
        await expect(settings.locator("[data-kgs-close]")).toHaveAccessibleName(labels.back);
        await expect(settings.getByRole("heading", {name: labels.section})).toBeVisible();
        await expect(language).toHaveValue(locale);
        await expect(language.locator("option")).toHaveText(Object.values(registeredLanguages));
        await expect(settings.locator("#kgs-film-language")).toHaveValue("original");
        await expect(settings.locator("#kgs-trailer-subtitles")).toHaveValue("off");
    }

    async function switchTo(locale) {
        await Promise.all([page.waitForEvent("domcontentloaded"), language.selectOption(locale)]);
        await openSettings(locale);
        expect(await readLanguage()).toBe(locale);
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openSettings("ru");
    expect(await readLanguage()).toBeNull();
    await region.selectOption("PL");
    await expect(regionNote).toHaveText(LOCALES.ru.regionNote);
    console.log("PASS: A new browser profile defaults to Russian and the selector lists both languages by their native names");

    await switchTo("en");
    await expect(region).toHaveValue("PL");
    await expect(regionNote).toHaveText(LOCALES.en.regionNote);
    console.log("PASS: Switching to English updates the document, accessible labels, and dynamic region text while retaining media preferences");

    expect((await page.reload({waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openSettings("en");
    await expect(regionNote).toHaveText(LOCALES.en.regionNote);
    await switchTo("ru");
    await expect(region).toHaveValue("PL");
    await expect(regionNote).toHaveText(LOCALES.ru.regionNote);
    console.log("PASS: English survives an independent reload and switching back restores the Russian interface");

    await page.evaluate(() => localStorage.setItem("kgInterfaceLanguage", JSON.stringify("unsupported-test-locale")));
    expect((await page.reload({waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openSettings("ru");
    await expect(regionNote).toHaveText(LOCALES.ru.regionNote);
    await switchTo("en");
    await expect(regionNote).toHaveText(LOCALES.en.regionNote);
    expect(errors).toEqual([]);
    console.log("PASS: An unsupported stored locale falls back to Russian and a supported language can be selected again");
});
