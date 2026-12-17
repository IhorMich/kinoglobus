"use strict";

const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-02.04 digital releases and recovery",
  async ({page, context}) => {

  test.setTimeout(120000);

  const errors = [];
  const requests = [];
  const received = new Map();
  const base = createCatalogHttpMock();

  let mode = "failure";

  page.on("pageerror", e => errors.push(e.message));

  // The runner may be in UTC while the emulated browser is in Warsaw.
  // Pin a Warsaw midnight boundary and calculate calendar days independently.
  await page.clock.setFixedTime(new Date("2026-12-16T23:15:00Z"));
  function day(offset) {
    return new Date(Date.UTC(2026, 11, 17 + offset)).toISOString().slice(0, 10);
  }

  await installHttpMock(context, {
    mock: {
      async dispatch(input) {
        const url = new URL(input.url);
        const q = url.searchParams;

        const digital =
          url.pathname === "/3/discover/movie" &&
          q.get("with_release_type") === "4";

        if (digital) {
          requests.push(Object.fromEntries(q));

          if (mode === "failure") {
            return {networkAbort:true};
          }
        }

        const result = await base.dispatch(input);

        if (digital && result.status === 200) {

          if (mode === "empty") {
            return {
              ...result,
              body: JSON.stringify({
                page:1,
                results:[],
                total_pages:0,
                total_results:0
              })
            };
          }

          received.clear();

          for (const film of JSON.parse(result.body).results) {
            received.set(film.id, film);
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

  const feed = page.locator("#kg-release-digital-feed");

  const cards = feed.locator(".kg-home-release-card");

  const retry = feed.locator(
    '[data-release-action="retry"]'
  );

  async function openHome() {
    const response = await page.goto("/", {
      waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(page.locator("#kg-launch-splash"))
      .toHaveCount(0, {timeout:15000});

    await expect(feed).toBeVisible({
      timeout:30000
    });
  }

  await openHome();

  await expect.poll(() => requests.length, {
    timeout:60000
  }).toBeGreaterThan(0);

  const query = requests[0];

  expect(query.with_release_type).toBe("4");
  expect(query["release_date.gte"]).toBe(day(-60));
  expect(query["release_date.lte"]).toBe(day(0));
  expect(query.sort_by).toBe("popularity.desc");
  expect(query.include_adult).toBe("false");

  const region = await page.evaluate(
    () => window.KGLegalWatch.getEffectiveRegion()
  );

  expect(query.region || "").toBe(region || "");

  console.log("REQUEST_VERIFIED:", JSON.stringify(query));
  console.log("PASS: Digital release request parameters");

  await expect(feed.locator('[role="status"]'))
    .toHaveText("Не удалось загрузить релизы.", {
      timeout:60000
    });

  await expect(cards).toHaveCount(0);
  await expect(retry).toHaveText("Повторить загрузку");
  await expect(retry).toBeEnabled();

  console.log("PASS: Network failure state");

  mode = "success";

  const before = requests.length;

  await retry.evaluate(button => button.scrollIntoView({block:"center",behavior:"instant"}));
  await retry.click({trial:true});
  await retry.click();

  await expect.poll(() => requests.length, {
    timeout:60000
  }).toBeGreaterThan(before);

  await expect.poll(() => cards.count(), {
    timeout:60000
  }).toBeGreaterThan(0);

  expect(requests[before]).toEqual(query);

  await expect(retry).toHaveCount(0);

  console.log("PASS: Retry restores digital releases");

  const expected = [...received.values()]
    .filter(film => Number.isSafeInteger(film.id))
    .slice(0,6);

  expect(expected.length).toBeGreaterThan(0);

  await expect(cards).toHaveCount(expected.length);

  const ids = await cards.evaluateAll(nodes =>
    nodes.map(node => Number(
      node.querySelector(
        '[data-release-action="film"]'
      ).dataset.id
    ))
  );

  expect(ids).toEqual(expected.map(film => film.id));

  console.log("PASS: Exact initial card identities");

  for (let i = 0; i < expected.length; i++) {
    const film = expected[i];
    const card = cards.nth(i);

    await expect(card.locator(".kg-digital-release-badge"))
      .toHaveText("Цифровой релиз");

    const button = card.locator(
      '[data-release-action="film"]'
    );

    await expect(button).toBeEnabled();

    const title = button.locator(".line-clamp-2");

    await expect(title).not.toHaveText("");

    const dateText = await page.evaluate(value => {
      const date = new Date(value + "T12:00:00");

      return Number.isNaN(+date)
        ? ""
        : date.toLocaleDateString(
            interfaceLanguage,
            {day:"numeric", month:"short"}
          );
    }, film.release_date);

    await expect(button.locator(".font-micro-caption"))
      .toHaveText(dateText);

    if (Number(film.vote_average) > 0) {
      const score = Number(film.vote_average).toLocaleString("ru-RU", {
        minimumFractionDigits: 1, maximumFractionDigits: 1
      });
      await expect(button.getByText(`★ ${score}`, {exact:true})).toBeVisible();
    }

    console.log("CARD_VERIFIED:", JSON.stringify({
      id:film.id,
      date:film.release_date,
      rating:film.vote_average
    }));
  }

  console.log("PASS: Digital release badges");
  console.log("PASS: Card release dates");
  console.log("PASS: Card ratings and titles");

  const first = cards.first().locator(
    '[data-release-action="film"]'
  );

  const id = await first.getAttribute("data-id");

  await first.click();

  const detail = page.locator(
    "#kg-release-digital-detail"
  );

  await expect(detail).toBeVisible({
    timeout:30000
  });

  await expect(detail.locator(
    ".kg-film-detail[data-selected-film]"
  )).toHaveAttribute("data-selected-film",id,{
    timeout:30000
  });

  console.log("PASS: Correct film opened",id);

  mode = "empty";

  await openHome();

  await expect(feed.locator('[role="status"]'))
    .toHaveText(
      "За этот период в выбранном регионе релизов нет.",
      {timeout:60000}
    );

  await expect(cards).toHaveCount(0);
  await expect(retry).toHaveCount(0);

  console.log("PASS: Empty release state");

  expect(errors, errors.join("\n")).toEqual([]);

  console.log("PASS: No JavaScript errors");
  console.log("CARDS_VERIFIED:", expected.length);
  console.log("RESULT: DIGITAL_RELEASES_ACCEPTED");
});
