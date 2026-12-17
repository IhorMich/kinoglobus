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

  // Keep the legacy episode fixtures inside
  // the tested release window regardless of real date.
  await page.clock.setFixedTime(
    new Date("2026-11-27T12:00:00Z")
  );

  await installHttpMock(context);

  await context.addInitScript(key => {
    localStorage.setItem("kgGlobeQuality", "economy");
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

    // The episode schedule is fetched when it enters the viewport.
    if (name === "schedule") await feed.scrollIntoViewIfNeeded();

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

    if(name==="schedule"){

      const date=await page.evaluate(
        ()=>new Date().toISOString().slice(0,10)
      );

      expect(date).toBe("2026-11-27");

      console.log("FIXTURE_CLOCK:",date);

      console.log(
        "SCHEDULE_IDENTITIES:",
        JSON.stringify(
          before.map(row=>row.open)
        )
      );

      console.log(
        "PASS: Schedule fixture date preserved"
      );
    }

    console.log("FEED:", name);
    console.log("INITIAL:", JSON.stringify(before));
    console.log("INITIAL_COUNT:", before.length);
    console.log("MORE_COUNT:", await more.count());

    expect(before.length).toBeLessThanOrEqual(name === "top" ? 8 : 6);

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
