"use strict";

const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-02.06 popular series sorting and recovery",
  async ({page, context}) => {

  test.setTimeout(180000);

  const errors = [];
  const requests = [];
  const responses = new Map();
  const details = new Map();
  const base = createCatalogHttpMock();

  let injectFailure = true;

  page.on("pageerror", e => errors.push(e.message));

  function today() {
    const d = new Date();
    return [
      d.getFullYear(),
      String(d.getMonth()+1).padStart(2,"0"),
      String(d.getDate()).padStart(2,"0")
    ].join("-");
  }

  await installHttpMock(context, {
    mock: {
      async dispatch(input) {
        const url = new URL(input.url);
        const q = url.searchParams;
        const sort = q.get("sort_by");

        const popular =
          url.pathname === "/3/discover/tv" &&
          !q.has("air_date.gte") &&
          !q.has("air_date.lte") &&
          // HOME-AUDIT regression: do not classify service-rail requests as popular.
          !q.has("with_watch_providers") &&
          !q.has("watch_region") &&
          !q.has("with_networks") &&
          // Hidden gems uses the same sorting but caps the vote count.
          !q.has("vote_count.lte") &&
          (
            sort === "popularity.desc" ||
            sort === "first_air_date.desc" ||
            (
              sort === "vote_average.desc" &&
              q.get("vote_count.gte") === "100"
            )
          );

        if (popular) {
          requests.push(Object.fromEntries(q));

          if (injectFailure) {
            return {networkAbort:true};
          }
        }

        const result = await base.dispatch(input);

        if (result.status === 200) {
          if (popular) {
            responses.set(
              sort,
              JSON.parse(result.body).results
            );
          }

          if (/^\/3\/tv\/\d+$/.test(url.pathname)) {
            const row = JSON.parse(result.body);
            details.set(Number(row.id), row);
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
    .toHaveCount(0,{timeout:15000});

  await page.locator("#kg-mode-series").click();

  const hub = page.locator("#kg-series-hub");
  const feed = hub.locator('[data-sh-feed="popular"]');
  const cards = feed.locator("[data-sh-card]");
  const retry = feed.locator(
    '[data-sh-feed-more="popular"]'
  );
  const sortButton = hub.locator("[data-sh-sort]");

  async function settled() {
    await expect(hub).not.toHaveAttribute(
      "aria-busy","true",{timeout:60000}
    );
  }

  await expect(hub).toBeVisible();

  await expect.poll(() => requests.length,{
    timeout:60000
  }).toBeGreaterThan(0);

  await settled();

  const initial = requests[0];

  expect(initial.sort_by).toBe("popularity.desc");
  expect(initial["vote_count.gte"]).toBe("10");
  expect(initial.include_adult).toBe("false");
  expect(initial.page).toBe("1");

  console.log("REQUEST_VERIFIED:",JSON.stringify(initial));
  console.log("PASS: Popular request parameters");

  await expect(cards).toHaveCount(0);
  await expect(feed.locator(".kg-sh-message"))
    .toContainText("Не удалось загрузить");

  console.log("PASS: Popular failure state");

  await expect(retry).toContainText("Повторить");
  await expect(retry).toBeEnabled();

  console.log("PASS: Retry control available");

  injectFailure = false;
  const before = requests.length;

  await retry.click();

  await expect.poll(() => requests.length,{
    timeout:60000
  }).toBeGreaterThan(before);

  await expect.poll(() => cards.count(),{
    timeout:60000
  }).toBeGreaterThan(0);

  expect(requests[before]).toEqual(initial);
  await expect(retry).not.toContainText("Повторить");

  console.log("PASS: Retry restores popular series");

  async function verifyOrder(sort) {
    const rows = responses.get(sort);

    expect(Array.isArray(rows)).toBe(true);
    expect(rows.length).toBeGreaterThan(0);

    const ids = await cards.evaluateAll(nodes =>
      nodes.map(n => Number(
        window.KGSeries.rawId(n.dataset.shId)
      ))
    );

    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBeLessThanOrEqual(6);
    expect(new Set(ids).size).toBe(ids.length);

    const expected = rows.map(r => Number(r.id));
    const positions = ids.map(id => expected.indexOf(id));

    console.log("POPULAR_ORDER_DIAGNOSTIC:", JSON.stringify({sort,ids,expected}));
    expect(positions.every(i => i >= 0)).toBe(true);
    expect(positions).toEqual(
      [...positions].sort((a,b) => a-b)
    );

    console.log("ORDER_VERIFIED:",JSON.stringify({
      sort,ids,positions
    }));

    return ids;
  }

  const originalIds = await verifyOrder("popularity.desc");

  console.log("PASS: Popular card identities and order");

  expect(originalIds.length).toBeLessThanOrEqual(6);

  console.log("PASS: Initial card limit");

  function plural(count, forms) {
    const n = Number(count);

    if (!(n > 0)) return "—";

    const index =
      n%100 >= 11 && n%100 <= 14 ? 2 :
      n%10 === 1 ? 0 :
      n%10 >= 2 && n%10 <= 4 ? 1 : 2;

    return `${n} ${forms[index]}`;
  }

  for (let i=0; i<originalIds.length; i++) {
    const id = originalIds[i];
    const row = details.get(id);
    const card = cards.nth(i);

    expect(row).toBeDefined();

    await expect(card.locator(".kg-sh-title"))
      .not.toHaveText("");

    const score = Number(row.vote_average)>0
      ? Number(row.vote_average).toFixed(1)
      : "—";

    await expect(card.locator(".kg-sh-score"))
      .toHaveText(new Intl.NumberFormat("ru-RU", {minimumFractionDigits: 1, maximumFractionDigits: 1}).format(Number(score)));

    const counts = card.locator(".kg-sh-counts span");

    await expect(counts).toHaveCount(2);

    await expect(counts.nth(0)).toHaveText(
      plural(row.number_of_seasons,
        ["сезон","сезона","сезонов"])
    );

    await expect(counts.nth(1)).toHaveText(
      plural(row.number_of_episodes,
        ["серия","серии","серий"])
    );

    console.log("CARD_VERIFIED:",JSON.stringify({
      id,
      score,
      seasons:row.number_of_seasons,
      episodes:row.number_of_episodes
    }));
  }

  console.log("PASS: Card titles and ratings");
  console.log("PASS: Season and episode counts");

  async function switchSort(label, sort, votes) {
    const start = requests.length;

    await sortButton.click();

    await expect.poll(() =>
      requests.slice(start).some(q => q.sort_by===sort),
      {timeout:60000}
    ).toBe(true);

    await settled();
    await expect(sortButton).toHaveText(label);

    const query = requests.slice(start)
      .find(q => q.sort_by===sort);

    expect(query["vote_count.gte"]).toBe(votes);
    expect(query.page).toBe("1");
    expect(query.include_adult).toBe("false");

    if (sort==="first_air_date.desc") {
      expect(query["first_air_date.lte"]).toBe(today());
    }

    console.log("SORT_REQUEST:",JSON.stringify(query));

    return verifyOrder(sort);
  }

  await expect(sortButton).toHaveText("Популярность");

  await switchSort("Рейтинг","vote_average.desc","100");

  console.log("PASS: Rating sorting");

  await switchSort("Новинки","first_air_date.desc","10");

  console.log("PASS: Newest sorting");

  const restored = await switchSort(
    "Популярность","popularity.desc","10"
  );

  expect(restored).toEqual(originalIds);

  console.log("PASS: Popular sorting restored");

  const dialog = page.locator("dialog.kg-film-dialog[open]");

  for (const selector of [
    ".kg-sh-art-button",
    ".kg-sh-title"
  ]) {
    const card = cards.last();
    const id = await card.getAttribute("data-sh-id");

    const opener = card.locator(selector);
     const beforeScroll = await scrollSnapshot(opener, true);
     await opener.click();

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
     await verifyScroll(opener, beforeScroll);
  }

  expect(errors,errors.join("\n")).toEqual([]);

  console.log("PASS: No JavaScript errors");
  console.log("CARDS_VERIFIED:",originalIds.length);
  console.log("RESULT: POPULAR_SERIES_ACCEPTED");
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

    const layout = rail
      ? "horizontal"
      : "vertical";

    const read = () => ({
      layout,
      x: rail ? rail.scrollLeft : null,
      y: window.scrollY,
      max: rail
        ? rail.scrollWidth - rail.clientWidth
        : null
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

    if (prepare && layout === "horizontal" &&
        last.x <= 1) {
      throw new Error(
        "Nonzero horizontal position required"
      );
    }

    if (prepare && layout === "vertical" &&
        last.y <= 100) {
      throw new Error(
        "Nonzero vertical position required"
      );
    }

    return last;
  }, prepare);
}

async function verifyScroll(button, before) {
  const after = await scrollSnapshot(button);

  console.log("SCROLL_BEFORE:", JSON.stringify(before));
  console.log("SCROLL_AFTER:", JSON.stringify(after));

  expect(after.layout).toBe(before.layout);

  if (before.layout === "horizontal") {
    expect(Math.abs(after.x-before.x))
      .toBeLessThanOrEqual(1);

    console.log("PASS: Horizontal position restored");
  } else {
    expect(after.x).toBeNull();

    console.log(
      "NOT_APPLICABLE: No horizontal overflow"
    );
  }

  expect(Math.abs(after.y-before.y))
    .toBeLessThanOrEqual(1);

  console.log("PASS: Vertical position restored");
}
