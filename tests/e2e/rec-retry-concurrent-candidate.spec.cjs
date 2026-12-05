const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

for (const type of ["movie", "tv"]) {
  test(`FT-03.09 retry and concurrent clicks ${type}`,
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

        const exact =
          genre === "37" && country === "IT";

        const partial =
          (genre === "37" && !country) ||
          (!genre && country === "IT");

        if (!armed || (!exact && !partial)) {
          await route.fallback();
          return;
        }

        const number = Number(
          params.get("page") || 1
        );

        requests.push({
          mode: exact ? "exact" : "partial",
          page: number,
          genre,
          country
        });

        if (exact && number === 2) {
          if (failPageTwo) {
            await route.fulfill({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({
                status_message: "Controlled failure"
              })
            });
            return;
          }

          if (holdPageTwo) {
            await pageTwoGate;
          }
        }

        const results = exact
          ? number === 1
            ? [
                fixture(981101, "IT"),
                fixture(981102, "US")
              ]
            : [
                fixture(981101, "IT"),
                fixture(981106, "IT")
              ]
          : [
              fixture(981101, "IT"),
              fixture(981102, "US"),
              fixture(981106, "IT")
            ];

        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            page: number,
            total_pages: exact ? 2 : 1,
            total_results: exact ? 4 : 3,
            results
          })
        });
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

    armed = true;

    await page.evaluate(async media => {
      const p = window.KGPersonalPreferences;
      const c =
        window.KGHomeRecommendationsController;

      p.setGenres([37]);
      p.setCountries(["IT"]);
      p.setDecades([]);
      p.setEnabled(true);

      await (
        media === "tv"
          ? c.series.refresh(true)
          : c.refresh(true)
      );
    }, type);

    await expect(section).toBeVisible();

    await expect.poll(ids).toEqual([
      identity(981101)
    ]);

    pass("Only Italian western initially displayed");

    expect(requests.some(r =>
      r.mode === "exact" && r.page === 1
    )).toBe(true);

    pass("Actual exact discovery request");

    expect(requests.filter(r =>
      r.mode === "partial"
    )).toHaveLength(0);

    pass("No premature partial requests");

    await expect(more).toHaveText("Ещё");
    await expect(more).toBeEnabled();

    pass("Exact continuation button available");

    const initial = await readCache();

    expect(initial.exactPagination.exhausted)
      .toBe(false);

    expect(initial.partialItems).toEqual([]);

    pass("Initial cache contains exact results only");


    await more.click();

    await expect.poll(() =>
      requests.filter(r =>
        r.mode === "exact" && r.page === 2
      ).length
    ).toBeGreaterThan(0);

    pass("Controlled network failure reached");

    await expect(more).toBeEnabled({
      timeout: 30000
    });

    pass("Retry action restored after failure");

    await expect.poll(ids).toEqual([
      identity(981101)
    ]);

    pass("Existing exact card preserved");

    await expect(more).toHaveText("Ещё");

    pass("Failure does not unlock partial search");

    expect(requests.filter(r =>
      r.mode === "partial"
    )).toHaveLength(0);

    pass("No partial requests after exact failure");

    const failed = await readCache();

    expect(failed.items.map(x => String(x.id)))
      .toEqual([identity(981101)]);

    pass("Exact cache preserved after failure");

    const beforeRetry = requests.filter(r =>
      r.mode === "exact" && r.page === 2
    ).length;

    failPageTwo = false;
    holdPageTwo = true;

    pageTwoGate = new Promise(resolve => {
      releasePageTwo = resolve;
    });

    try {
      await more.click();

      await expect.poll(() =>
        requests.filter(r =>
          r.mode === "exact" && r.page === 2
        ).length
      ).toBe(beforeRetry + 1);

      pass("Retry requests the unresolved page");

      await expect(more).toBeDisabled();

      pass("Button disabled during active request");

      await more.evaluate(button => {
        for (let i = 0; i < 5; i++) {
          button.dispatchEvent(new MouseEvent(
            "click", {bubbles: true}
          ));
        }
      });

      expect(requests.filter(r =>
        r.mode === "exact" && r.page === 2
      )).toHaveLength(beforeRetry + 1);

      pass("Repeated click events do not start extra requests");

    } finally {
      holdPageTwo = false;
      releasePageTwo();
    }

    await expect.poll(ids).toEqual([
      identity(981101),
      identity(981106)
    ]);

    pass("Successful retry recovers exact card");

    await expect(more).toHaveText(
      "Также может понравиться"
    );

    await expect(more).toBeEnabled();

    pass("Partial action unlocked after successful retry");

    expect(requests.filter(r =>
      r.mode === "exact" && r.page === 2
    )).toHaveLength(beforeRetry + 1);

    pass("Exactly one successful continuation request");

    expect(new Set(await ids()).size).toBe(2);

    pass("No duplicate cards after retry");

    await more.click();

    await expect.poll(ids).toEqual([
      identity(981101),
      identity(981106),
      identity(981102)
    ]);

    pass("Explicit partial search works after recovery");

    await expect(more).toHaveCount(0);

    pass("Completed search removes button");

    expect(errors).toEqual([]);

    pass("No JavaScript errors");

    console.log("REQUESTS:", JSON.stringify(requests));
    console.log("FINAL_IDS:", JSON.stringify(await ids()));
    console.log("CHECKS_PASSED:", passed);
    console.log("RESULT: RETRY_CONCURRENT_BROWSER_PASS", type);
  });
}
