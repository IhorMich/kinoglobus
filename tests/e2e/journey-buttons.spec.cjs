const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

test("FT-01.09 Journey buttons and map controls", async ({page, context}) => {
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

    const mapButton = journey.locator(
        "[data-atlas-scroll-map]"
    );

    const map = journey.locator(".kgc-map");

    const zoomIn = journey.locator(
        '[data-atlas-map-zoom="1"]'
    );

    const zoomOut = journey.locator(
        '[data-atlas-map-zoom="-1"]'
    );

    const scale = journey.locator(
        "[data-atlas-map-scale]"
    );

    await expect(mapButton).toBeVisible();
    await expect(mapButton).toBeEnabled();

    await mapButton.click();
    await expect(map).toBeInViewport();

    pass("Map button scrolls to the map");

    await expect(scale).toHaveText("100%");
    await expect(zoomOut).toBeDisabled();
    await expect(zoomIn).toBeEnabled();

    pass("Initial map scale and button states");

    let previousScale = 100;

    for (let i = 0; i < 10; i++) {
        if (await zoomIn.isDisabled()) break;

        await zoomIn.click();

        const currentScale = parseFloat(
            await scale.innerText()
        );

        expect(currentScale).toBeGreaterThan(previousScale);
        previousScale = currentScale;
    }

    await expect(scale).toHaveText("300%");
    await expect(zoomIn).toBeDisabled();
    await expect(zoomOut).toBeEnabled();

    pass("Zoom in reaches maximum scale");

    for (let i = 0; i < 10; i++) {
        if (await zoomOut.isDisabled()) break;

        await zoomOut.click();

        const currentScale = parseFloat(
            await scale.innerText()
        );

        expect(currentScale).toBeLessThan(previousScale);
        previousScale = currentScale;
    }

    await expect(scale).toHaveText("100%");
    await expect(zoomOut).toBeDisabled();
    await expect(zoomIn).toBeEnabled();

    pass("Zoom out reaches minimum scale");

    const openJourney = page.locator(
        'body > nav.kg-bottom-nav [data-view="journey"]'
    );

    for (let attempt = 1; attempt <= 3; attempt++) {
        const close = journey.locator(
            "[data-atlas-close]:visible"
        ).first();

        await expect(close).toBeVisible();
        await close.click();

        await expect(journey).not.toBeVisible();
        await expect(openJourney).toBeVisible();

        pass("Atlas closed: " + attempt);

        await openJourney.click();

        await expect(journey).toBeVisible();
        await expect(mapButton).toBeVisible();
        await expect(scale).toHaveText("100%");

        pass("Atlas reopened: " + attempt);
    }

    expect(errors).toEqual([]);
    pass("No JavaScript errors during full scenario");

    console.log("JOURNEY_BUTTON_CHECKS_COMPLETE");
});
