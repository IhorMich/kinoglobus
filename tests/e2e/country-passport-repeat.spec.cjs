const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

test("FT-03.02 Country passport repeat search", async ({page, context}) => {
    test.setTimeout(180000);

    const errors = [];
    let checks = 0;

    page.on("pageerror", error => errors.push(error.message));

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    await installHttpMock(context);

    await page.emulateMedia({
        reducedMotion: "reduce"
    });

    await page.addInitScript(origin => {
        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );
    }, LOCAL_ORIGIN);

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, {timeout: 30000});

    await page.locator(
        'body > nav.kg-bottom-nav [data-view="journey"]'
    ).click();

    const journey = page.locator("#journey");
    const root = journey.locator("#kg-country-app");

    await expect(journey).toBeVisible();

    pass("Journey opened");

    await root.locator(
        '[data-open-catalog="all"]:visible'
    ).first().click();

    await expect(root).toHaveAttribute(
        "data-page", "catalog"
    );

    pass("Country catalog opened");

    const search = root.locator("#kgc-catalog-search");

    await search.fill("IT");

    await root.locator(
        '[data-catalog-country="IT"] [data-open-country="IT"]'
    ).first().click();

    await expect(root).toHaveAttribute(
        "data-page", "country"
    );

    await expect(root).toHaveAttribute(
        "data-code", "IT"
    );

    pass("Correct Italian passport opened");

    const button = root.locator(
        '[data-country-search="IT"]'
    );

    const result = root.locator(
        "[data-country-search-result]"
    );

    const reel = root.locator(
        "[data-country-search-reel]"
    );

    const status = root.locator(
        "[data-country-search-status]"
    );

    await expect(button).toBeVisible();

    await expect(button).toBeEnabled({
        timeout: 30000
    });

    await expect(result).toBeHidden();

    pass("Search initially available without stale result");

    const titles = [];

    for (let attempt = 1; attempt <= 2; attempt++) {
        await button.click();

        await expect(result).toBeVisible({
            timeout: 45000
        });

        await expect(reel).toBeVisible();
        await expect(status).toBeHidden();

        const title = (
            await reel.locator(
                ".kgc-search-reel-head b"
            ).textContent()
        ).trim();

        expect(title.length).toBeGreaterThan(0);
        expect(title).not.toBe("Ищем фильм…");

        await expect(result).toContainText(title);

        titles.push(title);

        console.log("FOUND_FILM:", title);

        pass("Film result revealed: " + attempt);

        await expect(button).toBeEnabled();

        await expect(button).not.toHaveAttribute(
            "aria-busy", "true"
        );

        pass("Search button unlocked: " + attempt);

        await result.locator(
            '[data-act="close-film"]'
        ).click();

        await expect(result).toBeHidden();
        await expect(result).toBeEmpty();
        await expect(button).toBeFocused();

        pass("Result closed and focus restored: " + attempt);

        await expect(root).toHaveAttribute(
            "data-code", "IT"
        );

        pass("Country preserved: " + attempt);
    }

    expect(titles).toHaveLength(2);
    expect(new Set(titles).size).toBe(2);

    pass("Repeat search returns a different film");

    console.log("SEARCH_TITLES:", JSON.stringify(titles));

    await root.locator(
        "[data-atlas-back]:visible"
    ).first().click();

    await expect(root).toHaveAttribute(
        "data-page", "catalog"
    );

    await expect(search).toHaveValue("IT");

    pass("Return to catalog preserves country query");

    expect(errors).toEqual([]);

    pass("No JavaScript errors");

    expect(checks).toBe(15);

    console.log("PASSPORT_SEARCH_CHECKS:", checks);
    console.log("PAGE_ERRORS:", errors.length);
    console.log("FT03029: PASS");
});
