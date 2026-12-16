"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock} = require("../helpers/playwright-http-mock.cjs");

test("Explore panel stays compact and preserves MOVEN filters and themes", async ({page,context}) => {
    test.setTimeout(75000);
    await installHttpMock(context);
    await page.addInitScript(() => {
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
    });
    await page.goto("/", {waitUntil:"domcontentloaded"});
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout:15000});

    const panel = page.locator("#globe-search-actions");
    const filters = page.locator("#explore-filters");
    const toggle = page.locator("#explore-filter-toggle");
    const fields = page.locator("#explore-filter-fields");
    const summary = page.locator("#explore-filter-summary");
    const launch = page.locator("#btn-spin-roulette");
    await expect(fields).toBeHidden();
    await expect(summary).toHaveText("Любой жанр • Любая страна • от 6");
    const layout = await panel.evaluate(node => {
        const rect = element => element.getBoundingClientRect();
        const actions = [...node.querySelectorAll("#explore-presets button")].map(rect);
        const row = rect(node.querySelector("summary"));
        const primary = rect(node.querySelector("#btn-spin-roulette"));
        return {
            height:rect(node).height,
            overflow:node.scrollWidth>node.clientWidth,
            sameRow:actions.every(action=>action.top===actions[0].top),
            buttonHeights:actions.map(action=>action.height),
            labelsFit:[...node.querySelectorAll("#explore-presets button > span:last-child")]
                .every(label=>label.scrollWidth<=label.clientWidth),
            ordered:actions[0].bottom<=row.top && row.bottom<=primary.top,
            primaryHeight:primary.height
        };
    });
    expect(layout.sameRow).toBe(true);
    expect(layout.ordered).toBe(true);
    expect(layout.overflow).toBe(false);
    expect(layout.height).toBeLessThanOrEqual(164);
    expect(new Set(layout.buttonHeights).size).toBe(1);
    expect(layout.buttonHeights[0]).toBeGreaterThanOrEqual(36);
    expect(layout.labelsFit).toBe(true);
    expect(layout.primaryHeight).toBe(44);

    const backgrounds = new Set();
    for (const theme of ["midnight","cinematic","oled","golden-age","steel","cinema-amber"]) {
        await page.evaluate(value=>setAppTheme(value),theme);
        const resolved = await launch.evaluate(button => {
            const styles=getComputedStyle(button);
            return {fill:styles.backgroundImage==="none" ? styles.backgroundColor : styles.backgroundImage,font:styles.fontFamily};
        });
        expect(resolved.font).toContain("Inter");
        expect(resolved.fill).not.toBe("rgba(0, 0, 0, 0)");
        backgrounds.add(resolved.fill);
    }
    expect(backgrounds.size).toBeGreaterThan(1);

    await toggle.focus();
    await toggle.press("Enter");
    await expect(fields).toBeVisible();
    await page.locator("#country-filter-button").click();
    await page.locator('#country-filter-chips [data-country-code="IT"]').click();
    await page.locator("#genre-filter-button").click();
    await page.locator("#genre-filter-chips").getByRole("button",{name:"Драма",exact:true}).click();
    await page.locator("#year-rating-filter > summary").click();
    await page.locator('#year-rating-filter input[type="number"]').first().fill("2000");
    await expect(summary).toHaveText("Драма • Италия • с 2000, от 6");
    await toggle.click();
    await expect(filters).not.toHaveAttribute("open","");
    await expect(fields).toBeHidden();
    await expect(launch).toBeEnabled();

    const surprise = page.locator("#btn-mode-surprise");
    await surprise.click();
    await expect(page.locator("#surprise-levels-panel")).toBeVisible();
    await surprise.click();
    await expect(page.locator("#surprise-levels-panel")).toBeHidden();

    await page.locator("#kg-mode-series").click();
    await expect(page.locator("#btn-oscar-laureate")).toHaveText(/Эмми/);
    await expect(summary).toHaveText("Любой жанр • Любая страна • от 6");
    await page.locator("#kg-mode-films").click();
    await expect(page.locator("#btn-oscar-laureate")).toHaveText(/Оскар/);
    await expect(summary).toHaveText("Драма • Италия • с 2000, от 6");
});
