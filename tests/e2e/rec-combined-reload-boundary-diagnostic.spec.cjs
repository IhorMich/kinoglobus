const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

for (const type of ["movie", "tv"]) {
  test(`FT-03.09 ${type} exact and partial cache reload`,
    async ({page, context}) => {
    test.setTimeout(90000);

    const errors = [];
    const requests = [];
    let armed = false;
    let partialPhase = false;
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

        if (
          partialPhase &&
          !genres &&
          country === "IT"
        ) {
          requests.push({
            genres,
            country,
            page: url.searchParams.get("page")
          });

          return route.fulfill({
            json: {
              page: 1,
              total_pages: 1,
              total_results: 0,
              results: []
            }
          });
        }

        if (genres !== "37") {
          return route.fallback();
        }

        const partialFixture =
          partialPhase && !country;

        const fixtureCountry =
          partialFixture ? "US" : "IT";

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
              id: partialFixture ? 981102 : 981101,
              title: "Italian Western",
              original_title: "Italian Western",
              name: "Italian Western",
              original_name: "Italian Western",
              release_date: "1965-05-01",
              first_air_date: "1965-05-01",
              genre_ids: [37],
              origin_country: [fixtureCountry],
              production_countries: [
                {iso_3166_1: fixtureCountry}
              ],
              original_language: partialFixture ? "en" : "it",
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

    partialPhase = true;

    const partialRequestStart = requests.length;

    await expect(more).toHaveText(
      "Также может понравиться"
    );

    await more.click();

    await expect(cards).toHaveCount(2);

    pass("Explicit partial search adds second card");

    const combinedBefore = await readCache();

    expect(combinedBefore.items).toHaveLength(1);
    expect(combinedBefore.partialItems).toHaveLength(1);

    pass("Exact and partial groups stored separately");

    const exactId = String(
      type === "tv" ? 1000000981101 : 981101
    );

    const partialId = String(
      type === "tv" ? 1000000981102 : 981102
    );

    const combinedIds = await cards.evaluateAll(
      nodes => nodes.map(node => node.dataset.id)
    );

    expect(combinedIds).toEqual([exactId, partialId]);

    pass("Italian result precedes American result");

    expect(
      requests.slice(partialRequestStart).some(
        request =>
          request.genres === "37" &&
          !request.country
      )
    ).toBe(true);

    pass("Actual partial discovery request confirmed");

    expect(combinedBefore.exactPagination.exhausted)
      .toBe(true);

    expect(combinedBefore.partialPagination.exhausted)
      .toBe(true);

    expect(combinedBefore.exactPagination.failed)
      .toBe(0);

    expect(combinedBefore.partialPagination.failed)
      .toBe(0);

    expect(combinedBefore.exactPendingItems)
      .toEqual([]);

    expect(combinedBefore.partialPendingItems)
      .toEqual([]);

    pass("Both search groups completed successfully");

    const boundary = section.locator(
      '[data-recommendation-boundary="partial"]'
    );

    await expect(boundary).toHaveCount(1);

    await expect(more).toHaveCount(0);

    pass("Boundary displayed and search button removed");

    const combinedRequestCount = requests.length;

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
    await expect(cards).toHaveCount(2);

    pass("Both recommendation groups restored");

    const combinedAfterIds = await cards.evaluateAll(
      nodes => nodes.map(node => node.dataset.id)
    );

    expect(combinedAfterIds).toEqual(combinedIds);
    expect(new Set(combinedAfterIds).size).toBe(2);

    pass("Combined order preserved without duplicates");

    const combinedAfter = await readCache();

    expect(combinedAfter).toEqual(combinedBefore);

    pass("Complete combined cache preserved");

    expect(combinedAfter.exactPagination).toEqual(
      combinedBefore.exactPagination
    );

    expect(combinedAfter.partialPagination).toEqual(
      combinedBefore.partialPagination
    );

    pass("Both pagination states restored");

    await expect(boundary).toHaveCount(1);

    const boundaryPosition = await boundary.evaluate(
      node => {
        const children = Array.from(
          node.parentElement.children
        );

        return children
          .slice(0, children.indexOf(node))
          .filter(child =>
            child.dataset.recommendationAction === "film"
          ).length;
      }
    );

    const boundaryDiagnostics = await section.evaluate(root => {
      const cards = Array.from(root.querySelectorAll(
        '[data-recommendation-action="film"]'
      ));

      const separator = root.querySelector(
        '[data-recommendation-boundary="partial"]'
      );

      if (!separator) {
        throw new Error("Missing partial boundary");
      }

      const rect = node => {
        const r = node.getBoundingClientRect();

        return {
          x: r.x,
          y: r.y,
          left: r.left,
          right: r.right,
          width: r.width,
          height: r.height
        };
      };

      const describe = node => ({
        tag: node.tagName,
        id: node.dataset.id || null,
        action: node.dataset.recommendationAction || null,
        boundary: node.dataset.recommendationBoundary || null,
        className: node.className,
        rect: rect(node)
      });

      const preceding = cards.filter(card =>
        Boolean(
          card.compareDocumentPosition(separator) &
          Node.DOCUMENT_POSITION_FOLLOWING
        )
      );

      const following = cards.filter(card =>
        Boolean(
          separator.compareDocumentPosition(card) &
          Node.DOCUMENT_POSITION_FOLLOWING
        )
      );

      const parent = separator.parentElement;

      return {
        cards: cards.map(describe),
        separator: describe(separator),
        precedingIds: preceding.map(card => card.dataset.id),
        followingIds: following.map(card => card.dataset.id),
        parentTag: parent.tagName,
        parentClass: parent.className,
        parentChildren: Array.from(parent.children).map(
          child => ({
            ...describe(child),
            nestedCards: Array.from(
              child.querySelectorAll(
                '[data-recommendation-action="film"]'
              )
            ).map(card => card.dataset.id)
          })
        ),
        parentDirection: getComputedStyle(parent).direction,
        parentFlexDirection: getComputedStyle(parent).flexDirection,
        scrollLeft: parent.scrollLeft,
        separatorHTML: separator.outerHTML
      };
    });

    console.log("LEGACY_BOUNDARY_POSITION:", boundaryPosition);

    console.log(
      "BOUNDARY_DIAGNOSTICS:",
      JSON.stringify(boundaryDiagnostics, null, 2)
    );

    expect(boundaryDiagnostics.cards).toHaveLength(2);

    expect(boundaryDiagnostics.precedingIds)
      .toEqual([exactId]);

    expect(boundaryDiagnostics.followingIds)
      .toEqual([partialId]);

    console.log("PASS Independent DOM ordering confirmed");

    const firstRect = boundaryDiagnostics.cards[0].rect;
    const secondRect = boundaryDiagnostics.cards[1].rect;
    const separatorRect = boundaryDiagnostics.separator.rect;

    expect(firstRect.width).toBeGreaterThan(0);
    expect(secondRect.width).toBeGreaterThan(0);
    expect(separatorRect.width).toBeGreaterThan(0);

    expect(firstRect.right)
      .toBeLessThanOrEqual(separatorRect.left + 1);

    expect(separatorRect.right)
      .toBeLessThanOrEqual(secondRect.left + 1);

    console.log("PASS Independent visual ordering confirmed");

    pass("Boundary restored at correct position");

    await expect(more).toHaveCount(0);

    pass("Completed search remains completed");

    expect(requests.length).toBe(combinedRequestCount);

    pass("No matching discovery replay after reload");

    expect(errors).toEqual([]);

    pass("No JavaScript errors");

    expect(passed).toBe(33);

    console.log(`CHECKS: ${type}: ${passed}/33`);
  });
}
