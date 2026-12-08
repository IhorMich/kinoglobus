"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {
    defaultLocale, registeredLanguages, smokeCopy, expectedCopy
} = require("../helpers/interface-locale-contract.cjs");

for (const locale of Object.keys(registeredLanguages)) {
    test(`FT-09.04.10 Interface smoke test for registered language ${locale}`, async ({page, context}) => {
        test.setTimeout(90000);
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await installHttpMock(context);
        await page.emulateMedia({reducedMotion: "reduce"});
        await page.addInitScript(origin => {
            if (location.origin !== origin) return;
            localStorage.setItem("kgGlobeQuality", "economy");
            localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        }, LOCAL_ORIGIN);

        const copy = (key, values) => expectedCopy(locale, smokeCopy[key], values);
        const settings = page.locator("#settings[open]");
        const language = settings.locator("#kgs-language");
        const region = settings.locator("#kgs-watch-region");
        const opener = page.locator('[data-path="nastrojki"]').filter({visible: true});

        async function waitForApp(languageCode) {
            await expect(page.locator("#kg-mode-films")).toBeAttached();
            await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
            await expect(page.locator("html")).toHaveAttribute("lang", languageCode);
        }

        expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
        await waitForApp(defaultLocale);

        await opener.click();
        await expect(language).toHaveValue(defaultLocale);
        const options = await language.locator("option").evaluateAll(items =>
            items.map(option => [option.value, option.textContent])
        );
        expect(options).toEqual(Object.entries(registeredLanguages));
        await region.selectOption("PL");

        if (locale !== defaultLocale) {
            await Promise.all([
                page.waitForEvent("domcontentloaded"),
                language.selectOption(locale)
            ]);
            await waitForApp(locale);
            await opener.click();
        }

        await expect(settings).toHaveAccessibleName(copy("settings"));
        await expect(language).toHaveValue(locale);
        await expect(region).toHaveValue("PL");
        await expect(settings.getByRole("heading", {name: copy("language"), exact: true})).toBeVisible();
        const country = new Intl.DisplayNames(locale, {type: "region"}).of("PL");
        await expect(settings.locator("#kgs-watch-region-note")).toHaveText(copy("regionNote", {region: country}));
        await expect(settings.locator("[data-kgs-close]")).toHaveAccessibleName(copy("back"));

        expect((await page.reload({waitUntil: "domcontentloaded"})).status()).toBe(200);
        await waitForApp(locale);
        await expect(page.locator("#view-films").getByRole("heading", {name: copy("home"), exact: true})).toBeVisible();
        const nav = page.locator("body > nav.kg-bottom-nav");
        const collections = nav.locator('[data-view="collections"]');
        await expect(collections).toHaveAccessibleName(copy("collections"));
        await collections.click();
        await expect(page.locator("#view-collections").getByRole("heading", {
            name: copy("movieCollections"), exact: true
        })).toBeVisible();

        await nav.locator('[data-view="home"]').click();
        const tvTab = page.getByRole("tab", {name: copy("tvTab"), exact: true});
        await tvTab.click();
        await expect(page.locator("#kg-series-hub").getByRole("heading", {name: copy("tvHome"), exact: true})).toBeVisible();
        await collections.click();
        await expect(page.locator("#view-series-collections").getByRole("heading", {
            name: copy("tvCollections"), exact: true
        })).toBeVisible();

        await page.locator("[data-kg-search-open]:visible").first().click();
        const search = page.getByRole("dialog", {name: copy("search"), exact: true});
        await expect(search.getByRole("searchbox", {name: copy("search"), exact: true})).toBeVisible();
        await search.getByRole("button", {name: copy("closeSearch"), exact: true}).click();
        await expect(search).toHaveCount(0);
        expect(errors).toEqual([]);
    });
}
