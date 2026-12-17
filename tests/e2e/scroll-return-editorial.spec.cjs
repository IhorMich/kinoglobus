"use strict";

const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-02.10 European palette scroll restoration",
  async ({page, context}) => {

  test.setTimeout(180000);

  const errors = [];
  const requests = [];
  const received = new Map();
  const base = createCatalogHttpMock();

  let failure = true;

  page.on("pageerror", e => errors.push(e.message));

  await installHttpMock(context, {
    mock: {
      async dispatch(input) {
        const url = new URL(input.url);
        const q = url.searchParams;

        const editorial =
          url.pathname === "/3/discover/movie" &&
          q.has("with_origin_country") &&
          q.has("with_original_language") &&
          q.get("vote_count.gte") === "30" &&
          q.get("vote_average.gte") === "6.5" &&
          q.get("sort_by") === "popularity.desc";

        if (editorial) {
          requests.push(Object.fromEntries(q));

          if (failure) {
            return {networkAbort:true};
          }
        }

        const result = await base.dispatch(input);

        if (editorial && result.status === 200) {
          for (const film of JSON.parse(result.body).results) {
            received.set(Number(film.id), film);
          }
        }

        return result;
      }
    }
  });

  await context.addInitScript(key => {
    if (location.origin === "http://127.0.0.1:4173") {
      localStorage.setItem("kgGlobeQuality", "economy");
      localStorage.setItem("tmdbKey", JSON.stringify(key));
    }
  }, API_KEY);

  const editorial=require("../../daily-editorial.js");
  const initialDate = new Date("2026-12-10T12:00:00Z");
  await page.clock.setFixedTime(initialDate);

  const feature = page.locator("#kg-home-feature");

  const open = feature.locator(
    '[data-home-act="open"]'
  );

  const retry = page.locator(
    '#kg-home-europe [data-home-act="retry"]'
  );

  async function openHome() {
    const response = await page.goto("/", {
      waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(page.locator("#kg-launch-splash"))
      .toHaveCount(0, {timeout:15000});

    await expect(feature).toBeVisible({
      timeout:30000
    });
  }

  async function readCache() {
    return page.evaluate(() => {
      const raw = localStorage.getItem("kgHomeEditorial");
      return raw ? JSON.parse(raw) : null;
    });
  }

  function dayNumber(date) {
    return Math.floor(
      (Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate()
      ) - Date.UTC(date.getUTCFullYear(),0,0))
      / 86400000
    );
  }

  async function verifyDaily(date, films) {
    const number = dayNumber(date);
    const expected = editorial.get("movie",date);
    expect(expected).not.toBeNull();

    expect(expected.id).toBe(
      date.toISOString().slice(0,10)==="2026-12-10"
        ?15774
        :639933
    );

    await expect(open).toHaveAttribute(
      "data-id", String(expected.id),
      {timeout:60000}
    );

    await expect(feature.getByText(
      `Выбор дня · Программа № ${number}`,
      {exact:true}
    )).toBeVisible();

    return expected;
  }

  await openHome();

  await page.locator("#kg-home-europe").scrollIntoViewIfNeeded();
  await expect(retry).toBeVisible({
    timeout:60000
  });

  await expect(page.locator(
    '#kg-home-europe [role="status"]'
  )).not.toHaveText("");

  await expect(open).toBeVisible();

  await expect(open).toHaveAttribute(
    "data-id","15774"
  );

  console.log("PASS: Calendar survives European palette network failure");

  failure = false;

  const before = requests.length;

  await retry.click();

  await expect.poll(() => requests.length, {
    timeout:60000
  }).toBeGreaterThan(before);

  await expect(open).toBeVisible({
    timeout:60000
  });

  await expect(retry).toHaveCount(0);

  await expect(open).toHaveAttribute(
    "data-id","15774"
  );

  console.log("PASS: Retry restores European palette without changing daily movie");

  const successfulRequests = requests.slice(before);

  for (const q of successfulRequests) {
    expect(q.include_adult).toBe("false");
    expect(q["vote_count.gte"]).toBe("30");
    expect(q["vote_average.gte"]).toBe("6.5");
    expect(q.sort_by).toBe("popularity.desc");
    expect(Number(q.page || 1)).toBeLessThanOrEqual(5);
  }

  console.log("PASS: Editorial request parameters");

  await expect.poll(async()=>{
    const current=await readCache();
    return current?.films?.length||0;
  },{timeout:60000}).toBeGreaterThan(1);

  const cache = await readCache();

  expect(cache).not.toBeNull();
  expect(Array.isArray(cache.films)).toBe(true);
  expect(cache.films.length).toBeGreaterThan(1);
  expect(cache.films.length).toBeLessThanOrEqual(14);

  const ids = cache.films.map(f => Number(f.id));

  expect(new Set(ids).size).toBe(ids.length);

  for (const film of cache.films) {
    expect(received.has(Number(film.id))).toBe(true);
    expect(Number(film.vote_average)).toBeGreaterThanOrEqual(6.5);
    expect(Number(film.vote_count)).toBeGreaterThanOrEqual(30);
    expect(film._homeProductionCountries).toContain(film._cc);
    expect(film._homeProductionCountries).not.toContain("US");
  }

  console.log("PASS: Verified unique editorial candidates");

  const first = await verifyDaily(
    initialDate, cache.films
  );

  console.log("PASS: Exact approved editorial date and programme number");

  await expect(feature.locator("h3")).not.toHaveText("");

  await expect(feature.getByText(
    `★ ${new Intl.NumberFormat("ru-RU", {minimumFractionDigits:1, maximumFractionDigits:1}).format(Number(first.vote_average))}`,
    {exact:true}
  )).toBeVisible();

  await expect(feature.locator(".kg-day-poster"))
    .toBeVisible();

  await expect(feature.locator(".kg-clip3"))
    .not.toHaveText("");

  console.log("PASS: Daily card content");

  const paletteIds = await page.locator(
    "#kg-home-europe [data-home-meta]"
  ).evaluateAll(nodes =>
    nodes.map(n => Number(n.dataset.homeMeta))
  );

  expect(paletteIds.length).toBeGreaterThan(0);
  expect(paletteIds).not.toContain(Number(first.id));
  expect(new Set(paletteIds).size).toBe(paletteIds.length);

  console.log("PASS: No daily film duplicate in European palette");

  const rail = page.locator("#kg-home-europe");
  const cards = rail.locator("[data-home-meta]");

  const count = await cards.count();
  expect(count).toBeGreaterThan(1);

  const card = cards.last();
  const id = await card.getAttribute("data-home-meta");

  await card.scrollIntoViewIfNeeded();

  const snapshot = () => rail.evaluate((el,id) => {
    const card = el.querySelector(
      `[data-home-meta="${id}"]`
    );

    return {
      x:el.scrollLeft,
      max:Math.max(
        0,el.scrollWidth-el.clientWidth
      ),
      y:window.scrollY,
      anchor:card.getBoundingClientRect().top,
      ids:[...el.querySelectorAll("[data-home-meta]")]
        .map(n=>n.dataset.homeMeta)
    };
  },id);

  const stable = () => page.evaluate(async () => {
    await new Promise(resolve =>
      requestAnimationFrame(() =>
        requestAnimationFrame(resolve)
      )
    );
  });

  await stable();

  const paletteBefore = await snapshot();

  console.log("PALETTE_COUNT:",count);
  console.log("TARGET_ID:",id);
  console.log("SCROLL_BEFORE:",JSON.stringify(paletteBefore));

  const paletteHasOverflow = paletteBefore.max > 0;

  if (paletteHasOverflow) {
    expect(paletteBefore.x).toBeGreaterThan(0);
    console.log("PASS: Real horizontal overflow");
  } else {
    expect(paletteBefore.max).toBe(0);
    expect(paletteBefore.x).toBe(0);
    console.log("HORIZONTAL_NOT_APPLICABLE: All cards fit");
  }

  await card.click();

  const selected = page.locator(
    `[data-selected-film="${id}"]`
  );

  await expect(selected).toBeVisible({
    timeout:30000
  });

  console.log("PASS: Correct palette film opened");

  const dialog = page.locator(
    "dialog.kg-film-dialog[open]"
  );

  if (await dialog.count()) {
    await dialog.locator(
      "[data-kg-film-back]"
    ).click();
  } else {
    await page.locator(
      '#kg-home-europe-detail [data-act="close-film"]'
    ).click();
  }

  await expect(selected).toHaveCount(0,{
    timeout:30000
  });

  await expect(card).toBeVisible();

  await stable();

  const paletteAfter = await snapshot();

  console.log("SCROLL_AFTER:",JSON.stringify(paletteAfter));

  expect(paletteAfter.ids).toEqual(paletteBefore.ids);

  console.log("PASS: Palette identities preserved");

  if (paletteHasOverflow) {
    expect(Math.abs(paletteAfter.x-paletteBefore.x))
      .toBeLessThanOrEqual(1);

    console.log("PASS: Horizontal position restored");
  } else {
    expect(paletteAfter.max).toBe(0);
    expect(paletteAfter.x).toBe(0);

    console.log("PASS: No horizontal overflow before or after");
  }

  expect(Math.abs(paletteAfter.anchor-paletteBefore.anchor))
    .toBeLessThanOrEqual(1);

  console.log("PASS: Vertical card anchor restored");

  console.log("WINDOW_SCROLL_DELTA:",
    paletteAfter.y-paletteBefore.y);

  expect(errors,errors.join("\n")).toEqual([]);

  console.log("PASS: No JavaScript errors");
  console.log("RESULT: EDITORIAL_SCROLL_ACCEPTED");
});
