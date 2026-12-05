"use strict";

const { test, expect } = require("../helpers/playwright-fixture.cjs");
const { installHttpMock } = require("../helpers/playwright-http-mock.cjs");
const { API_KEY } = require("../helpers/tmdb-http-mock.cjs");

const expectedCatalogIds = [
    "tv-au-drama", "tv-auhorror", "tv-brazil", "tv-ca-mystery",
    "tv-cnfan", "tv-dedrama", "tv-es-crime", "tv-esdrama",
    "tv-frcom", "tv-frnoir", "tv-gbdet", "tv-gbdrama",
    "tv-indian-crime", "tv-inromance", "tv-itcrime", "tv-jp",
    "tv-jpauteur", "tv-jpcrime", "tv-kr", "tv-krdrama",
    "tv-latam", "tv-mxdrama", "tv-nordic", "tv-pldrama",
    "tv-th-drama", "tv-tr", "tv-tr-soap", "tv-uadrama",
    "tv-usanimation", "tv-uscrime", "tv-usscifi",
];

test("FT-04.02 TV collections catalog", async ({ page, context }) => {
    test.setTimeout(120000);

    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context);
    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("tmdbKey", JSON.stringify(key));
        }
    }, API_KEY);

    const response = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, { timeout: 15000 });

    const catalog = page.locator("#view-series-collections");
    const detail = page.locator("#view-collection");
    const grid = catalog.locator("[data-tv-grid]");
    const cards = grid.locator(".collection-card");
    const readIds = () => cards.evaluateAll(elements => elements.map(card => card.dataset.t));
    const search = catalog.locator("[data-tv-query]");
    const sort = mode => catalog.locator(`[data-catalog-sort="${mode}"]`);
    const layout = mode => catalog.locator(`[data-kg-layout="tv-catalog"][data-mode="${mode}"]`);
    const country = code => catalog.locator(`[data-tv-country="${code}"]`);
    const koreanCrime = "Корейские криминальные сериалы";
    const target = cards.filter({ has: page.getByRole("button", { name: koreanCrime, exact: true }) });

    await test.step("Open TV collections through series hub navigation", async () => {
        await page.locator("#kg-mode-series").click();
        await expect(page.locator("#kg-series-hub")).toBeVisible();
        await page.locator('[data-view="collections"]:visible').first().click();
        await expect(catalog).toBeVisible();
        await expect(page.locator("#view-collections")).toBeHidden();
        console.log("PASS: Opened TV catalog from the series hub");
    });

    const initialIds = (await readIds()).sort();
    expect(initialIds).toEqual(expectedCatalogIds);
    await expect(catalog.locator("[data-tv-count]")).toHaveText("31 доступно");
    console.log("PASS: All 31 expected thematic collection identities and visible count");

    await test.step("Country filter and search combine", async () => {
        await country("KR").click();
        await expect(country("KR")).toHaveAttribute("aria-pressed", "true");
        expect((await readIds()).sort()).toEqual(["tv-kr", "tv-krdrama"]);
        console.log("PASS: Country filter shows exactly the Korean collections");
        await search.fill("криминальные");
        await expect(cards).toHaveCount(1);
        await expect(target).toBeVisible();
        console.log("PASS: Search combines with country filter");
    });

    await test.step("Empty state and recovery", async () => {
        await search.fill("zzqmoventvnotfound998877");
        await expect(cards).toHaveCount(0);
        await expect(catalog.locator("[data-tv-count]")).toHaveText("Подборка не найдена");
        await expect(catalog.locator('[data-act="random"]')).toBeDisabled();
        console.log("PASS: Empty search reports no results and disables random selection");
        await catalog.locator('[data-act="clear"]').click();
        await expect(search).toHaveValue("");
        await expect(search).toBeFocused();
        await expect(cards).toHaveCount(2);
        await country("").click();
        expect((await readIds()).sort()).toEqual(initialIds);
        console.log("PASS: Clear restores filtered results and focus; resetting country restores catalog");
    });

    await test.step("Alphabetical sorting and grid/list layout", async () => {
        await sort("title").click();
        await expect(sort("title")).toHaveAttribute("aria-pressed", "true");
        const titles = await cards.locator(".kg-catalog-title button").allTextContents();
        expect(titles).toHaveLength(initialIds.length);
        expect(await page.evaluate(names => names.every((name, i) =>
            i === 0 || names[i - 1].localeCompare(name, "ru") <= 0
        ), titles)).toBe(true);
        console.log("PASS: Catalog titles sort alphabetically");
        await layout("grid").click();
        await expect(grid).toHaveClass("kg-three-columns");
        await expect(layout("grid")).toHaveAttribute("aria-pressed", "true");
        expect((await readIds()).sort()).toEqual(initialIds);
        await layout("list").click();
        await expect(grid).toHaveClass("kg-catalog-list");
        await expect(layout("list")).toHaveAttribute("aria-pressed", "true");
        console.log("PASS: Grid and list preserve the catalog identities");
    });

    await test.step("Open a TV collection and return with the search intact", async () => {
        await search.fill(koreanCrime);
        await expect(cards).toHaveCount(1);
        await target.getByRole("button", { name: koreanCrime, exact: true }).click();
        await expect(detail).toBeVisible();
        await expect(detail).toHaveAttribute("data-collection-media", "tv");
        await expect(detail.getByRole("heading", { name: koreanCrime, exact: true })).toBeVisible();
        console.log("PASS: Selected collection opens as TV with the expected title");
        await detail.locator('button[data-act="back"]').click();
        await expect(catalog).toBeVisible();
        await expect(search).toHaveValue(koreanCrime);
        await expect(cards).toHaveCount(1);
        console.log("PASS: Returning from collection preserves the search");
    });

    expect(errors).toEqual([]);
    console.log("PASS: No page JavaScript errors");
});
