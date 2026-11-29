"use strict";

const { test, expect } =
    require("../helpers/playwright-fixture.cjs");

const { installHttpMock } =
    require("../helpers/playwright-http-mock.cjs");

const { API_KEY } =
    require("../helpers/tmdb-http-mock.cjs");

test("MEDIA-01 movie series movie switching",
    async ({ page, context }) => {

    test.setTimeout(90000);

    const errors = [];

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    const control = await installHttpMock(context);

    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem(
                "tmdbKey",
                JSON.stringify(key)
            );
        }
    }, API_KEY);

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response).not.toBeNull();
    expect(response.status()).toBe(200);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, { timeout: 15000 });

    await expect(
        page.locator("html")
    ).not.toHaveClass(/kg-launch-pending/);

    const movieTab = page.locator("#kg-mode-films");
    const seriesTab = page.locator("#kg-mode-series");

    const moviePanel = page.locator("#view-films");
    const seriesPanel = page.locator("#view-series");

    await expect(movieTab).toBeVisible();
    await expect(seriesTab).toBeVisible();

    await expect(movieTab).toBeEnabled();
    await expect(seriesTab).toBeEnabled();

    await expect(movieTab).toHaveAttribute(
        "aria-controls", "view-films"
    );

    await expect(seriesTab).toHaveAttribute(
        "aria-controls", "view-series"
    );

    async function verifyMode(series) {
        const activeTab = series ? seriesTab : movieTab;
        const inactiveTab = series ? movieTab : seriesTab;

        const activePanel = series
            ? seriesPanel : moviePanel;

        const inactivePanel = series
            ? moviePanel : seriesPanel;

        await expect(activeTab).toHaveAttribute(
            "aria-selected", "true"
        );

        await expect(inactiveTab).toHaveAttribute(
            "aria-selected", "false"
        );

        await expect(activeTab).toHaveAttribute(
            "tabindex", "0"
        );

        await expect(inactiveTab).toHaveAttribute(
            "tabindex", "-1"
        );

        await expect(activePanel).toBeVisible();
        await expect(inactivePanel).toBeHidden();

        await expect.poll(async () => {
            return page.evaluate(() => {
                return window.KGSeries.active;
            });
        }).toBe(series);

        console.log(
            "MODE_VERIFIED:",
            series ? "tv" : "movie"
        );
    }

    // Initial movie screen.
    await verifyMode(false);

    await expect(
        moviePanel.locator("#kg-home-editorial")
    ).toBeVisible();

    // Actual user interaction: switch to series.
    await seriesTab.click();

    await verifyMode(true);

    await expect(
        page.locator("html")
    ).toHaveAttribute("data-kg-media", "tv");

    // Return to the movie screen.
    await movieTab.click();

    await verifyMode(false);

    await expect(
        page.locator("html")
    ).toHaveAttribute("data-kg-media", "movie");

    await expect(
        moviePanel.locator("#kg-home-editorial")
    ).toBeVisible();

    await expect(
        moviePanel.locator("#kg-home-releases")
    ).toBeAttached();

    await expect(
        page.locator("#tmdb-key-banner")
    ).toBeHidden();

    expect(
        await page.evaluate(() => {
            return JSON.parse(
                localStorage.getItem("tmdbKey") || "null"
            );
        })
    ).toBe(API_KEY);

    expect(control.getStats().local)
        .toBeGreaterThan(0);

    expect(errors, errors.join("\n")).toEqual([]);

    console.log("MEDIA_SWITCHING: PASS");
});
