const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

test("FT-01.09 Passport and history navigation", async ({page, context}) => {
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


    const navigationErrors = [];

    page.on("pageerror", error => {
        navigationErrors.push(error.message);
    });

    const atlas = journey.locator(
        "#kg-country-app"
    );

    const mapButton = atlas.locator(
        "[data-atlas-scroll-map]"
    );

    const historyButton = atlas.locator(
        "[data-atlas-history]"
    );

    const historyView = journey.locator(
        "#kg-watch-history"
    );

    const passportBack = atlas.locator(
        "[data-atlas-back]:visible"
    );

    const countryButton = atlas.locator(
        '[data-open-country="ES"]:visible'
    ).first();

    await expect(mapButton).toBeVisible();

    for (let attempt = 1; attempt <= 2; attempt++) {

        await expect(countryButton).toBeVisible();
        await countryButton.click();

        await expect(journey).toBeVisible();
        await expect(passportBack.first()).toBeVisible();
        await expect(mapButton).toBeHidden();

        pass("Country passport opened: " + attempt);

        if (attempt === 1) {
            await passportBack.first().click();
        } else {
            await passportBack.last().click();
        }

        await expect(journey).toBeVisible();
        await expect(mapButton).toBeVisible();
        await expect(passportBack).toHaveCount(0);

        pass("Passport back returns to atlas: " + attempt);
    }

    for (let attempt = 1; attempt <= 2; attempt++) {

        await expect(historyButton).toBeVisible();
        await historyButton.click();

        await expect(journey).toBeVisible();
        await expect(historyView).toBeVisible();
        await expect(mapButton).toBeHidden();

        pass("Watch history opened: " + attempt);

        const historyBack = historyView.locator(
            "[data-atlas-close]:visible"
        ).first();

        await expect(historyBack).toBeVisible();
        await historyBack.click();

        await expect(historyView).toBeHidden();
        await expect(journey).toBeVisible();
        await expect(mapButton).toBeVisible();

        pass("History back returns to atlas: " + attempt);
    }

    await atlas.locator(
        "[data-atlas-close]:visible"
    ).last().click();

    await expect(journey).toBeHidden();

    pass("Footer close returns to main screen");

    await page.locator(
        'body > nav.kg-bottom-nav [data-view="journey"]'
    ).click();

    await expect(journey).toBeVisible();
    await expect(mapButton).toBeVisible();
    await expect(historyView).toBeHidden();
    await expect(passportBack).toHaveCount(0);

    pass("Journey reopened without stale subpages");

    expect(navigationErrors).toEqual([]);

    pass("No JavaScript navigation errors");

    expect(errors).toEqual([]);
    pass("No JavaScript errors during full scenario");

    console.log("JOURNEY_NAVIGATION_CHECKS_COMPLETE");
});
