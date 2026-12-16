"use strict";

const {
    test,
    expect
} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock
} = require("../helpers/playwright-http-mock.cjs");

const {
    API_KEY
} = require("../helpers/tmdb-http-mock.cjs");

test("QA-02 HOME header visual regression", async ({
    page,
    context
}, testInfo) => {
    test.setTimeout(60000);

    await installHttpMock(context);

    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem(
                "tmdbKey",
                JSON.stringify(key)
            );
        }
    }, API_KEY);

    await page.emulateMedia({
        reducedMotion: "reduce"
    });

    await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, {
        timeout: 15000
    });

    await expect(
        page.locator("html")
    ).not.toHaveClass(/kg-launch-pending/);

    await page.evaluate(async () => {
        if (document.fonts) {
            await document.fonts.ready;
        }
    });

    const header = page.locator(".kg-main-header");

    await expect(header).toBeVisible();

    await expect(
        page.locator("[data-kg-search-open]")
    ).toBeVisible();

    await expect(
        page.locator('[data-path="nastrojki"]')
    ).toBeVisible();

    await expect(
        page.locator("#kg-account-open")
    ).toBeVisible();


    // Isolate only the animated background during capture.
    // The production stylesheet and snapshot tolerance stay intact.
    const fs = require("node:fs");
    const path = require("node:path");

    const screenshotStylePath = testInfo.outputPath(
        "header-screenshot.css"
    );

    fs.mkdirSync(
        path.dirname(screenshotStylePath),
        { recursive: true }
    );

    fs.writeFileSync(
        screenshotStylePath,
        `.kg-main-header {
            background: rgb(9, 13, 24) !important;
        }`
    );

    await expect(header).toHaveScreenshot(
        "home-header.png",
        {
            animations: "disabled",
            caret: "hide",
            scale: "css",

            stylePath: screenshotStylePath,
            threshold: 0.1,
            maxDiffPixels: 0,
            timeout: 15000
        }
    );

    console.log(
        "VISUAL_PASS:",
        testInfo.project.name
    );
});
