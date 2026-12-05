const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-02.09 Series feed pagination", async ({
  page, context
}) => {
  test.setTimeout(180000);

  const errors = [];
  page.on("pageerror", e => errors.push(e.message));

  await installHttpMock(context);

  await context.addInitScript(key => {
    localStorage.setItem("tmdbKey", JSON.stringify(key));
    localStorage.setItem("kgSeriesMode", "original");
  }, API_KEY);

  await page.goto("/", {
    waitUntil: "domcontentloaded"
  });

  await expect(page.locator("#kg-launch-splash"))
    .toHaveCount(0, {timeout:15000});

  await page.locator("#kg-mode-series").click();

  const hub = page.locator("#kg-series-hub");

  await expect(hub).toBeVisible();

  await expect(hub).not.toHaveAttribute(
    "aria-busy", "true", {timeout:60000}
  );

  for (const name of [
    "top", "premieres", "popular", "schedule"
  ]) {
    const feed = hub.locator(
      `[data-sh-feed="${name}"]`
    );

    const cards = feed.locator("[data-sh-card]");
    const more = feed.locator(
      `[data-sh-feed-more="${name}"]`
    );

    await expect.poll(
      () => cards.count(),
      {timeout:30000}
    ).toBeGreaterThan(0);

    const identities = () => cards.evaluateAll(
      elements => elements.map(el => ({
        card: el.getAttribute("data-sh-card"),
        open: el.getAttribute("data-sh-open") ||
          el.querySelector("[data-sh-open]")
            ?.getAttribute("data-sh-open") || null,
        text: el.innerText
      }))
    );

    const before = await identities();

    console.log("FEED:", name);
    console.log("INITIAL:", JSON.stringify(before));
    console.log("INITIAL_COUNT:", before.length);
    console.log("MORE_COUNT:", await more.count());

    expect(before.length).toBeLessThanOrEqual(6);

    if (await more.count()) {
      await expect(more).toBeEnabled({
        timeout:30000
      });

      await more.click();

      await expect.poll(async () => {
        return await cards.count() > before.length ||
          await more.count() === 0;
      }, {timeout:30000}).toBe(true);

      const after = await identities();

      console.log("EXPANDED:", JSON.stringify(after));
      console.log("EXPANDED_COUNT:", after.length);

      expect(after.length)
        .toBeGreaterThanOrEqual(before.length);

      expect(after.slice(0,before.length))
        .toEqual(before);

      expect(after.length)
        .toBeLessThanOrEqual(before.length + 6);

      console.log("PASS: Expansion preserves cards:", name);
    } else {
      console.log("FIXTURE_EXHAUSTED:", name);
    }
  }

  expect(errors).toEqual([]);

  console.log("PASS: No JavaScript errors");
  console.log("RESULT: SERIES_PAGINATION_PILOT_COMPLETE");
});
