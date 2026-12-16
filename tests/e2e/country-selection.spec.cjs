const {
    test,
    expect
} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock,
    LOCAL_ORIGIN
} = require("../helpers/playwright-http-mock.cjs");

test("FT-01.04 country filter selection and reset", async ({
    page,
    context
}) => {
    test.setTimeout(180000);

    const errors = [];
    let checks = 0;

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    await installHttpMock(context);

    await page.addInitScript(origin => {
        if (location.origin === origin) {
            localStorage.setItem(
                "tmdbKey",
                JSON.stringify("moven-test-key")
            );
        }
    }, LOCAL_ORIGIN);

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);

    const button = page.locator("#country-filter-button");
    const search = page.locator("#country-filter-search");
    const chips = page.locator("#country-filter-chips");
    const summary = page.locator("#country-filter-summary");
    const clear = page.locator("#country-filter-clear");

    async function openFilter() {
        if (await page.locator("#explore-filters:not([open])").count()) {
            await page.locator("#explore-filter-toggle").click();
        }
        if (!(await search.isVisible())) {
            await button.click();
        }

        await expect(search).toBeVisible();
        await expect(chips).toBeVisible();
    }

    async function findCountry(name, code) {
        await openFilter();

        await search.fill(name);

        const country = chips.locator(
            `[data-country-code="${code}"]`
        );

        await expect(country).toBeVisible();
        await expect(country).toHaveText(name);
        await expect(country).toHaveAttribute(
            "data-country-code",
            code
        );

        return country;
    }

    async function verifyCountry(name, code, selected) {
        const country = await findCountry(name, code);

        await expect(country).toHaveAttribute(
            "aria-pressed",
            String(selected)
        );

        return country;
    }

    async function resetFilter() {
        await openFilter();
        await expect(clear).toBeVisible();
        await clear.click();
    }

    await expect(button).toBeHidden();
    await page.locator("#explore-filter-toggle").click();
    await expect(button).toBeVisible();

    const initialSummary = (
        await summary.innerText()
    ).trim();

    expect(initialSummary.length).toBeGreaterThan(0);

    await openFilter();

    pass("Country filter opened");

    let italy = await verifyCountry(
        "Италия", "IT", false
    );

    pass("Italy identity and initial state");

    await italy.click();

    await expect(summary).toHaveText("Выбрано: 1");

    await verifyCountry("Италия", "IT", true);

    pass("Italy selected");

    let france = await verifyCountry(
        "Франция", "FR", false
    );

    pass("France identity and initial state");

    await france.click();

    await expect(summary).toHaveText("Выбрано: 2");

    await verifyCountry("Италия", "IT", true);
    await verifyCountry("Франция", "FR", true);

    pass("Two countries selected simultaneously");

    italy = await verifyCountry(
        "Италия", "IT", true
    );

    await italy.click();

    await expect(summary).toHaveText("Выбрано: 1");

    await verifyCountry("Италия", "IT", false);
    await verifyCountry("Франция", "FR", true);

    pass("Italy deselected; France preserved");

    await resetFilter();

    await expect(summary).toHaveText(initialSummary);

    await verifyCountry("Италия", "IT", false);
    await verifyCountry("Франция", "FR", false);

    pass("Full reset clears both countries");

    france = await verifyCountry(
        "Франция", "FR", false
    );

    await france.click();

    await expect(summary).toHaveText("Выбрано: 1");

    await verifyCountry("Франция", "FR", true);
    await verifyCountry("Италия", "IT", false);

    pass("France selected again after reset");

    await resetFilter();

    await expect(summary).toHaveText(initialSummary);

    await verifyCountry("Италия", "IT", false);
    await verifyCountry("Франция", "FR", false);

    await openFilter();
    await search.fill("");

    await expect(
        chips.locator('[aria-pressed="true"]')
    ).toHaveCount(0);

    pass("Repeated reset leaves no selected countries");

    expect(errors).toEqual([]);

    pass("No page errors");

    expect(checks).toBe(10);

    console.log("FILTER_CHECKS:", checks);
    console.log("PAGE_ERRORS:", errors.length);
    console.log("FT-01.04 FILTER: PASS");
});
