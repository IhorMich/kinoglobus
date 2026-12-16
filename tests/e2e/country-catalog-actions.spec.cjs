const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

test("FT-01.10.5 Catalog country navigation", async ({page, context}) => {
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
        overview: "Catalog navigation fixture",
        score: 7.5,
        watchedAt: "2026-01-01T12:00:00.000Z"
    };

    await installHttpMock(context);

    await page.addInitScript(({origin, fixture}) => {
        if (location.origin !== origin) return;

        localStorage.setItem("tmdbKey",
            JSON.stringify("moven-test-key"));

        localStorage.setItem("watched",
            JSON.stringify([fixture]));

        localStorage.setItem("visited",
            JSON.stringify({ES: 1}));

        localStorage.setItem("lastCC",
            JSON.stringify("ES"));
    }, {origin: LOCAL_ORIGIN, fixture});

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

    const journey = page.locator("#journey");
    const root = journey.locator("#kg-country-app");
    const shell = journey.locator(".kg-in");

    await page.locator(
        'body > nav.kg-bottom-nav [data-view="journey"]'
    ).click();

    await expect(journey).toBeVisible();

    pass("Journey opened through real navigation");

    const opener = root.locator(
        '[data-open-catalog="all"]:visible'
    ).first();

    await expect(opener).toBeVisible();
    await opener.scrollIntoViewIfNeeded();

    const atlasScroll = await shell.evaluate(el => el.scrollTop);

    await opener.click();

    await expect(root).toHaveAttribute("data-page", "catalog");

    pass("Country catalog opened");

    const card = root.locator(
        '[data-catalog-country="ES"]'
    );

    const banner = card.locator(
        '[data-open-country="ES"]'
    );

    await expect(card).toBeVisible();
    await expect(banner).toBeVisible();

    pass("Correct country card and passport link");

    await banner.click();

    await expect(root).toHaveAttribute("data-page", "country");
    await expect(root).toHaveAttribute("data-code", "ES");

    pass("Banner opens correct country passport");

    await root.locator(
        '[data-atlas-back]:visible'
    ).first().click();

    await expect(root).toHaveAttribute("data-page", "catalog");
    await expect(card).toBeVisible();

    pass("Passport back returns to catalog");

    const search = root.locator("#kgc-catalog-search");

    await root.locator("[data-catalog-focus]").click();

    await expect(search).toBeFocused();

    pass("Search button focuses catalog input");

    await search.fill("ES");

    await root.locator(
        '[data-catalog-filter="region"][data-value="Европа"]'
    ).click();

    await root.locator(
        '[data-catalog-filter="status"][data-value="opened"]'
    ).click();

    await root.locator(
        '[data-catalog-filter="view"][data-value="grid"]'
    ).click();

    await expect(card).toBeVisible();

    pass("Combined search, region, status and grid state");

    await banner.scrollIntoViewIfNeeded();

    const catalogScroll = await shell.evaluate(el => el.scrollTop);

    await banner.click();

    await expect(root).toHaveAttribute("data-page", "country");
    await expect(root).toHaveAttribute("data-code", "ES");

    pass("Filtered catalog opens correct passport");

    await root.locator(
        '[data-atlas-back]:visible'
    ).first().click();

    await expect(root).toHaveAttribute("data-page", "catalog");
    await expect(search).toHaveValue("ES");

    pass("Search query restored");

    await expect(root.locator(
        '[data-catalog-filter="region"][data-value="Европа"]'
    )).toHaveAttribute("aria-pressed", "true");

    pass("Region filter restored");

    await expect(root.locator(
        '[data-catalog-filter="status"][data-value="opened"]'
    )).toHaveAttribute("aria-pressed", "true");

    pass("Status filter restored");

    await expect(root.locator(
        '[data-catalog-filter="view"][data-value="grid"]'
    )).toHaveAttribute("aria-pressed", "true");

    await expect(root.locator("#kgc-catalog-feed"))
        .toHaveAttribute("data-view", "grid");

    pass("Grid view restored");

    await expect.poll(async () =>
        Math.abs(
            await shell.evaluate(el => el.scrollTop)
            - catalogScroll
        )
    ).toBeLessThanOrEqual(2);

    pass("Catalog scroll position restored");

    await root.locator("[data-catalog-exit]").click();

    await expect(opener).toBeVisible();
    await expect(opener).toBeFocused();

    pass("Catalog exit returns to atlas and restores focus");

    await expect.poll(async () =>
        Math.abs(
            await shell.evaluate(el => el.scrollTop)
            - atlasScroll
        )
    ).toBeLessThanOrEqual(2);

    pass("Atlas scroll position restored");

    expect(errors).toEqual([]);

    pass("No JavaScript errors");

    expect(checks).toBe(16);

    console.log("CATALOG_NAVIGATION_CHECKS:", checks);
    console.log("PAGE_ERRORS:", errors.length);
    console.log("FT011052: PASS");
});
