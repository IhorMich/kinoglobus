const { test, expect } =
    require("../helpers/playwright-fixture.cjs");

const { installHttpMock } =
    require("../helpers/playwright-http-mock.cjs");

const { API_KEY } =
    require("../helpers/tmdb-http-mock.cjs");

test("FT-02.08 TV recommendations activation and recovery",
    async ({ page, context }) => {

    test.setTimeout(90000);

    const errors = [];

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    await installHttpMock(context);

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

    await expect.poll(() =>
        page.evaluate(() => Boolean(
            window.KGPersonalPreferences &&
            window.KGPersonalRecommendations &&
            window.KGHomeRecommendationsController &&
            window.KGSeries &&
            window.KGSeriesHub
        ))
    ).toBe(true);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, { timeout: 15000 });

    await page.locator("#kg-mode-series").click();

    await expect(
        page.locator("#view-series")
    ).toBeVisible();

    await expect.poll(() =>
        page.evaluate(() => window.KGSeries.active)
    ).toBe(true);

    console.log("PASS: TV mode activated");

    const tv = page.locator("#kg-home-personal-tv");

    const cards = tv.locator(
        '[data-recommendation-action="film"]'
    );

    await expect(tv).toBeHidden();

    console.log("PASS: Inactive profile hides TV recommendations");

    const profile = await page.evaluate(() => {
        const preferences =
            window.KGPersonalPreferences;

        preferences.setGenres([18]);
        preferences.setCountries([]);
        preferences.setDecades([]);
        preferences.setEnabled(true);

        return window.KGPersonalRecommendations
            .buildPreferenceProfile(
                preferences.get(),
                "tv"
            );
    });

    expect(profile.active).toBe(true);

    console.log("PASS: Active TV recommendation profile");

    await expect(tv).toBeVisible({
        timeout: 30000
    });

    await expect.poll(
        () => cards.count()
    ).toBeGreaterThan(0);

    console.log("PASS: TV recommendations loaded");

    const ids = await cards.evaluateAll(
        buttons => buttons.map(
            button => button.dataset.id
        )
    );

    expect(ids.length).toBeLessThanOrEqual(12);

    const cacheCheck = await page.evaluate(ids => {
        const cached = JSON.parse(
            localStorage.getItem(
                "kgHomePersonalTvCache"
            )
        );

        if (!cached || !Array.isArray(cached.items)) {
            return false;
        }

        return ids.every(id =>
            window.KGSeries.isSeriesId(Number(id)) &&
            cached.items.some(item =>
                String(
                    window.KGSeries.normalize(item).id
                ) === id
            )
        );
    }, ids);

    expect(cacheCheck).toBe(true);

    console.log("PASS: TV cards match recommendation cache");
    console.log("TV_CARD_IDS:", JSON.stringify(ids));

    const opener = cards.last();
     const beforeScroll = await scrollSnapshot(opener, true);
     await opener.click();

    const detail = page.locator(
        `.kg-film-detail[data-selected-film="${ids.at(-1)}"]`
    );

    await expect(detail).toBeVisible({
        timeout: 15000
    });

    console.log("PASS: Correct recommended series opened");

    const dialog = page.locator(
        'dialog.kg-film-dialog[open]'
    ).filter({ has: detail });

    await expect(dialog).toHaveCount(1);

    const back = dialog.locator(
        '.kg-film-dialog-header [data-kg-film-back]'
    );

    await expect(back).toHaveCount(1);
    await expect(back).toBeVisible();
    await back.click();

    await expect(dialog).toBeHidden();

    await expect(detail).toBeHidden();

    console.log("PASS: Recommended series closed");
     await verifyScroll(opener, beforeScroll);

    await page.evaluate(() => {
        window.KGPersonalPreferences.setEnabled(false);
    });

    await expect(tv).toBeHidden();

    console.log("PASS: Disabled profile hides TV recommendations");

    await page.evaluate(() => {
        window.KGPersonalPreferences.setEnabled(true);
    });

    await expect(tv).toBeVisible({
        timeout: 30000
    });

    await expect.poll(
        () => cards.count()
    ).toBeGreaterThan(0);

    console.log("PASS: TV recommendations restored");

    expect(errors).toEqual([]);

    console.log("PASS: No JavaScript errors");
    console.log("RESULT: TV_RECOMMENDATIONS_ACCEPTED");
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
