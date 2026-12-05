const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

for (const type of ["movie", "tv"]) {
  test(`FT-03.09 preference change during active request ${type}`,
    async ({page, context}) => {

    test.setTimeout(120000);

    const errors = [];
    const requests = [];
    let armed = false;
    let failPageTwo = true;
    let holdPageTwo = false;
    let releasePageTwo;
    let pageTwoGate;

    let passed = 0;

    page.on("pageerror", error =>
      errors.push(error.message)
    );

    function pass(label) {
      passed++;
      console.log("PASS:", type, label);
    }

    function fixture(id, country, genre = 37) {
      const title = `${country} western ${id}`;

      return {
        id,
        title,
        original_title: title,
        name: title,
        original_name: title,
        release_date: "1965-05-01",
        first_air_date: "1965-05-01",
        genre_ids: [genre],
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

    await installHttpMock(context);

    await context.route(
      new RegExp(
        `https://api\\.themoviedb\\.org/3/discover/${type}\\?`
      ),
      async route => {
        const url = new URL(route.request().url());
        const params = url.searchParams;

        const genre = params.get("with_genres");
        const country = params.get("with_origin_country");

        if (!armed || genre !== "37" ||
            !["IT", "FR"].includes(country)) {
          await route.fallback();
          return;
        }

        requests.push({country});

        if (country === "IT") {
          await pageTwoGate;
        }

        try {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              page: 1,
              total_pages: 1,
              total_results: 1,
              results: [
                country === "IT"
                  ? fixture(981101, "IT")
                  : fixture(981201, "FR")
              ]
            })
          });
        } catch (error) {
          if (country !== "IT") throw error;
          console.log(
            "INFO: Obsolete request cancelled",
            error.message
          );
        }

      }
    );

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
        window.KGPersonalPreferences &&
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

    const section = page.locator(
      `#kg-home-personal-${type}`
    );

    const cards = section.locator(
      '[data-recommendation-action="film"]'
    );

    const more = section.locator(
      '[data-recommendation-action="more"]'
    );

    const offset =
      type === "tv" ? 1000000000000 : 0;

    const identity = id => String(offset + id);

    const ids = () => cards.evaluateAll(
      buttons => buttons.map(
        button => button.dataset.id
      )
    );

    const cacheKey = type === "tv"
      ? "kgHomePersonalTvCache"
      : "kgHomePersonalMovieCache";

    const readCache = () =>
      page.evaluate(key =>
        JSON.parse(localStorage.getItem(key)),
        cacheKey
      );

    pageTwoGate = new Promise(resolve => {
      releasePageTwo = resolve;
    });

    armed = true;

    try {
      await page.evaluate(() => {
        const p = window.KGPersonalPreferences;

        p.setGenres([37]);
        p.setCountries(["IT"]);
        p.setDecades([]);
        p.setEnabled(true);
      });

      await expect.poll(() =>
        requests.filter(r => r.country === "IT").length
      ).toBeGreaterThan(0);

      pass("Italian request started and held");

      await page.evaluate(() => {
        window.KGPersonalPreferences.setCountries(["FR"]);
      });

      await expect.poll(() =>
        requests.filter(r => r.country === "FR").length
      ).toBeGreaterThan(0);

      pass("French request started before Italian response");

      await expect(section).toBeVisible();

      await expect.poll(ids).toEqual([
        identity(981201)
      ]);

      pass("Only French recommendation displayed");

      const currentCache = await readCache();

      expect(currentCache).not.toBeNull();

      expect(currentCache.items.map(
        item => String(item.id)
      )).toEqual([identity(981201)]);

      pass("Cache contains only French recommendation");

      releasePageTwo();

      // Observation window for delayed response processing.
      for (let i = 0; i < 10; i++) {
        await page.waitForTimeout(200);

        expect(await ids()).toEqual([
          identity(981201)
        ]);

        expect(await readCache()).toEqual(
          currentCache
        );
      }

      pass("Obsolete response cannot overwrite UI");
      pass("Obsolete response cannot overwrite cache");

      const preferences = await page.evaluate(() =>
        window.KGPersonalPreferences.get()
      );

      expect(preferences.countries).toEqual(["FR"]);
      expect(preferences.genres).toEqual([37]);
      expect(preferences.enabled).toBe(true);

      pass("Current preferences preserved");

      await expect(more).toBeVisible();

      await expect(more).toContainText(
        "Также может понравиться"
      );

      pass("Current context continuation preserved");

      expect(errors).toEqual([]);

      pass("No JavaScript errors");

      expect(passed).toBe(9);

      console.log(
        "RESULT: REC06832_ACCEPTED",
        type,
        passed + "/9"
      );
    } finally {
      releasePageTwo();
    }
  });
}
