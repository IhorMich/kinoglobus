const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

for (const type of ["movie", "tv"]) {
  test(`FT-03.09 empty exact boundary ${type}`,
    async ({page, context}) => {

    test.setTimeout(120000);

    const errors = [];
    const requests = [];
    let armed = false;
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

        const results = exact
          ? []
          : [fixture(981102, "US")];

        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            page: number,
            total_pages: 1,
            total_results: exact ? 0 : 3,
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
    pass("Empty exact section remains visible");

    await expect(cards).toHaveCount(0);
    pass("No unrelated initial cards");

    const boundary = section.locator(
      '[data-recommendation-boundary="partial"]'
    );

    await expect(boundary).toHaveCount(0);
    pass("Empty exact display has no boundary");

    await expect(more).toHaveText(
      "Также может понравиться"
    );
    pass("Partial action available with zero exact cards");

    await expect(more).toBeEnabled();
    pass("Partial action enabled");

    expect(requests.filter(r =>
      r.mode === "partial"
    )).toHaveLength(0);
    pass("No automatic partial requests");

    const initial = await readCache();

    expect(initial.items).toEqual([]);
    expect(initial.exactPagination.exhausted)
      .toBe(true);
    pass("Empty exact result correctly cached");

    await more.click();

    await expect.poll(ids).toEqual([
      identity(981102)
    ]);
    pass("Explicit partial search displays candidate");

    const final = await readCache();

    expect(final.items).toEqual([]);
    expect(final.partialItems.map(x => String(x.id)))
      .toEqual([identity(981102)]);
    pass("Partial result stored separately");

    await expect(more).toHaveCount(0);
    pass("Completed search removes action");

    await expect(boundary).toHaveCount(1);

    const placement = await boundary.evaluate(el => ({
      first: el.previousElementSibling === null,
      next: el.nextElementSibling
        ?.querySelector(
          '[data-recommendation-action="film"]'
        )?.dataset.id || null
    }));

    expect(placement.first).toBe(true);
    expect(placement.next).toBe(identity(981102));

    pass("Boundary precedes first partial-only card");

    expect(errors).toEqual([]);
    pass("No JavaScript errors");

    console.log("REQUESTS:", JSON.stringify(requests));
    console.log("FINAL_IDS:", JSON.stringify(await ids()));
    console.log("CHECKS_PASSED:", passed);
    console.log("RESULT: EMPTY_BOUNDARY_BROWSER_PASS", type);
  });
}
