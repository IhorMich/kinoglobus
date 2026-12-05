const { test, expect } =
    require("../helpers/playwright-fixture.cjs");

const { installHttpMock } =
    require("../helpers/playwright-http-mock.cjs");

const { API_KEY } =
    require("../helpers/tmdb-http-mock.cjs");

test("FT-02.08 TV recommendations activation and recovery",
    async ({ page, context }) => {

    test.setTimeout(90000);

    const errors = [];

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    await installHttpMock(context);

    await context.addInitScript(key => {
        localStorage.setItem(
            "tmdbKey",
            JSON.stringify(key)
        );

        localStorage.removeItem(
            "kgHomePersonalMovieCache"
        );

        localStorage.removeItem(
            "kgHomePersonalTvCache"
        );
    }, API_KEY);

    await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    await expect.poll(() =>
        page.evaluate(() => Boolean(
            window.KGPersonalPreferences &&
            window.KGPersonalRecommendations &&
            window.KGHomeRecommendationsController &&
            window.KGSeries &&
            window.KGSeriesHub
        ))
    ).toBe(true);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, { timeout: 15000 });

    await page.locator("#kg-mode-series").click();

    await expect(
        page.locator("#view-series")
    ).toBeVisible();

    await expect.poll(() =>
        page.evaluate(() => window.KGSeries.active)
    ).toBe(true);

    console.log("PASS: TV mode activated");

    const tv = page.locator("#kg-home-personal-tv");

    const cards = tv.locator(
        '[data-recommendation-action="film"]'
    );

    await expect(tv).toBeHidden();

    console.log("PASS: Inactive profile hides TV recommendations");

    const profile = await page.evaluate(() => {
        const preferences =
            window.KGPersonalPreferences;

        preferences.setGenres([18]);
        preferences.setCountries([]);
        preferences.setDecades([]);
        preferences.setEnabled(true);

        return window.KGPersonalRecommendations
            .buildPreferenceProfile(
                preferences.get(),
                "tv"
            );
    });

    expect(profile.active).toBe(true);

    console.log("PASS: Active TV recommendation profile");

    await expect(tv).toBeVisible({
        timeout: 30000
    });

    await expect.poll(
        () => cards.count()
    ).toBeGreaterThan(0);

    console.log("PASS: TV recommendations loaded");

    const ids = await cards.evaluateAll(
        buttons => buttons.map(
            button => button.dataset.id
        )
    );

    expect(ids.length).toBeLessThanOrEqual(12);

    const cacheCheck = await page.evaluate(ids => {
        const cached = JSON.parse(
            localStorage.getItem(
                "kgHomePersonalTvCache"
            )
        );

        if (!cached || !Array.isArray(cached.items)) {
            return false;
        }

        return ids.every(id =>
            window.KGSeries.isSeriesId(Number(id)) &&
            cached.items.some(item =>
                String(
                    window.KGSeries.normalize(item).id
                ) === id
            )
        );
    }, ids);

    expect(cacheCheck).toBe(true);

    console.log("PASS: TV cards match recommendation cache");
    console.log("TV_CARD_IDS:", JSON.stringify(ids));

    await cards.first().click();

    const detail = page.locator(
        `.kg-film-detail[data-selected-film="${ids[0]}"]`
    );

    await expect(detail).toBeVisible({
        timeout: 15000
    });

    console.log("PASS: Correct recommended series opened");

    const dialog = page.locator(
        'dialog.kg-film-dialog[open]'
    ).filter({ has: detail });

    await expect(dialog).toHaveCount(1);

    const back = dialog.locator(
        '.kg-film-dialog-header [data-kg-film-back]'
    );

    await expect(back).toHaveCount(1);
    await expect(back).toBeVisible();
    await back.click();

    await expect(dialog).toBeHidden();

    await expect(detail).toBeHidden();

    console.log("PASS: Recommended series closed");

    await page.evaluate(() => {
        window.KGPersonalPreferences.setEnabled(false);
    });

    await expect(tv).toBeHidden();

    console.log("PASS: Disabled profile hides TV recommendations");

    await page.evaluate(() => {
        window.KGPersonalPreferences.setEnabled(true);
    });

    await expect(tv).toBeVisible({
        timeout: 30000
    });

    await expect.poll(
        () => cards.count()
    ).toBeGreaterThan(0);

    console.log("PASS: TV recommendations restored");

    expect(errors).toEqual([]);

    console.log("PASS: No JavaScript errors");
    console.log("RESULT: TV_RECOMMENDATIONS_ACCEPTED");
});
