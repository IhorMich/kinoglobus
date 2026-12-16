"use strict";

const { test, expect } =
    require("../helpers/playwright-fixture.cjs");

const { installHttpMock } =
    require("../helpers/playwright-http-mock.cjs");

const { API_KEY } =
    require("../helpers/tmdb-http-mock.cjs");

test("FT-03.03 Genre filter controls",
async ({ page, context }) => {

    test.setTimeout(180000);

    const errors = [];
    let passed = 0;

    const pass = label => {
        passed++;
        console.log("PASS:", label);
    };

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    await page.emulateMedia({
        reducedMotion: "reduce"
    });

    await installHttpMock(context);

    await context.addInitScript(key => {
        if (location.origin ===
            "http://127.0.0.1:4173") {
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
    ).toHaveCount(0, { timeout: 15000 });

    const button =
        page.locator("#genre-filter-button");

    const panel =
        page.locator("#genre-filter-panel");

    const summary =
        page.locator("#genre-filter-summary");

    const chip = name =>
        page.locator("#genre-filter-chips")
            .getByRole("button", {
                name, exact: true
            });

    const any =
        chip(/Любой жанр/);

    const drama = chip("Драма");
    const comedy = chip("Комедия");

    const worst =
        chip(/Худшие из худших/);

    const query = () =>
        page.evaluate(() => currentQuery());

    async function openGenres() {
        if (await page.locator("#explore-filters:not([open])").count()) {
            await page.locator("#explore-filter-toggle").click();
        }
        if (await panel.isHidden()) {
            await button.click();
        }
        await expect(panel).toBeVisible();
    }

    async function selected(control, value) {
        await expect(control).toHaveAttribute(
            "aria-pressed", String(value)
        );
    }

    await openGenres();

    await selected(any, true);
    await selected(drama, false);
    await selected(comedy, false);
    await expect(summary).toHaveText("Любой");
    expect((await query()).g).toBe("");

    pass("Default genre state");

    await drama.click();

    await selected(drama, true);
    await selected(any, false);
    await expect(summary).toHaveText("Драма");
    expect((await query()).g).toBe("18");

    pass("Drama selection");

    await comedy.click();

    await selected(drama, true);
    await selected(comedy, true);

    expect(
        (await query()).g.split(",").sort()
    ).toEqual(["18", "35"]);

    await expect(summary)
        .toHaveText("Драма, Комедия");

    pass("Multiple genres and OR query");

    await drama.click();

    await selected(drama, false);
    await selected(comedy, true);
    expect((await query()).g).toBe("35");

    pass("Individual genre deselection");

    await any.click();

    await selected(any, true);
    await selected(comedy, false);
    expect((await query()).g).toBe("");

    pass("Genre reset");

    await worst.click();

    await selected(worst, true);
    await expect(page.locator("#rmin"))
        .toBeDisabled();

    expect((await query()).worst).toBe(true);
    expect((await query()).rmin).toBe("");

    pass("Worst category disables rating floor");

    await drama.click();

    expect((await query()).g).toBe("18");
    expect((await query()).worst).toBe(true);

    pass("Worst category combined with genre");

    await any.click();

    await selected(worst, true);
    expect((await query()).g).toBe("");
    expect((await query()).worst).toBe(true);

    pass("Genre reset preserves worst category");

    await worst.click();

    await selected(worst, false);
    await expect(page.locator("#rmin"))
        .toBeEnabled();

    expect((await query()).worst).toBe(false);

    pass("Worst category deselection");

    await drama.click();

    const years =
        page.locator("#year-rating-filter");

    if (await years.getAttribute("open") === null) {
        await years.locator("summary").click();
    }

    const yearInputs =
        years.locator('input[type="number"]');

    await yearInputs.nth(0).fill("1990");
    await yearInputs.nth(1).fill("2010");

    await years.getByRole("button", {
        name: "7.5", exact: true
    }).click();

    const combined = await query();

    expect(combined.g).toBe("18");
    expect(combined.y).toBe("1990");
    expect(combined.yto).toBe("2010");
    expect(combined.rmin).toBe("7.5");

    pass("Genre year and rating combination");

    await page.locator("#kg-mode-series").click();

    await expect(page.locator("html"))
        .toHaveAttribute("data-kg-media", "tv");

    await openGenres();

    await selected(any, true);
    await selected(drama, false);

    expect((await query()).g).toBe("");

    pass("Independent initial TV genre state");

    const fantasy =
        chip("Фантастика и фэнтези");

    await fantasy.click();

    await selected(fantasy, true);
    expect((await query()).g).toBe("10765");

    pass("TV-specific genre selection");

    await page.locator("#kg-mode-films").click();

    await expect(page.locator("html"))
        .toHaveAttribute("data-kg-media", "movie");

    await openGenres();
    await selected(drama, true);

    const restored = await query();

    expect(restored.g).toBe("18");
    expect(restored.y).toBe("1990");
    expect(restored.yto).toBe("2010");
    expect(restored.rmin).toBe("7.5");

    pass("Movie filters restored after TV switch");

    await page.locator("#kg-mode-series").click();

    await expect(page.locator("html"))
        .toHaveAttribute("data-kg-media", "tv");

    await openGenres();
    await selected(fantasy, true);

    expect((await query()).g).toBe("10765");

    pass("TV genre restored after movie switch");

    await page.locator("#kg-mode-films").click();

    await expect(page.locator("html"))
        .toHaveAttribute("data-kg-media", "movie");

    await page.reload({
        waitUntil: "domcontentloaded"
    });

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, { timeout: 15000 });

    await openGenres();
    await selected(drama, true);

    expect((await query()).g).toBe("18");

    pass("Movie genre survives reload");

    await page.locator("#kg-mode-series").click();

    await expect(page.locator("html"))
        .toHaveAttribute("data-kg-media", "tv");

    await openGenres();
    await selected(fantasy, true);

    expect((await query()).g).toBe("10765");

    pass("TV genre survives reload");

    await any.click();

    await selected(any, true);
    expect((await query()).g).toBe("");

    await page.locator("#kg-mode-films").click();

    await expect(page.locator("html"))
        .toHaveAttribute("data-kg-media", "movie");

    await openGenres();
    await selected(drama, true);

    expect((await query()).g).toBe("18");

    pass("TV reset does not reset movie genres");

    expect(errors, errors.join("\n")).toEqual([]);

    pass("No JavaScript errors");

    expect(passed).toBe(18);

    console.log("PAGE_ERRORS:", errors.length);
    console.log("CHECKS:", passed + "/18");
    console.log("FT03033: PASS");
});
