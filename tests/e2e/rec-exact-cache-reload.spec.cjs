const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

for (const type of ["movie", "tv"]) {
  test(`FT-03.09 ${type} single group and exact cache reload`,
    async ({page, context}) => {
    test.setTimeout(90000);

    const errors = [];
    const requests = [];
    let armed = false;
    let passed = 0;

    function pass(label) {
      passed++;
      console.log(`PASS: ${type}: ${label}`);
    }

    page.on("pageerror", error => {
      errors.push(error.message);
    });

    await installHttpMock(context);

    await context.route(
      new RegExp(
        `https://api\\.themoviedb\\.org/3/discover/${type}\\?`
      ),
      async route => {
        if (!armed) return route.fallback();

        const url = new URL(route.request().url());

        const genres =
          url.searchParams.get("with_genres");

        const country =
          url.searchParams.get("with_origin_country");

        if (genres !== "37") {
          return route.fallback();
        }

        requests.push({
          genres,
          country,
          page: url.searchParams.get("page")
        });

        await route.fulfill({
          json: {
            page: 1,
            total_pages: 1,
            total_results: 1,
            results: [{
              id: 981101,
              title: "Italian Western",
              original_title: "Italian Western",
              name: "Italian Western",
              original_name: "Italian Western",
              release_date: "1965-05-01",
              first_air_date: "1965-05-01",
              genre_ids: [37],
              origin_country: ["IT"],
              production_countries: [
                {iso_3166_1: "IT"}
              ],
              original_language: "it",
              adult: false,
              vote_average: 8,
              vote_count: 2000,
              popularity: 50,
              poster_path: null,
              backdrop_path: null,
              overview: "Controlled fixture"
            }]
          }
        });
      }
    );

    await page.addInitScript(key => {
      if (sessionStorage.getItem("recReloadInitialized")) {
        return;
      }

      sessionStorage.setItem("recReloadInitialized", "1");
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

    await page.goto("/");

    await page.waitForFunction(() =>
      window.KGPersonalPreferences &&
      window.KGHomeRecommendationsController
    );

    
await expect(
  page.locator("#kg-launch-splash")
).toHaveCount(0, {timeout: 20000});

await expect(
  page.locator("html")
).not.toHaveClass(/kg-launch-pending/, {
  timeout: 20000
});

console.log("PASS: Actual launch completed");


    if (type === "tv") {
      await page.locator("#kg-mode-series").click();

      await expect(
        page.locator("#view-series")
      ).toBeVisible();

      await page.waitForFunction(() =>
        window.KGSeries?.active
      );
    }

    const controllerName = await page.evaluate(media => {
      const root = window.KGHomeRecommendationsController;
      const controller = media === "tv" ? root?.series : root;

      return typeof controller?.refresh === "function" &&
        typeof controller?.continueSearch === "function"
        ? media
        : null;
    }, type);

    expect(controllerName).not.toBeNull();

    console.log("CONTROLLER:", controllerName);

    const section = page.locator(
      `#kg-home-personal-${type}`
    );

    const cards = section.locator(
      '[data-recommendation-action="film"]'
    );

    const more = section.locator(
      '[data-recommendation-action="more"]'
    );

    armed = true;

    await page.evaluate(async name => {
      const p = window.KGPersonalPreferences;

      p.setGenres([37]);
      p.setCountries([]);
      p.setDecades([]);
      p.setEnabled(true);

      await (
        name === "tv"
          ? window.KGHomeRecommendationsController.series
          : window.KGHomeRecommendationsController
      ).refresh(true);
    }, controllerName);

    await expect(section).toBeVisible();
    await expect(cards).toHaveCount(1);

    pass("Single genre exact result displayed");

    await expect(more).toHaveCount(0);

    pass("No unnecessary partial search button");

    await expect(section.locator(
      '[data-recommendation-boundary="partial"]'
    )).toHaveCount(0);

    pass("No partial separator");

    const cacheKey = type === "movie"
      ? "kgHomePersonalMovieCache"
      : "kgHomePersonalTvCache";

    const readCache = () => page.evaluate(key =>
      JSON.parse(localStorage.getItem(key)), cacheKey
    );

    const before = await readCache();

    expect(before.items).toHaveLength(1);
    expect(before.exactPagination.exhausted).toBe(true);
    expect(before.exactPagination.failed).toBe(0);
    expect(before.exactPendingItems).toEqual([]);

    pass("Exact search genuinely exhausted");

    expect(before.partialPagination).toBeNull();
    expect(before.partialItems).toEqual([]);

    pass("Partial search has not started");

    const requestCount = requests.length;

    expect(requestCount).toBeGreaterThan(0);

    const networkRequests = [];

    const monitor = request => {
      if (request.url().includes(
        "api.themoviedb.org/3/discover/" + type + "?"
      )) {
        networkRequests.push(request.url());
      }
    };

    page.on("request", monitor);

    await page.evaluate(async name => {
      await (
        name === "tv"
          ? window.KGHomeRecommendationsController.series
          : window.KGHomeRecommendationsController
      ).continueSearch("partial");
    }, controllerName);

    page.off("request", monitor);

    expect(networkRequests).toEqual([]);
    expect(requests.length).toBe(requestCount);

    pass("Direct partial request blocked");

    expect(await readCache()).toEqual(before);

    pass("Blocked request preserves cache");

    await expect(cards).toHaveCount(1);
    await expect(more).toHaveCount(0);

    pass("Blocked request preserves interface");

    await page.evaluate(async name => {
      window.KGPersonalPreferences.setCountries(["IT"]);
      await (
        name === "tv"
          ? window.KGHomeRecommendationsController.series
          : window.KGHomeRecommendationsController
      ).refresh(true);
    }, controllerName);

    await expect(cards).toHaveCount(1);

    await expect(more).toHaveText(
      "Также может понравиться"
    );

    pass("Second effective group enables partial search");

    const after = await readCache();

    expect(after.key).not.toBe(before.key);
    expect(after.partialPagination).toBeNull();

    pass("Changed preferences create independent context");

    const idsBefore = await cards.evaluateAll(
      nodes => nodes.map(node => node.dataset.id)
    );

    const cacheBeforeReload = await readCache();
    const requestsBeforeReload = requests.length;

    await page.reload();

    await page.waitForFunction(() =>
      window.KGPersonalPreferences &&
      window.KGHomeRecommendationsController
    );

    
await expect(
  page.locator("#kg-launch-splash")
).toHaveCount(0, {timeout: 20000});

await expect(
  page.locator("html")
).not.toHaveClass(/kg-launch-pending/, {
  timeout: 20000
});

console.log("PASS: Actual launch completed");


    if (type === "tv") {
      const active = await page.evaluate(() =>
        Boolean(window.KGSeries?.active)
      );

      if (!active) {
        await page.locator("#kg-mode-series").click();
      }

      await expect(
        page.locator("#view-series")
      ).toBeVisible();

      await page.waitForFunction(() =>
        window.KGSeries?.active
      );
    }

    await page.evaluate(async media => {
      const root = window.KGHomeRecommendationsController;
      const controller = media === "tv"
        ? root.series
        : root;

      await controller.refresh();
    }, type);

    await expect(section).toBeVisible();
    await expect(cards).toHaveCount(idsBefore.length);

    pass("Recommendations restored after reload");

    const idsAfter = await cards.evaluateAll(
      nodes => nodes.map(node => node.dataset.id)
    );

    expect(idsAfter).toEqual(idsBefore);

    pass("Recommendation identities and order preserved");

    expect(new Set(idsAfter).size).toBe(idsAfter.length);

    pass("No duplicate cards after reload");

    const cacheAfterReload = await readCache();

    expect(cacheAfterReload).toEqual(cacheBeforeReload);

    pass("Complete cache preserved after reload");

    expect(cacheAfterReload.exactPagination).toEqual(
      cacheBeforeReload.exactPagination
    );

    pass("Exact pagination state restored");

    expect(cacheAfterReload.partialPagination).toBeNull();
    expect(cacheAfterReload.partialItems).toEqual([]);

    pass("Partial search remains unstarted");

    await expect(more).toHaveText(
      "Также может понравиться"
    );

    pass("Correct continuation button restored");

    expect(requests.length).toBe(requestsBeforeReload);

    pass("No repeated matching discovery request");

    const restoredPreferences = await page.evaluate(() =>
      window.KGPersonalPreferences.get()
    );

    expect(restoredPreferences.enabled).toBe(true);
    expect(restoredPreferences.genres).toEqual([37]);
    expect(restoredPreferences.countries).toEqual(["IT"]);

    pass("Preferences restored without reset");

    expect(errors).toEqual([]);

    pass("No JavaScript errors");

    expect(passed).toBe(20);

    console.log(`CHECKS: ${type}: ${passed}/20`);
  });
}
