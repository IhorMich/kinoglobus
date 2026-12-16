const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

test("FT-01.05 real country passport flags", async ({page, context}) => {
    test.setTimeout(180000);

    const errors = [];
    let checks = 0;

    page.on("pageerror", error => errors.push(error.message));

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    const fixture = {
        id: 990001,
        adult: false,
        title: "FT01 Spain watched fixture",
        original_title: "FT01 Spain watched fixture",
        cc: "ES",
        countries: ["ES"],
        productionCountries: ["ES"],
        year: 2020,
        release_date: "2020-01-01",
        overview: "Dedicated country tap test fixture",
        score: 7.5,
        watchedAt: "2026-01-01T12:00:00.000Z"
    };

    await installHttpMock(context);

    await page.addInitScript(({origin, fixture}) => {
        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.setItem(
            "watched",
            JSON.stringify([fixture])
        );

        localStorage.setItem(
            "visited",
            JSON.stringify({ES: 1})
        );

        localStorage.setItem(
            "lastCC",
            JSON.stringify("ES")
        );
    }, {origin: LOCAL_ORIGIN, fixture});

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

    const journey = page.locator("#journey");

    await page.locator(
        'body > nav.kg-bottom-nav [data-view="journey"]'
    ).click();

    await expect(journey).toBeVisible();

    pass("Journey opened through real navigation");

    async function verifyImage(image, code) {
        await expect(image).toHaveCount(1);
        await expect(image).toBeVisible();

        await expect.poll(() => image.evaluate(img => ({
            loaded: img.complete && img.naturalWidth > 0,
            local: new URL(img.currentSrc).origin === location.origin,
            path: new URL(img.currentSrc).pathname
        }))).toEqual({
            loaded: true,
            local: true,
            path: `/assets/flags/${code.toLowerCase()}.svg`
        });
    }

    const atlasFlag = journey.locator(
        '.kgc-flag-mark[data-flag="ES"] img'
    ).filter({visible: true}).first();

    await verifyImage(atlasFlag, "ES");

    pass("Spain flag loaded in real journey interface");

    await page.evaluate(() => {
        window.KGSelectWatchedCountry("ES");
    });

    const passport = journey.locator(
        '[data-page="country"][data-code="ES"]'
    );

    await expect(passport).toBeVisible();

    pass("Correct country passport opened");

    const pill = passport.locator(
        '.kgc-country-pill[data-open-saved="990001"]'
    );

    await expect(pill).toContainText(fixture.title);

    const pillFlag = pill.locator(
        '.kgc-flag-mark[data-flag="ES"] img'
    );

    await verifyImage(pillFlag, "ES");

    pass("Saved film displays correct local country flag");

    const backdrop = passport.locator(
        '.kgc-flag-backdrop[data-flag="ES"] .kgc-flag-art img'
    ).filter({visible: true}).first();

    await verifyImage(backdrop, "ES");

    pass("Country passport background flag loaded");

    await page.route(
        "**/ft0105-integration-missing.svg",
        route => route.abort()
    );

    await pillFlag.evaluate(img => {
        img.src = "/ft0105-integration-missing.svg";
    });

    await expect(
        pill.locator(".flag-emoji")
    ).toHaveText("🇪🇸");

    await expect(pill.locator("img")).toHaveCount(0);

    pass("Real passport flag fallback works");

    await page.evaluate(() => {
        window.KGSelectWatchedCountry("ES");
    });

    await verifyImage(pillFlag, "ES");

    pass("Passport rerender restores local SVG");

    expect(errors).toEqual([]);

    pass("No page errors");

    expect(checks).toBe(8);

    console.log("INTEGRATION_CHECKS:", checks);
    console.log("PAGE_ERRORS:", errors.length);
    console.log("FT0105_INTEGRATION: PASS");
});
