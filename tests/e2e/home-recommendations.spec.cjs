const { test, expect } =
    require("../helpers/playwright-fixture.cjs");

const { installHttpMock } =
    require("../helpers/playwright-http-mock.cjs");

const { API_KEY } =
    require("../helpers/tmdb-http-mock.cjs");

test("FT-02.08 home recommendations activation and recovery",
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

    await expect.poll(async () =>
        page.evaluate(() => Boolean(
            window.KGPersonalPreferences &&
            window.KGPersonalRecommendations &&
            window.KGHomeRecommendationsController
        ))
    ).toBe(true);

    const movie = page.locator(
        "#kg-home-personal-movie"
    );

    const cards = movie.locator(
        '[data-recommendation-action="film"]'
    );

    await expect(movie).toBeHidden();

    console.log("PASS: Inactive profile hides recommendations");

    const profile = await page.evaluate(() => {
        const preferences =
            window.KGPersonalPreferences;

        const previous = preferences.get();

        const next = {
            ...previous,
            enabled: true,
            genres: [18],
            countries: [],
            decades: []
        };

        preferences.setGenres(next.genres);
        preferences.setCountries(next.countries);
        preferences.setDecades(next.decades);
        preferences.setEnabled(next.enabled);

        return window.KGPersonalRecommendations
            .buildPreferenceProfile(
                preferences.get(),
                "movie"
            );
    });

    expect(profile.active).toBe(true);

    console.log("PASS: Active recommendation profile");

    await expect(movie).toBeVisible({
        timeout: 30000
    });

    await expect.poll(
        () => cards.count()
    ).toBeGreaterThan(0);

    console.log("PASS: Movie recommendations loaded");

    const ids = await cards.evaluateAll(
        buttons => buttons.map(
            button => button.dataset.id
        )
    );

    expect(ids.length).toBeLessThanOrEqual(12);

    expect(ids.every(id =>
        Number.isSafeInteger(Number(id)) &&
        Number(id) > 0
    )).toBe(true);

    const cached = await page.evaluate(() =>
        JSON.parse(localStorage.getItem(
            "kgHomePersonalMovieCache"
        ))
    );

    expect(cached).not.toBeNull();

    expect(ids.every(id =>
        cached.items.some(
            item => String(item.id) === id
        )
    )).toBe(true);

    console.log("PASS: Cards match recommendation cache");

    await cards.first().click();

    const detail = page.locator(
        "#kg-home-personal-movie-detail"
    );

    await expect(detail.locator(
        `[data-selected-film="${ids[0]}"]`
    )).toBeVisible();

    console.log("PASS: Correct recommended movie opened");

    await detail.locator(
        '[data-act="close-film"]'
    ).first().click();

    await expect(detail).toBeHidden();

    console.log("PASS: Recommended movie closed");

    await page.evaluate(() => {
        const preferences =
            window.KGPersonalPreferences;

        preferences.setEnabled(false);
    });

    await expect(movie).toBeHidden();

    console.log("PASS: Disabled profile hides recommendations");

    await page.evaluate(() => {
        const preferences =
            window.KGPersonalPreferences;

        preferences.setEnabled(true);
    });

    await expect(movie).toBeVisible({
        timeout: 30000
    });

    await expect.poll(
        () => cards.count()
    ).toBeGreaterThan(0);

    console.log("PASS: Recommendations restored");

    expect(errors).toEqual([]);

    console.log("PASS: No JavaScript errors");
    console.log("RESULT: MOVIE_RECOMMENDATIONS_ACCEPTED");
});
