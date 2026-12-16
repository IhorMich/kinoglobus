const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

test("FT-01.10 Country catalog controls and navigation", async ({page, context}) => {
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
        score: 7.5,
        watchedAt: "2026-01-01T12:00:00.000Z"
    };

    await installHttpMock(context);

    await page.addInitScript(({origin, fixture}) => {
        if (location.origin !== origin) return;

        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("watched", JSON.stringify([fixture]));
        localStorage.setItem("visited", JSON.stringify({ES: 1}));
        localStorage.setItem("lastCC", JSON.stringify("ES"));
        localStorage.setItem("kgBookmarks", JSON.stringify([]));

    }, {origin: LOCAL_ORIGIN, fixture});

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

    const openJourney = page.locator(
        'body > nav.kg-bottom-nav [data-view="journey"]'
    );

    const journey = page.locator("#journey");
    const root = journey.locator("#kg-country-app");
    const cards = root.locator("[data-catalog-country]");
    const feed = root.locator("#kgc-catalog-feed");
    const search = root.locator("#kgc-catalog-search");

    const filter = (field, value) => root.locator(
        `[data-catalog-filter="${field}"][data-value="${value}"]`
    );

    const country = code => root.locator(
        `[data-catalog-country="${code}"]`
    );

    const codes = () => cards.evaluateAll(
        nodes => nodes.map(node => node.dataset.catalogCountry)
    );

    async function select(field, value) {
        const button = filter(field, value);

        await button.click();
        await expect(button).toHaveAttribute("aria-pressed", "true");

        await expect(root.locator(
            `[data-catalog-filter="${field}"][aria-pressed="true"]`
        )).toHaveCount(1);
    }

    await openJourney.click();
    await expect(journey).toBeVisible();

    await root.locator(
        '.kgc-catalog-link[data-open-catalog="all"]'
    ).click();

    await expect(root).toHaveAttribute("data-page", "catalog");
    await expect(root.locator("h1")).toHaveText("Каталог стран");

    pass("Catalog opened through real atlas button");

    const allCodes = await codes();
    const total = allCodes.length;

    const sourceCountries = ["US","GB","FR","DE","IT","ES","JP","KR","CN","HK","TW","IN","RU","CA","AU","MX","BR","AR","CL","CO","PE","CU","SE","DK","NO","FI","IS","PL","CZ","HU","RO","BG","RS","GR","TR","IR","IL","LB","EG","MA","NG","ZA","TH","VN","ID","PH","MY","SG","PK","KZ","UA","GE","AM","NL","BE","AT","CH","PT","IE","NZ","UY","VE","EC","BO","PY","CR","DO","LV","LT","EE","SK","SI","HR","BA","MK","AL","BY","MD","AZ","UZ","IQ","JO","SA","AE","TN","DZ","SN","KE","GH","ET","BF","ML","CI","BD","LK","NP","MN","KH","MM","LU"];

    expect(total).toBe(sourceCountries.length);
    expect(new Set(allCodes).size).toBe(total);

    expect(allCodes.slice().sort()).toEqual(
        sourceCountries.slice().sort()
    );

    pass("Exact catalog inventory: " + total);

    for (const code of ["SU", "YU", "CS", "DD"]) {
        expect(allCodes).not.toContain(code);
    }

    pass("Current catalog historical-country boundary");

    const invalidCards = await cards.evaluateAll(nodes =>
        nodes.filter(node =>
            !node.querySelector(".kgc-catalog-country h2")?.textContent.trim() ||
            node.querySelector("[data-open-country]")?.dataset.openCountry !==
                node.dataset.catalogCountry
        ).map(node => node.dataset.catalogCountry)
    );

    expect(invalidCards).toEqual([]);

    pass("Country names and passport route identities");

    const progress = root.locator(".kgc-catalog-progress");

    await expect(progress).toHaveAttribute("aria-valuenow", "1");
    await expect(progress).toHaveAttribute("aria-valuemax", String(total));

    pass("Travel progress counters");

    await expect(country("ES").locator(
        ".kgc-catalog-badge.open"
    )).toHaveCount(1);

    await expect(country("ES").locator(
        '[data-open-saved="990001"]'
    )).toBeVisible();

    pass("Watched country and latest film");

    await select("status", "opened");
    await expect(cards).toHaveCount(1);
    expect(await codes()).toEqual(["ES"]);

    pass("Opened countries filter");

    await select("status", "unopened");
    await expect(cards).toHaveCount(total - 1);
    await expect(country("ES")).toHaveCount(0);

    pass("Unexplored countries filter");

    await select("status", "all");
    await expect(cards).toHaveCount(total);

    pass("All countries filter restored");

    const regionCodes = [];

    for (const [region, anchor] of [
        ["Европа", "IT"],
        ["Азия", "JP"],
        ["Америка", "US"],
        ["Африка", "EG"],
        ["Океания", "AU"]
    ]) {
        await select("region", region);
        await expect(country(anchor)).toHaveCount(1);

        const current = await codes();

        expect(current.length).toBeGreaterThan(0);
        expect(current.length).toBeLessThan(total);

        regionCodes.push(...current);

        pass("Region filter: " + region);
    }

    expect(regionCodes.slice().sort()).toEqual(
        allCodes.slice().sort()
    );

    pass("All regions partition catalog without duplicates");

    await select("region", "all");
    await expect(cards).toHaveCount(total);

    await select("region", "Азия");
    await select("status", "opened");

    await expect(cards).toHaveCount(0);
    await expect(root.locator(".kgc-catalog-empty")).toBeVisible();

    pass("Combined filters and empty state");

    await root.locator("[data-catalog-reset]").click();

    await expect(cards).toHaveCount(total);
    await expect(filter("status", "all")).toHaveAttribute("aria-pressed", "true");
    await expect(filter("region", "all")).toHaveAttribute("aria-pressed", "true");
    await expect(search).toHaveValue("");

    pass("Reset filters restores full catalog");

    await root.locator("[data-catalog-focus]").click();
    await expect(search).toBeFocused();

    pass("Search button focuses input");

    for (const query of ["Италия", "Italy", "IT"]) {
        await search.fill(query);
        await expect(country("IT")).toHaveCount(1);

        if (query !== "IT") {
            await expect(country("JP")).toHaveCount(0);
            await expect(country("US")).toHaveCount(0);
        }

        pass("Country search: " + query);
    }

    await search.fill("");
    await expect(cards).toHaveCount(total);

    pass("Clearing search restores countries");

    await select("view", "grid");
    await expect(feed).toHaveAttribute("data-view", "grid");
    await expect(cards).toHaveCount(total);

    await expect(country("ES").locator(
        ".kgc-catalog-film"
    )).toHaveCount(0);

    pass("Grid view");

    await select("view", "cards");
    await expect(feed).toHaveAttribute("data-view", "cards");

    await expect(country("ES").locator(
        ".kgc-catalog-film"
    )).toBeVisible();

    pass("Card view restored");

    await select("region", "Европа");
    await search.fill("Италия");
    await select("view", "grid");

    const filteredCodes = await codes();

    await country("IT").locator(
        '[data-open-country="IT"]'
    ).click();

    await expect(root).toHaveAttribute("data-page", "country");
    await expect(root).toHaveAttribute("data-code", "IT");
    await expect(root.locator("[data-atlas-back]").first()).toBeVisible();

    pass("Correct country passport opened");

    await root.locator("[data-atlas-back]").first().click();

    await expect(root).toHaveAttribute("data-page", "catalog");
    await expect(search).toHaveValue("Италия");
    await expect(feed).toHaveAttribute("data-view", "grid");
    await expect(filter("region", "Европа")).toHaveAttribute("aria-pressed", "true");

    expect(await codes()).toEqual(filteredCodes);

    pass("Passport back preserves catalog filters and view");

    await root.locator("[data-catalog-exit]").click();
    await expect(root.locator("[data-atlas-scroll-map]")).toBeVisible();

    pass("Catalog exit returns to atlas");

    for (const entry of ["opened", "screenings"]) {
        await root.locator(
            `[data-open-catalog="${entry}"]`
        ).click();

        await expect(root).toHaveAttribute("data-page", "catalog");
        await expect(filter("status", "opened")).toHaveAttribute("aria-pressed", "true");
        await expect(cards).toHaveCount(1);

        expect(await codes()).toEqual(["ES"]);

        await root.locator("[data-catalog-exit]").click();

        pass("Atlas catalog shortcut: " + entry);
    }

    await root.locator(
        '.kgc-catalog-link[data-open-catalog="all"]'
    ).click();

    await expect(search).toHaveValue("");
    await expect(feed).toHaveAttribute("data-view", "cards");
    await expect(filter("status", "all")).toHaveAttribute("aria-pressed", "true");
    await expect(filter("region", "all")).toHaveAttribute("aria-pressed", "true");
    await expect(cards).toHaveCount(total);

    pass("Catalog reopened with initial state");

    await root.locator(
        ".kgc-catalog-bottom [data-open-globe]"
    ).click();

    await expect(journey).toBeHidden();
    await expect(openJourney).toBeVisible();

    pass("Return to 3D globe");

    expect(errors).toEqual([]);

    pass("No JavaScript page errors");

    console.log("COUNTRY_COUNT:", total);
    console.log("CHECKS_PASSED:", checks);
    console.log("PAGE_ERRORS:", errors.length);
    console.log("COUNTRY_CATALOG_CHECKS_COMPLETE");
});
