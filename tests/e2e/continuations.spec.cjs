"use strict";

const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-02.03 continuation labels and season counts",
  async ({page, context}) => {

  test.setTimeout(120000);

  const errors = [];
  const details = new Map();
  const base = createCatalogHttpMock();

  page.on("pageerror", e => errors.push(e.message));

  await installHttpMock(context, {
    mock: {
      async dispatch(input) {
        const url = new URL(input.url);
        const result = await base.dispatch(input);

        const match = url.pathname.match(
          /^\/3\/tv\/(\d+)$/
        );

        if (match && result.status === 200) {
          const row = JSON.parse(result.body);
          details.set(Number(match[1]), row);
        }

        return result;
      }
    }
  });

  await context.addInitScript(key => {
    if (location.origin === "http://127.0.0.1:4173") {
      localStorage.setItem("tmdbKey", JSON.stringify(key));
      localStorage.setItem("kgSeriesMode", "original");
    }
  }, API_KEY);

  const response = await page.goto("/", {
    waitUntil:"domcontentloaded"
  });

  expect(response.status()).toBe(200);

  await expect(page.locator("#kg-launch-splash"))
    .toHaveCount(0, {timeout:15000});

  await page.locator("#kg-mode-series").click();

  const hub = page.locator("#kg-series-hub");

  const feed = hub.locator(
    '[data-sh-feed="premieres"]'
  );

  const cards = feed.locator("[data-sh-card]");

  await expect(hub).toBeVisible();

  await expect.poll(() => cards.count(), {
    timeout:60000
  }).toBeGreaterThan(0);

  await expect(hub).not.toHaveAttribute(
    "aria-busy","true",{timeout:60000}
  );

  const count = await cards.count();

  let premieres = 0;
  let continuations = 0;

  function seasonText(n) {
    if (!(n > 0)) return "—";

    const last = n % 10;
    const lastTwo = n % 100;

    if (lastTwo >= 11 && lastTwo <= 14) {
      return `${n} сезонов`;
    }

    if (last === 1) return `${n} сезон`;

    if (last >= 2 && last <= 4) {
      return `${n} сезона`;
    }

    return `${n} сезонов`;
  }

  for (let i = 0; i < count; i++) {
    const card = cards.nth(i);

    const id = Number(
      await card.getAttribute("data-sh-id")
    );

    const raw = Number(await page.evaluate(
      id => window.KGSeries.rawId(id), id
    ));

    expect(
      details.has(raw),
      `Missing API details for ${raw}`
    ).toBe(true);

    const item = details.get(raw);
    const seasons = Number(item.number_of_seasons);

    expect(Number.isInteger(seasons)).toBe(true);
    expect(seasons).toBeGreaterThanOrEqual(0);

    const expected = seasons > 1
      ? "Новый сезон"
      : "Премьера";

    await expect(card.locator(".kg-sh-ribbon"))
      .toHaveText(expected);

    const metadata = await card.locator(
      ".kg-sh-muted"
    ).innerText();

    expect(metadata.split(" · ")[0].trim())
      .toBe(seasonText(seasons));

    if (seasons > 1) {
      continuations++;
    } else {
      premieres++;
    }

    console.log("CARD_VERIFIED:", JSON.stringify({
      id,
      raw,
      seasons,
      label:expected,
      metadata
    }));
  }

  console.log("PASS: All card labels match API season counts");
  console.log("PASS: All season metadata matches API");

  expect(premieres).toBeGreaterThan(0);

  console.log("PASS: Premiere classification");

  expect(continuations).toBeGreaterThan(0);

  console.log("PASS: Continuation classification");

  expect(premieres + continuations).toBe(count);

  console.log("PASS: Complete card classification");

  expect(errors, errors.join("\n")).toEqual([]);

  console.log("PASS: No JavaScript errors");

  console.log("CARDS_VERIFIED:", count);
  console.log("PREMIERES:", premieres);
  console.log("CONTINUATIONS:", continuations);
  console.log("RESULT: CONTINUATIONS_ACCEPTED");
});
