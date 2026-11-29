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

test("HOME-01 responsive main screen layout", async ({
    page,
    context
}, testInfo) => {
    test.setTimeout(60000);

    await installHttpMock(context);

    const errors = [];

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem(
                "tmdbKey",
                JSON.stringify(key)
            );
        }
    }, API_KEY);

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

    const metrics = await page.evaluate(() => {
        const root = document.documentElement;

        function rect(selector) {
            const node = document.querySelector(selector);

            if (!node) return null;

            const r = node.getBoundingClientRect();

            return {
                x: r.x,
                y: r.y,
                right: r.right,
                bottom: r.bottom,
                width: r.width,
                height: r.height
            };
        }

        return {
            viewportWidth: root.clientWidth,
            viewportHeight: root.clientHeight,
            documentWidth: root.scrollWidth,
            bodyWidth: document.body.scrollWidth,
            header: rect(".kg-main-header"),
            main: rect(".kg-main-content"),
            controls: [
                "[data-kg-search-open]",
                '[data-path="nastrojki"]',
                "#kg-account-open"
            ].map(selector => ({
                selector,
                rect: rect(selector)
            }))
        };
    });

    console.log(
        "HOME_LAYOUT:",
        JSON.stringify({
            project: testInfo.project.name,
            ...metrics
        })
    );

    const tolerance = 2;

    expect(
        metrics.documentWidth,
        "Document horizontal overflow"
    ).toBeLessThanOrEqual(
        metrics.viewportWidth + tolerance
    );

    expect(
        metrics.bodyWidth,
        "Body horizontal overflow"
    ).toBeLessThanOrEqual(
        metrics.viewportWidth + tolerance
    );

    for (const name of ["header", "main"]) {
        const r = metrics[name];

        expect(r, name).not.toBeNull();
        expect(r.width, name).toBeGreaterThan(0);
        expect(r.height, name).toBeGreaterThan(0);

        expect(r.x, name).toBeGreaterThanOrEqual(
            -tolerance
        );

        expect(r.right, name).toBeLessThanOrEqual(
            metrics.viewportWidth + tolerance
        );
    }

    for (const item of metrics.controls) {
        const r = item.rect;

        expect(r, item.selector).not.toBeNull();
        expect(r.width).toBeGreaterThan(0);
        expect(r.height).toBeGreaterThan(0);

        expect(r.x).toBeGreaterThanOrEqual(
            -tolerance
        );

        expect(r.right).toBeLessThanOrEqual(
            metrics.viewportWidth + tolerance
        );

        expect(r.y).toBeGreaterThanOrEqual(
            -tolerance
        );

        expect(r.bottom).toBeLessThanOrEqual(
            metrics.viewportHeight + tolerance
        );
    }

    for (let i = 0; i < metrics.controls.length; i++) {
        for (
            let j = i + 1;
            j < metrics.controls.length;
            j++
        ) {
            const a = metrics.controls[i];
            const b = metrics.controls[j];

            const overlapX =
                Math.min(a.rect.right, b.rect.right) -
                Math.max(a.rect.x, b.rect.x);

            const overlapY =
                Math.min(a.rect.bottom, b.rect.bottom) -
                Math.max(a.rect.y, b.rect.y);

            expect(
                overlapX > tolerance &&
                overlapY > tolerance,
                `${a.selector} overlaps ${b.selector}`
            ).toBe(false);
        }
    }

    const controls = [
        "[data-kg-search-open]",
        '[data-path="nastrojki"]',
        "#kg-account-open",
        "#btn-spin-roulette",
        "#btn-top-one",
        "#btn-oscar-laureate",
        "#btn-mode-surprise",
        "#genre-filter-button",
        "#country-filter-button"
    ];

    for (const selector of controls) {
        const control = page.locator(selector);

        await control.scrollIntoViewIfNeeded();

        // Verify actionability without activating the control.
        await control.click({
            trial: true,
            timeout: 5000
        });

        console.log("CONTROL_ACTIONABLE:", selector);
    }

    const finalWidth = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth
    }));

    expect(finalWidth.document).toBeLessThanOrEqual(
        finalWidth.viewport + tolerance
    );

    expect(errors, errors.join("\n")).toEqual([]);
});
