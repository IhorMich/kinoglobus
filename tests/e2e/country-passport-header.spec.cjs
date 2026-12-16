"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock} = require("../helpers/playwright-http-mock.cjs");

test("FT-12.09 no. 12 Country passport header keeps only back and title", async ({page,context}, testInfo) => {
    await installHttpMock(context);
    await page.goto("/", {waitUntil:"domcontentloaded"});
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout:15000});

    await page.locator('body > nav.kg-bottom-nav [data-view="journey"]').click();
    const root = page.locator("#kg-country-app");
    await root.locator('[data-open-catalog="all"]:visible').first().click();
    const profile = root.locator(".kgc-catalog-profile");
    await expect(profile).toBeVisible();

    const country = root.locator('[data-catalog-country="IT"] [data-open-country="IT"]').first();
    await root.locator("#kgc-catalog-search").fill("IT");
    await country.click();
    await expect(root).toHaveAttribute("data-code", "IT");
    const header = root.locator("header.kgc-head");
    await expect(header).toContainText("Путешествие");
    await expect(root.locator('[data-country-search="IT"]')).toBeVisible();
    if (process.env.MOVEN_CAPTURE_PASSPORT_HEADER) {
        await header.screenshot({path:testInfo.outputPath("passport-header.png"), animations:"disabled"});
    }

    await expect(header.getByRole("button")).toHaveCount(1);
    await header.getByRole("button", {name:"Назад к каталогу"}).click();
    await expect(root).toHaveAttribute("data-page", "catalog");
    await expect(profile).toBeVisible();

    await page.goto("/#country-IT");
    await expect(root).toHaveAttribute("data-page", "country");
    await expect(root).toHaveAttribute("data-code", "IT");
    await expect(header.getByRole("button")).toHaveCount(1);
    await header.getByRole("button", {name:"Назад к атласу"}).click();
    await expect(root).toHaveAttribute("data-page", "atlas");
});
