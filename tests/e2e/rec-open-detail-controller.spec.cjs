const { test, expect } =
    require("../helpers/playwright-fixture.cjs");

const { installHttpMock } =
    require("../helpers/playwright-http-mock.cjs");

const { API_KEY } =
    require("../helpers/tmdb-http-mock.cjs");

test("FT-03.09 open movie detail during real controller refresh",
    async ({ page, context }) => {

    test.setTimeout(90000);

    const errors = [];

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    await installHttpMock(context);

    let revision = 0;
    let networkResponses = 0;
    let changedItems = 0;

    await context.route(
        /https:\/\/api\.themoviedb\.org\/3\/discover\/movie\?/,
        async route => {
            const params = new URL(
                route.request().url()
            ).searchParams;

            if (!revision ||
                params.get("with_genres") !== "18") {
                await route.fallback();
                return;
            }

            networkResponses++;

            const results = revisionItems.map(item => ({
                ...item,
                overview: marker
            }));

            changedItems += results.length;

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    page: 1,
                    total_pages: 1,
                    total_results: results.length,
                    results
                })
            });
        }
    );

    const marker = "REC06842 updated overview";
    let revisionItems = [];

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

    const opener = cards.last();
     const beforeScroll = await scrollSnapshot(opener, true);
     await opener.click();

    const detail = page.locator(
        "#kg-home-personal-movie-detail"
    );

    await expect(detail.locator(
        `[data-selected-film="${ids.at(-1)}"]`
    )).toBeVisible();

    console.log("PASS: Correct recommended movie opened");

    const selectedId = ids.at(-1);

    const selected = detail.locator(
        `[data-selected-film="${selectedId}"]`
    );

    const oldOpener = await opener.elementHandle();

    expect(oldOpener).not.toBeNull();

    revisionItems = cached.items.map(item => ({
        ...item,
        title: item.title || item.name || String(item.id),
        original_title: item.original_title ||
            item.title || String(item.id),
        genre_ids: [18],
        release_date: item.release_date || "2000-01-01",
        adult: false
    }));

    expect(revisionItems.length).toBeGreaterThan(0);

    revision = 1;

    const refresh = await page.evaluate(async () => {
        return window.KGHomeRecommendationsController
            .refresh(true);
    });

    revision = 0;

    expect(networkResponses).toBeGreaterThan(0);

    console.log(
        "PASS: Real recommendation network request"
    );

    expect(changedItems).toBeGreaterThan(0);

    console.log(
        "PASS: Modified network response delivered"
    );

    expect(refresh?.source).toBe("network");

    console.log(
        "PASS: Controller completed network refresh"
    );

    const updatedCache = await page.evaluate(() =>
        JSON.parse(localStorage.getItem(
            "kgHomePersonalMovieCache"
        ))
    );

    expect(updatedCache).not.toBeNull();
    expect(updatedCache.key).toBe(cached.key);

    console.log(
        "PASS: Recommendation context unchanged"
    );

    expect(updatedCache.items.map(
        item => String(item.id)
    )).toEqual(cached.items.map(
        item => String(item.id)
    ));

    console.log(
        "PASS: Recommendation identities and order preserved"
    );

    expect(updatedCache.items.every(
        item => item.overview === marker
    )).toBe(true);

    console.log(
        "PASS: Updated recommendation data committed"
    );

    console.log(
        "PASS: Recommendation redraw executed"
    );

    await expect(selected).toBeVisible();

    console.log("PASS: Open detail identity preserved");

    expect(await oldOpener.evaluate(
        node => node.isConnected
    )).toBe(false);

    console.log("PASS: Previous opener actually replaced");

    const replacement = movie.locator(
        `[data-recommendation-action="film"][data-id="${selectedId}"]`
    );

    await expect(replacement).toHaveCount(1);

    console.log("PASS: Replacement opener remains available");

    const afterIds = await cards.evaluateAll(
        buttons => buttons.map(
            button => button.dataset.id
        )
    );

    expect(new Set(afterIds).size)
        .toBe(afterIds.length);

    expect(afterIds).toContain(selectedId);

    console.log("PASS: Redrawn cards contain no duplicates");

    await oldOpener.dispose();

    await detail.locator(
        '[data-act="close-film"]'
    ).first().click();

    await expect(detail).toBeHidden();

    console.log("PASS: Recommended movie closed");

    await expect.poll(() =>
        page.evaluate(() =>
            document.activeElement?.dataset.id || null
        )
    ).toBe(selectedId);

    console.log("PASS: Focus restored to replacement opener");
     await verifyScroll(opener, beforeScroll);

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
    console.log("RESULT: REC06842_ACCEPTED");
});


async function scrollSnapshot(button, prepare = false) {
  if (prepare) {
    await button.scrollIntoViewIfNeeded();
  }

  return button.evaluate(async (node, prepare) => {
    let rail = node.parentElement;

    while (rail && !(
      rail.scrollWidth > rail.clientWidth + 2 &&
      /auto|scroll/.test(getComputedStyle(rail).overflowX)
    )) {
      rail = rail.parentElement;
    }

    if (!rail) {
      throw new Error("Scrollable rail not found");
    }

    const read = () => ({
      x: rail.scrollLeft,
      y: window.scrollY,
      max: rail.scrollWidth - rail.clientWidth
    });

    const samples = [];

    for (let i = 0; i < 10; i++) {
      await new Promise(r => setTimeout(r, 150));
      samples.push(read());
    }

    const last = samples.at(-1);

    if (!samples.slice(-4).every(s =>
      Math.abs(s.x-last.x) <= 1 &&
      Math.abs(s.y-last.y) <= 1
    )) {
      throw new Error(
        "Unstable scroll: " + JSON.stringify(samples)
      );
    }

    if (prepare && last.x <= 1) {
      throw new Error(
        "Nonzero horizontal position required"
      );
    }

    return last;
  }, prepare);
}

async function verifyScroll(button, before) {
  const after = await scrollSnapshot(button);

  console.log("SCROLL_BEFORE:", JSON.stringify(before));
  console.log("SCROLL_AFTER:", JSON.stringify(after));

  expect(Math.abs(after.x-before.x))
    .toBeLessThanOrEqual(1);

  console.log("PASS: Horizontal position restored");

  expect(Math.abs(after.y-before.y))
    .toBeLessThanOrEqual(1);

  console.log("PASS: Vertical position restored");
}
