const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

for (const type of ["movie", "tv"]) {
  test(`FT-03.09 local partial boundary ${type}`,
    async ({page, context}) => {

    test.setTimeout(90000);

    const errors = [];
    let passed = 0;

    page.on("pageerror", error =>
      errors.push(error.message)
    );

    function pass(label) {
      passed++;
      console.log("PASS:", type, label);
    }

    await installHttpMock(context);

    await context.addInitScript(key => {
      localStorage.setItem(
        "tmdbKey", JSON.stringify(key)
      );

      localStorage.setItem(
        "kgPersonalPreferences",
        JSON.stringify({
          enabled: false,
          genres: [],
          countries: [],
          decades: []
        })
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
        window.KGHomeRecommendations &&
        window.KGHomeRecommendationsController
      ))
    ).toBe(true);

    await expect(
      page.locator("#kg-launch-splash")
    ).toHaveCount(0, {timeout: 15000});

    if (type === "tv") {
      await page.locator("#kg-mode-series").click();

      await expect(
        page.locator("#view-series")
      ).toBeVisible();

      await expect.poll(() =>
        page.evaluate(() => window.KGSeries.active)
      ).toBe(true);
    }

    const offset =
      type === "tv" ? 1000000000000 : 0;

    const items = Array.from(
      {length: 29}, (_, index) => {
        const id = offset + 982001 + index;
        const country = index < 15 ? "IT" : "US";
        const title = `Western ${index + 1}`;

        return {
          id,
          title,
          name: title,
          original_title: title,
          original_name: title,
          media_type: type,
          release_date: "1965-05-01",
          first_air_date: "1965-05-01",
          genre_ids: [37],
          origin_country: [country],
          production_countries: [
            {iso_3166_1: country}
          ],
          original_language:
            country === "IT" ? "it" : "en",
          adult: false,
          vote_average: 8,
          vote_count: 2000,
          popularity: 50,
          poster_path: null,
          backdrop_path: null,
          overview: title
        };
      }
    );

    const expected = items.map(
      item => String(item.id)
    );

    const uiState = {
      key: `rec06851-${type}`,
      exactIds: expected.slice(0, 15),
      partialIds: expected.slice(15),
      exactComplete: true,
      partialStarted: true,
      partialComplete: true,
      nextAction: null
    };

    await page.evaluate(
      ({type, items, uiState}) => {
        const api = window.KGHomeRecommendations;

        if (type === "tv") {
          api.showSeries(items, uiState);
        } else {
          api.showMovie(items, uiState);
        }
      },
      {type, items, uiState}
    );

    const section = page.locator(
      `#kg-home-personal-${type}`
    );

    const cards = section.locator(
      '[data-recommendation-action="film"]'
    );

    const more = section.locator(
      '[data-recommendation-action="more"]'
    );

    const boundary = section.locator(
      '[data-recommendation-boundary="partial"]'
    );

    const ids = () => cards.evaluateAll(
      nodes => nodes.map(node => node.dataset.id)
    );

    const sequence = () => section.locator(
      '[data-recommendation-action="film"],' +
      '[data-recommendation-boundary="partial"]'
    ).evaluateAll(nodes => nodes.map(node =>
      node.dataset.recommendationBoundary
        ? "BOUNDARY"
        : node.dataset.id
    ));

    async function scrollSnapshot(button) {
      return button.evaluate(async node => {
        let rail = node.parentElement;

        while (rail && !(
          rail.scrollWidth > rail.clientWidth + 2 &&
          /auto|scroll/.test(
            getComputedStyle(rail).overflowX
          )
        )) {
          rail = rail.parentElement;
        }

        if (!rail) {
          throw new Error("Scrollable rail missing");
        }

        const samples = [];

        for (let i = 0; i < 10; i++) {
          await new Promise(r => setTimeout(r, 150));

          samples.push({
            x: rail.scrollLeft,
            y: window.scrollY
          });
        }

        const last = samples.at(-1);

        if (!samples.slice(-4).every(s =>
          Math.abs(s.x - last.x) <= 1 &&
          Math.abs(s.y - last.y) <= 1
        )) {
          throw new Error(
            "Unstable scroll: " +
            JSON.stringify(samples)
          );
        }

        return last;
      });
    }

    await expect(section).toBeVisible();

    await expect(cards).toHaveCount(12);
    expect(await ids()).toEqual(expected.slice(0, 12));
    pass("Initial 12 exact cards in correct order");

    await expect(boundary).toHaveCount(0);
    pass("No premature partial boundary");

    await expect(more).toContainText("Ещё");
    await expect(more).toBeEnabled();
    pass("Local continuation available");

    await more.scrollIntoViewIfNeeded();

    const beforeFirst = await scrollSnapshot(more);

    expect(beforeFirst.x).toBeGreaterThan(1);

    await more.click();

    await expect(cards).toHaveCount(24);
    expect(await ids()).toEqual(expected.slice(0, 24));
    pass("First expansion 12 to 24");

    await expect(boundary).toHaveCount(1);

    await expect(boundary).toContainText(
      "Также может понравиться"
    );

    pass("Single partial boundary displayed");

    expect(await sequence()).toEqual([
      ...expected.slice(0, 15),
      "BOUNDARY",
      ...expected.slice(15, 24)
    ]);

    pass("Boundary immediately before first partial card");

    await expect.poll(() =>
      page.evaluate(() =>
        document.activeElement?.dataset.id || null
      )
    ).toBe(expected[12]);

    pass("Focus restored to first newly added card");

    const afterFirst = await scrollSnapshot(cards.first());

    console.log("SCROLL_FIRST_BEFORE:", beforeFirst);
    console.log("SCROLL_FIRST_AFTER:", afterFirst);

    expect(Math.abs(afterFirst.x - beforeFirst.x))
      .toBeLessThanOrEqual(1);

    expect(Math.abs(afterFirst.y - beforeFirst.y))
      .toBeLessThanOrEqual(1);

    pass("First expansion preserves scroll");

    await expect(more).toContainText("Ещё");
    pass("Second local continuation available");

    await more.scrollIntoViewIfNeeded();

    const beforeSecond = await scrollSnapshot(more);

    await more.click();

    await expect(cards).toHaveCount(29);

    expect(await ids()).toEqual(expected);

    pass("Second expansion 24 to 29");

    await expect(boundary).toHaveCount(1);

    expect(await sequence()).toEqual([
      ...expected.slice(0, 15),
      "BOUNDARY",
      ...expected.slice(15)
    ]);

    pass("Boundary remains unique and correctly positioned");

    await expect.poll(() =>
      page.evaluate(() =>
        document.activeElement?.dataset.id || null
      )
    ).toBe(expected[24]);

    pass("Second expansion restores correct focus");

    const afterSecond = await scrollSnapshot(cards.first());

    console.log("SCROLL_SECOND_BEFORE:", beforeSecond);
    console.log("SCROLL_SECOND_AFTER:", afterSecond);

    expect(Math.abs(afterSecond.x - beforeSecond.x))
      .toBeLessThanOrEqual(1);

    expect(Math.abs(afterSecond.y - beforeSecond.y))
      .toBeLessThanOrEqual(1);

    pass("Second expansion preserves scroll");

    await expect(more).toHaveCount(0);

    pass("Continuation removed after exhaustion");

    const finalIds = await ids();

    expect(new Set(finalIds).size).toBe(29);

    pass("No duplicate recommendation cards");

    expect(errors).toEqual([]);

    pass("No JavaScript errors");

    expect(passed).toBe(16);

    console.log(
      "RESULT: REC06851_ACCEPTED",
      type,
      passed + "/16"
    );
  });
}
