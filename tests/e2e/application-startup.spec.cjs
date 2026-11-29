"use strict";

const {
    test,
    expect
} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock
} = require("../helpers/playwright-http-mock.cjs");

const {API_KEY: TEST_KEY} = require("../helpers/tmdb-http-mock.cjs");

async function openApplication(page, context, withKey) {
    const control = await installHttpMock(context);

    const errors = [];

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    if (withKey) {
        await context.addInitScript(key => {
            if (location.origin === "http://127.0.0.1:4173") {
                localStorage.setItem(
                    "tmdbKey",
                    JSON.stringify(key)
                );
            }
        }, TEST_KEY);
    }

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response).not.toBeNull();
    expect(response.status()).toBe(200);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, {
        timeout: 15000
    });

    await expect(
        page.locator("html")
    ).not.toHaveClass(/kg-launch-pending/);

    return {control, errors};
}

test("APP-01 real application startup", async ({
    page,
    context
}) => {
    const {control, errors} =
        await openApplication(page, context, false);

    await expect(
        page.locator(".kg-main-header")
    ).toBeVisible();

    await expect(
        page.locator(".kg-main-content")
    ).toBeVisible();

    await expect(
        page.locator("#roulette-section")
    ).toBeVisible();

    expect(control.getStats().local).toBeGreaterThan(0);

    expect(errors, errors.join("\n")).toEqual([]);
});

test("APP-02 missing key and key persistence", async ({
    page,
    context
}) => {
    const {errors} =
        await openApplication(page, context, false);

    const banner = page.locator("#tmdb-key-banner");

    await expect(banner).toBeVisible();

    await page.locator("#tmdb-key-input").fill(TEST_KEY);

    await page.locator("#tmdb-key-save").click();

    await expect(banner).toBeHidden();

    await expect.poll(async () =>
        page.evaluate(() =>
            JSON.parse(
                localStorage.getItem("tmdbKey") || "null"
            )
        )
    ).toBe(TEST_KEY);

    // Verify persisted storage in a fresh document without
    // interrupting catalogue requests in the original page.
    const reopened = await context.newPage();

    reopened.on("pageerror", error => {
        errors.push(error.message);
    });

    const response = await reopened.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response).not.toBeNull();
    expect(response.status()).toBe(200);

    await expect(
        reopened.locator("#kg-launch-splash")
    ).toHaveCount(0, {
        timeout: 15000
    });

    await expect(
        reopened.locator("html")
    ).not.toHaveClass(/kg-launch-pending/);

    await expect(
        reopened.locator("#tmdb-key-banner")
    ).toBeHidden();

    expect(
        await reopened.evaluate(() =>
            JSON.parse(
                localStorage.getItem("tmdbKey") || "null"
            )
        )
    ).toBe(TEST_KEY);

    expect(errors, errors.join("\n")).toEqual([]);
});

test("APP-03 saved key and main screen controls", async ({
    page,
    context
}) => {
    const {errors} =
        await openApplication(page, context, true);

    await expect(
        page.locator("#tmdb-key-banner")
    ).toBeHidden();

    const controls = [
        "#earth-webgl-canvas",
        "#btn-spin-roulette",
        "#btn-top-one",
        "#btn-oscar-laureate",
        "#btn-mode-surprise",
        "[data-kg-search-open]",
        '[data-path="nastrojki"]',
        "#kg-account-open",
        "#genre-filter-button",
        "#country-filter-button"
    ];

    for (const selector of controls) {
        await expect(
            page.locator(selector),
            selector
        ).toBeVisible();
    }

    for (const selector of [
        "#btn-spin-roulette",
        "#btn-top-one",
        "#btn-oscar-laureate",
        "#btn-mode-surprise"
    ]) {
        await expect(
            page.locator(selector)
        ).toBeEnabled();
    }

    await expect(
        page.locator("#btn-spin-text")
    ).toContainText("Исследовать");

    expect(errors, errors.join("\n")).toEqual([]);
});
