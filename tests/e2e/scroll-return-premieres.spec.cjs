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

  test.setTimeout(180000);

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

  const fixtureIds = Array.from(
    {length:17}, (_,i) => 920001+i
  );

  const reply = (result, body) => ({
    ...result,
    status:200,
    body:JSON.stringify(body)
  });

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

        let result = await base.dispatch(input);

        if (result.status !== 200) return result;

        if (premiere) {
          const pageNumber = Number(q.get("page") || 1);

          const payload = JSON.parse(result.body);
          const template = payload.results[0] || {
            name:"Pagination fixture",
            original_name:"Pagination fixture",
            original_language:"en",
            adult:false,
            genre_ids:[18],
            vote_average:8,
            vote_count:500,
            origin_country:["US"]
          };

          const selected = pageNumber === 1
            ? [...fixtureIds.slice(0,12),fixtureIds[2]]
            : pageNumber === 2
              ? [fixtureIds[4],...fixtureIds.slice(12),fixtureIds[15]]
              : [];

          result = reply(result,{
            page:pageNumber,
            total_pages:2,
            total_results:20,
            results:selected.map(id => ({
              ...template,
              id,
              name:`Pagination ${id}`,
              original_name:`Pagination ${id}`,
              adult:false
            }))
          });
        }

        const match = url.pathname.match(
          /^\/3\/tv\/(\d+)$/
        );

        if (match && fixtureIds.includes(Number(match[1]))) {
          const data = JSON.parse(result.body);
          const id = Number(match[1]);

          const today = new Date();
          const date = [
            today.getFullYear(),
            String(today.getMonth()+1).padStart(2,"0"),
            String(today.getDate()).padStart(2,"0")
          ].join("-");

          const episode = {
            id:id+100000,
            name:`Episode ${id}`,
            air_date:date,
            season_number:1,
            episode_number:1
          };

          return reply(result,{
            ...data,
            id,
            name:`Pagination ${id}`,
            original_name:`Pagination ${id}`,
            adult:false,
            last_episode_to_air:episode,
            next_episode_to_air:{...episode}
          });
        }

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

  await expandScrollFixture(
    feed,
    cards,
    feed.locator('[data-sh-feed-more="premieres"]')
  );

  const dialog = page.locator(
    "dialog.kg-film-dialog[open]"
  );

  for (const selector of [
    ".kg-sh-art-button",
    ".kg-sh-title"
  ]) {
    const card = cards.last();
    const id = await card.getAttribute("data-sh-id");

    const opener = card.locator(selector);
     await scrollSnapshot(opener, true);

     await opener.evaluate(node => {
       window.__movenReturnPosition = null;

       node.addEventListener("click", event => {
         let rail = node.parentElement;

         while (rail && !(
           rail.scrollWidth > rail.clientWidth + 2 &&
           /auto|scroll/.test(getComputedStyle(rail).overflowX)
         )) {
           rail = rail.parentElement;
         }

         if (!rail) throw new Error("Scrollable rail not found");

         window.__movenReturnPosition = {
           x: rail.scrollLeft,
           y: window.scrollY,
           max: rail.scrollWidth - rail.clientWidth,
           trusted: event.isTrusted
         };
       }, {capture:true, once:true});
     });

     await opener.click();

     const beforeScroll = await page.evaluate(
       () => window.__movenReturnPosition
     );

     expect(beforeScroll).not.toBeNull();
     expect(beforeScroll.trusted).toBe(true);
     expect(beforeScroll.x).toBeGreaterThan(1);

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

  expect(errors, errors.join("\n")).toEqual([]);

  console.log("PASS: No JavaScript errors");
  console.log("RESULT: PREMIERES_ACCEPTED");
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
  expect(initial).toBe(6);
  expect(final).toBe(17);

  const identities = await cards.evaluateAll(nodes =>
    nodes.map(node => Number(
      window.KGSeries.rawId(node.dataset.shId)
    ))
  );

  expect([...identities].sort((a,b)=>a-b))
    .toEqual(Array.from({length:17},(_,i)=>920001+i));

  await expect(more).toHaveCount(0);

  console.log("PASS: Exact 17 unique premiere identities");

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
