"use strict";

const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-02.05 theatrical releases and recovery",
  async ({page, context}) => {

  test.setTimeout(120000);

  const errors = [];
  const requests = [];
  const upcomingRequests = [];
  const received = new Map();
  const base = createCatalogHttpMock();

  let mode = "failure";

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

  await installHttpMock(context, {
    mock: {
      async dispatch(input) {
        const url = new URL(input.url);
        const q = url.searchParams;

        const theatrical =
          url.pathname === "/3/discover/movie" &&
          q.get("with_release_type") === "3|2";

        const upcoming = theatrical &&
          q.get("release_date.gte") === day(1);

        if (upcoming) {
          upcomingRequests.push(Object.fromEntries(q));
        }

        const cinema = theatrical &&
          !upcoming;

        if (cinema) {
          requests.push(Object.fromEntries(q));

          if (mode === "failure") {
            return {networkAbort:true};
          }
        }

        let result = await base.dispatch(input);

        if (cinema && result.status === 200 &&
            mode === "success") {
          const payload = JSON.parse(result.body);
          const originals = payload.results;

          if (originals.length > 0) {
            const extra = Array.from(
              {length:17},
              (_,i) => ({
                ...originals[0],
                id: 975001+i,
                title: `Scroll fixture ${i+1}`,
                original_title: `Scroll fixture ${i+1}`
              })
            );

            payload.results = [...extra, ...originals];
            payload.total_results = payload.results.length;
            payload.total_pages = 1;

            result = {
              ...result,
              body: JSON.stringify(payload)
            };

            console.log(
              "EXTENDED_FIXTURE:",
              payload.results.map(f => f.id)
            );
          }
        }

        if (cinema && result.status === 200) {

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
      localStorage.setItem("tmdbKey", JSON.stringify(key));
    }
  }, API_KEY);

  const feed = page.locator("#kg-release-cinema-feed");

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

  expect(query.with_release_type).toBe("3|2");
  expect(query["release_date.gte"]).toBe(day(-21));
  expect(query["release_date.lte"]).toBe(day(0));
  expect(query.sort_by).toBe("popularity.desc");
  expect(query.include_adult).toBe("false");

  const region = await page.evaluate(
    () => window.KGLegalWatch.getEffectiveRegion()
  );

  expect(query.region || "").toBe(region || "");

  console.log("REQUEST_VERIFIED:", JSON.stringify(query));
  console.log("PASS: Theatrical release request parameters");

  await expect.poll(() => upcomingRequests.length, {
    timeout:60000
  }).toBeGreaterThan(0);

  const upcomingQuery = upcomingRequests[0];

  expect(upcomingQuery.with_release_type).toBe("3|2");
  expect(upcomingQuery["release_date.gte"]).toBe(day(1));
  expect(upcomingQuery["release_date.lte"]).toBe(day(30));
  expect(upcomingQuery.region || "").toBe(region || "");

  console.log("UPCOMING_REQUEST_VERIFIED:",
    JSON.stringify(upcomingQuery));

  console.log("PASS: Current and upcoming release requests separated");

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

  await retry.click();

  await expect.poll(() => requests.length, {
    timeout:60000
  }).toBeGreaterThan(before);

  await expect.poll(() => cards.count(), {
    timeout:60000
  }).toBeGreaterThan(0);

  expect(requests[before]).toEqual(query);

  await expect(retry).toHaveCount(0);

  console.log("PASS: Retry restores theatrical releases");

  const expected = [...received.values()]
    .filter(film => Number.isSafeInteger(film.id))
    .slice(0,7);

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
      .toHaveCount(0);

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

  console.log("PASS: No digital badges on theatrical cards");
  console.log("PASS: Card release dates");
  console.log("PASS: Card ratings and titles");


  await expandScrollFixture(
    feed,
    cards,
    feed.locator('[data-release-action="expand"]')
  );

  const first = cards.last().locator(
    '[data-release-action="film"]'
  );

  const id = await first.getAttribute("data-id");

  const beforeScroll = await scrollSnapshot(first, true);
   await first.click();

  const detail = page.locator(
    "#kg-release-cinema-detail"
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
   await detail.locator(
     '[data-act="close-film"]'
   ).first().click();

   await expect(detail).toBeHidden();

   await verifyScroll(first, beforeScroll);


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
  console.log("RESULT: CINEMA_RELEASES_ACCEPTED");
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

    if (prepare && last.x < 100) {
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


async function expandScrollFixture(feed, cards, more) {
  const initial = await cards.count();

  for (let attempt = 0; attempt < 5; attempt++) {
    if (!(await more.count())) break;

    const count = await cards.count();

    await expect(more).toBeEnabled({
      timeout:30000
    });

    await more.click();

    await expect.poll(async () =>
      await cards.count() > count ||
      !(await more.count()),
      {timeout:30000}
    ).toBe(true);
  }

  const final = await cards.count();

  expect(final).toBeGreaterThan(initial);
  expect(final).toBeGreaterThanOrEqual(17);

  console.log("EXPANDED_CARDS:", initial, final);

  const geometry = await cards.last().evaluate(node => {
    const ancestors = [];

    for (let el = node.parentElement; el;
         el = el.parentElement) {
      ancestors.push({
        className:String(el.className),
        width:el.clientWidth,
        scrollWidth:el.scrollWidth,
        overflowX:getComputedStyle(el).overflowX
      });
    }

    return ancestors;
  });

  console.log("RAIL_GEOMETRY:", JSON.stringify(geometry));

  expect(geometry.some(el =>
    el.scrollWidth-el.width >= 100 &&
    /auto|scroll/.test(el.overflowX)
  )).toBe(true);

  console.log("PASS: Real horizontal overflow established");
}
