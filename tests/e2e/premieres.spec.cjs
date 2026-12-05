"use strict";

const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-02.02 premieres recovery and card actions",
  async ({page, context}) => {

  test.setTimeout(120000);

  const errors = [];
  const requests = [];
  const received = new Map();
  const base = createCatalogHttpMock();
  let injectFailure = true;

  page.on("pageerror", e => errors.push(e.message));

  function day(offset) {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return [
      d.getFullYear(),
      String(d.getMonth()+1).padStart(2,"0"),
      String(d.getDate()).padStart(2,"0")
    ].join("-");
  }

  const from = day(-30);
  const until = day(7);

  await installHttpMock(context, {
    mock: {
      async dispatch(input) {
        const url = new URL(input.url);
        const q = url.searchParams;

        const premiere =
          url.pathname === "/3/discover/tv" &&
          q.get("air_date.gte") === from;

        if (premiere) {
          requests.push(Object.fromEntries(q));

          if (injectFailure) {
            return {networkAbort:true};
          }
        }

        const result = await base.dispatch(input);

        if (premiere && result.status === 200) {
          for (const row of JSON.parse(result.body).results) {
            received.set(row.id, row);
          }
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
  const feed = hub.locator('[data-sh-feed="premieres"]');
  const cards = feed.locator("[data-sh-card]");
  const retry = feed.locator(
    '[data-sh-feed-more="premieres"]'
  );

  await expect(hub).toBeVisible();

  await expect.poll(() => requests.length, {
    timeout:60000
  }).toBeGreaterThan(0);

  await expect(hub).not.toHaveAttribute(
    "aria-busy","true",{timeout:60000}
  );

  expect(requests[0]["air_date.gte"]).toBe(from);
  expect(requests[0]["air_date.lte"]).toBe(until);
  expect(requests[0].sort_by).toBe("popularity.desc");
  expect(requests[0]["vote_count.gte"]).toBe("10");
  expect(requests[0].include_adult).toBe("false");
  expect(requests[0].page).toBe("1");

  console.log("PASS: Exact premiere request parameters");

  await expect(cards).toHaveCount(0);
  await expect(feed.locator(".kg-sh-message"))
    .toContainText("Не удалось загрузить");

  await expect(retry).toContainText("Повторить");
  await expect(retry).toBeEnabled();

  console.log("PASS: Premiere failure state");

  injectFailure = false;
  const before = requests.length;

  await retry.click();

  await expect.poll(() => requests.length, {
    timeout:60000
  }).toBeGreaterThan(before);

  await expect.poll(() => cards.count(), {
    timeout:60000
  }).toBeGreaterThan(0);

  expect(requests[before].page).toBe("1");

  console.log("PASS: Retry restores failed page");

  const ids = await cards.evaluateAll(nodes =>
    nodes.map(n => Number(n.dataset.shId))
  );

  expect(ids.length).toBeLessThanOrEqual(6);

  for (const id of ids) {
    const raw = await page.evaluate(
      id => window.KGSeries.rawId(id), id
    );

    expect(received.has(Number(raw))).toBe(true);
  }

  console.log("PASS: Card identities match API response");

  const dialog = page.locator(
    "dialog.kg-film-dialog[open]"
  );

  for (const selector of [
    ".kg-sh-art-button",
    ".kg-sh-title"
  ]) {
    const card = cards.first();
    const id = await card.getAttribute("data-sh-id");

    await card.locator(selector).click();

    await expect(dialog).toBeVisible({
      timeout:30000
    });

    await expect(dialog.locator(
      ".kg-film-detail[data-selected-film]"
    )).toHaveAttribute("data-selected-film",id,{
      timeout:30000
    });

    console.log("PASS: Correct series opened",selector,id);

    await dialog.locator("[data-kg-film-back]").click();
    await expect(dialog).toHaveCount(0);
  }

  expect(errors, errors.join("\n")).toEqual([]);

  console.log("PASS: No JavaScript errors");
  console.log("RESULT: PREMIERES_ACCEPTED");
});
