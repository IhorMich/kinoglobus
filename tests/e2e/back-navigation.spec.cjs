const { test, expect } = require("../helpers/playwright-fixture.cjs");
const {
  installHttpMock,
  LOCAL_ORIGIN
} = require("../helpers/playwright-http-mock.cjs");

test("BACK-01 application back navigation and history reset", async ({
  page,
  context
}) => {
  test.setTimeout(180000);

  const errors = [];
  let checks = 0;

  page.on("pageerror", error => {
    errors.push(error.message);
  });

  await installHttpMock(context);

  await context.addInitScript(origin => {
    if (location.origin === origin) {
      localStorage.setItem(
        "tmdbKey",
        JSON.stringify("moven-test-key")
      );
    }
  }, LOCAL_ORIGIN);

  const response = await page.goto("/", {
    waitUntil: "domcontentloaded"
  });

  expect(response.status()).toBe(200);

  await expect.poll(
    () => page.evaluate(
      () => typeof window.KGHandleBack
    ),
    { timeout: 30000 }
  ).toBe("function");

  const bottom = page.locator(
    "body > nav.kg-bottom-nav"
  );

  const section = page.locator(
    "nav:has([data-collection-route])"
  );

  const panels = {
    home: "#view-films",
    series: "#view-series",
    collections: "#view-collections",
    seriesCollections: "#view-series-collections",
    collection: "#view-collection",
    mood: "#view-mood",
    oscar: "#view-oscar",
    gold: ".kg-gold",
    calendar: ".kg-cal"
  };

  async function screen(name, media, route, label) {
    await expect(
      page.locator(panels[name])
    ).toBeVisible({ timeout: 30000 });

    for (const [other, selector] of Object.entries(panels)) {
      if (other !== name) {
        await expect(page.locator(selector)).toBeHidden();
      }
    }

    await expect.poll(
      () => page.evaluate(() => window.KGSeries.active)
    ).toBe(media === "tv");

    await expect(
      bottom.locator('[aria-current="page"]')
    ).toHaveCount(1);

    await expect(
      bottom.locator('[aria-current="page"]')
    ).toHaveAttribute("data-view", route);

    checks++;
    console.log("PASS BACK SCREEN:", label);
  }

  async function bottomClick(route) {
    await bottom.locator(
      `[data-view="${route}"]`
    ).click();
  }

  async function sectionClick(route) {
    await section.locator(
      `[data-collection-route="${route}"]`
    ).click();
  }

  async function handleBack(expected = true) {
    const result = await page.evaluate(
      () => window.KGHandleBack()
    );

    expect(result).toBe(expected);

    checks++;
    console.log("PASS BACK HANDLER:", expected);
  }

  async function noHistory(label) {
    await handleBack(false);
    console.log("PASS EMPTY HISTORY:", label);
  }

  await screen("home", "movie", "home", "initial home");

  // Movie Mood: actual interface back control.
  await bottomClick("collections");
  await sectionClick("mood");

  await expect(
    page.locator("#view-mood [data-mood-back]")
  ).toBeVisible();

  await page.locator(
    "#view-mood [data-mood-back]"
  ).click();

  await screen(
    "collections", "movie", "collections",
    "movie mood interface back"
  );

  // Oscar: actual interface back control.
  await sectionClick("oscar");

  await page.locator(
    "#view-oscar [data-oscar-back]"
  ).click();

  await screen(
    "collections", "movie", "collections",
    "oscar interface back"
  );

  // Repeated top-level visits must not build stale history.
  await sectionClick("mood");
  await sectionClick("oscar");
  await sectionClick("collections");
  await sectionClick("mood");
  await sectionClick("oscar");

  await handleBack();

  await screen(
    "home", "movie", "home",
    "movie history reset"
  );

  await noHistory("movie home after repeated section visits");

  // Series mode.
  await page.locator("#kg-mode-series").click();

  await screen(
    "series", "tv", "home",
    "series home"
  );

  await bottomClick("collections");
  await sectionClick("series-mood");

  await page.locator(
    "#view-mood [data-mood-back]"
  ).click();

  await screen(
    "seriesCollections", "tv", "collections",
    "series mood interface back"
  );

  // Gold: actual interface back control.
  await sectionClick("series-gold");

  await page.locator(
    ".kg-gold [data-gold-back]"
  ).click();

  await screen(
    "seriesCollections", "tv", "collections",
    "gold interface back"
  );

  // Series history: gold -> collections -> series home.
  await sectionClick("series-mood");
  await sectionClick("series-gold");
  await sectionClick("series-collections");
  await sectionClick("series-gold");

  await handleBack();

  await screen(
    "seriesCollections", "tv", "collections",
    "series gold handler back"
  );

  await handleBack();

  await screen(
    "series", "tv", "home",
    "series collections handler back"
  );

  await noHistory("series home after repeated section visits");

  // Return to movie mode.
  await page.locator("#kg-mode-films").click();

  await screen(
    "home", "movie", "home",
    "movie mode restored"
  );

  await noHistory("movie home after media switch");

  // Dialog closure must take priority over section history.
  await bottomClick("collections");

  await screen(
    "collections", "movie", "collections",
    "collections before dialog"
  );

  await bottomClick("hall");

  const hallNav = page.locator(
    'dialog[open] .kg-dialog-bottom-nav[data-current-view="hall"]'
  );

  await expect(hallNav).toBeVisible({
    timeout: 30000
  });

  await handleBack();

  await expect(hallNav).toBeHidden();

  await screen(
    "collections", "movie", "collections",
    "hall closed without losing section"
  );

  await bottomClick("journey");

  const journeyNav = page.locator(
    'dialog[open] .kg-dialog-bottom-nav[data-current-view="journey"]'
  );

  await expect(journeyNav).toBeVisible({
    timeout: 30000
  });

  await handleBack();

  await expect(journeyNav).toBeHidden();

  await screen(
    "collections", "movie", "collections",
    "journey closed without losing section"
  );

  await handleBack();

  await screen(
    "home", "movie", "home",
    "collections back to movie home"
  );

  await noHistory("final movie home");

  expect(errors).toEqual([]);

  console.log("BACK_CHECKS:", checks);
  console.log("PAGE_ERRORS:", errors.length);
  console.log("BACK-01: PASS");
});
