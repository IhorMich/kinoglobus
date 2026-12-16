
async function preparePremieresPosition(button) {
  await button.evaluate(async el => {
    const rail = el.closest('[data-sh-feed="premieres"]');
    if (!rail) throw new Error("Premieres rail missing");

    function position() {
      const current = document.querySelector(
        '[data-sh-feed="premieres"]'
      );
      const rect = current.getBoundingClientRect();
      const cards = [...current.querySelectorAll("[data-sh-card]")];
      return {
        rail: current,
        rect,
        cards
      };
    }

    const samples = [];
    for (let i=0; i<30; i++) {
      await new Promise(resolve => setTimeout(resolve,100));
      samples.push(rail.scrollLeft);
      const tail = samples.slice(-6);
      if (tail.length===6 &&
          Math.max(...tail)-Math.min(...tail)<=1) break;
    }

    const tail = samples.slice(-6);
    if (Math.max(...tail)-Math.min(...tail)>1) {
      throw new Error("Premieres position unstable");
    }

    window.__movenPremieresPosition = null;

    el.addEventListener("click", event => {
      const current = position();
      const anchor = current.cards.find(card => {
        const rect = card.getBoundingClientRect();
        return rect.right>current.rect.left &&
               rect.left<current.rect.right;
      });

      const id = anchor?.getAttribute("data-sh-id");

      function read() {
        const now = position();
        const card = now.cards.find(
          item=>item.getAttribute("data-sh-id")===id
        );
        return {
          x: now.rail.scrollLeft,
          y: window.scrollY,
          count: now.cards.length,
          snap: getComputedStyle(now.rail).scrollSnapType,
          anchor: card
            ? card.getBoundingClientRect().left-now.rect.left
            : null
        };
      }

      window.__movenPremieresPosition = {
        id,
        before: read(),
        trusted: event.isTrusted,
        read
      };
    }, {capture:true,once:true});
  });
}

async function verifyPremieresPosition(page, beforeCount, afterCount) {
  const result = await page.evaluate(() => {
    const probe = window.__movenPremieresPosition;
    if (!probe) return null;
    return {
      id: probe.id,
      trusted: probe.trusted,
      before: probe.before,
      after: probe.read()
    };
  });

  expect(result).not.toBeNull();
  expect(result.trusted).toBe(true);
  expect(result.id).toBeTruthy();
  expect(result.before.count).toBe(beforeCount);
  expect(result.after.count).toBe(afterCount);
  expect(result.before.anchor).not.toBeNull();
  expect(result.after.anchor).not.toBeNull();

  const dx = result.after.x-result.before.x;
  const dy = result.after.y-result.before.y;
  const anchorDelta = result.after.anchor-result.before.anchor;

  console.log("FT1103_POSITION:", JSON.stringify({
    ...result, dx, dy, anchorDelta
  }));

  expect(Math.abs(dx)).toBeLessThanOrEqual(1);
  expect(Math.abs(dy)).toBeLessThanOrEqual(1);
  expect(Math.abs(anchorDelta)).toBeLessThanOrEqual(1);

  console.log("PASS: FT1103 stable premieres position",
    beforeCount, afterCount);
}


async function scrollSnapshot(button) {
  return button.evaluate(el => {
    const rails = [];
    let node = el.parentElement;

    while (node && node !== document.body) {
      if (node.scrollWidth > node.clientWidth + 2) {
        rails.push({
          tag: node.tagName,
          className: String(node.className),
          left: node.scrollLeft,
          width: node.clientWidth,
          scrollWidth: node.scrollWidth
        });
      }
      node = node.parentElement;
    }

    return {
      x: window.scrollX,
      y: window.scrollY,
      rails
    };
  });
}

async function observeScroll(button) {
  await button.scrollIntoViewIfNeeded();
  await button.evaluate(el => {
    const nodes = [];
    let node = el.parentElement;

    while (node && node !== document.body) {
      if (node.scrollWidth > node.clientWidth + 2) {
        nodes.push(node);
      }
      node = node.parentElement;
    }

    window.__movenScrollProbe = nodes.map(node => ({
      node,
      parent: node.parentElement,
      className: String(node.className),
      left: node.scrollLeft
    }));

    window.__movenScrollY = null;
    window.__movenScrollTrusted = false;

    el.addEventListener("click", event => {
      window.__movenScrollY = window.scrollY;
      window.__movenScrollTrusted = event.isTrusted;

      for (const item of window.__movenScrollProbe) {
        item.left = item.node.scrollLeft;
      }
    }, {capture:true, once:true});
  });

  console.log(
    "SCROLL_BEFORE:",
    JSON.stringify(await scrollSnapshot(button))
  );
}

async function reportScroll(page) {
  const result = await page.evaluate(async () => {
    if (!window.__movenScrollTrusted ||
        !Number.isFinite(window.__movenScrollY)) {
      throw new Error("Missing trusted click position");
    }

    const samples = [];

    function measure() {
      return {
        y: window.scrollY,
        rails: (window.__movenScrollProbe || []).map(item => {
          const current = item.node.isConnected
            ? item.node
            : Array.from(item.parent?.children || [])
                .find(node =>
                  String(node.className) === item.className
                );

          return current ? {
            left: current.scrollLeft,
            width: current.scrollWidth,
            clientWidth: current.clientWidth
          } : null;
        })
      };
    }

    for (let i = 0; i < 10; i++) {
      await new Promise(resolve => setTimeout(resolve, 150));
      samples.push(measure());
    }

    const tail = samples.slice(-4);
    const stable = tail.every(
      sample => JSON.stringify(sample) === JSON.stringify(tail[0])
    );

    if (!stable) {
      throw new Error(
        "Scroll did not stabilize: " + JSON.stringify(samples)
      );
    }

    return {
      verticalBefore: window.__movenScrollY,
      verticalAfter: window.scrollY,
      rails: (window.__movenScrollProbe || [])
        .map(item => {
          const current = item.node.isConnected
            ? item.node
            : Array.from(item.parent?.children || [])
                .find(node =>
                  String(node.className) === item.className
                );

          return {
            className: item.className,
            before: item.left,
            after: current?.scrollLeft ?? null,
            delta: current
              ? current.scrollLeft - item.left
              : null,
            resolved: Boolean(current)
          };
        })
    };
  });

  console.log("SCROLL_AFTER:", JSON.stringify(result));

  if (Math.abs(result.verticalAfter - result.verticalBefore) > 1) {
    throw new Error(
      "Unexpected vertical displacement: " + JSON.stringify(result)
    );
  }

  console.log("PASS: Stable vertical scroll position");
}
const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-02.10 scroll diagnostic complete TV pagination", async ({
  page, context
}) => {
  test.setTimeout(180000);

  const errors = [];
  const requests = [];
  page.on("pageerror", e => errors.push(e.message));

  const base = createCatalogHttpMock();

  const ids = Array.from(
    {length:17}, (_,i) => 920001+i
  );

  const reply = (result, body) => ({
    ...result,
    status:200,
    body:JSON.stringify(body)
  });

  await installHttpMock(context, {
    mock:{
      async dispatch(request) {
        const url = new URL(request.url);
        const result = await base.dispatch(request);

        if (result.status !== 200) return result;

        if (url.pathname === "/3/discover/tv") {
          const q = url.searchParams;
          const pageNumber = Number(q.get("page") || 1);

          const keys = new Set(["api_key","language","include_adult","sort_by","vote_count.gte","page","air_date.gte","air_date.lte"]);
          if ([...q.keys()].some(key => !keys.has(key))) return result;
          if (q.get("sort_by") === "vote_average.desc" && q.get("vote_count.gte") !== "200") return result;
          const kind = q.has("air_date.gte")
            ? (q.get("air_date.gte") ===
               new Date().toISOString().slice(0,10)
               ? "schedule" : "premieres")
            : q.get("sort_by") === "vote_average.desc"
              ? "top" : "popular";

          requests.push({kind,page:pageNumber});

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
            ? [...ids.slice(0,12),ids[2]]
            : pageNumber === 2
              ? [ids[4],...ids.slice(12),ids[15]]
              : [];

          return reply(result,{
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

        if (match && ids.includes(Number(match[1]))) {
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

        return result;
      }
    }
  });

  await context.addInitScript(key => {
    localStorage.setItem("tmdbKey",JSON.stringify(key));
    localStorage.setItem("kgSeriesMode","original");
  },API_KEY);

  await page.goto("/",{
    waitUntil:"domcontentloaded"
  });

  await expect(page.locator("#kg-launch-splash"))
    .toHaveCount(0,{timeout:15000});

  await page.locator("#kg-mode-series").click();

  const hub = page.locator("#kg-series-hub");

  await expect(hub).toBeVisible();

  await expect(hub).not.toHaveAttribute(
    "aria-busy","true",{timeout:60000}
  );

  for (const kind of [
    "top","premieres","popular","schedule"
  ]) {
    const feed = hub.locator(
      `[data-sh-feed="${kind}"]`
    );

    const cards = feed.locator("[data-sh-card]");

    const more = feed.locator(
      `[data-sh-feed-more="${kind}"]`
    );

    const readIds = () => cards.evaluateAll(
      elements => elements.map(
        el => el.getAttribute("data-sh-id")
      )
    );

    const actualRawIds = async () => {
      const current = await readIds();

      return page.evaluate(
        values => values.map(
          id => Number(window.KGSeries.rawId(id))
        ),
        current
      );
    };

    const initialCount = kind === "top" ? 8 : 6;
    const expandedCount = initialCount + 6;
    if (kind === "schedule") await feed.scrollIntoViewIfNeeded();
    await expect(cards).toHaveCount(initialCount,{
      timeout:30000
    });

    const initial = await actualRawIds();

    expect(new Set(initial).size).toBe(initialCount);
    expect(initial.every(id=>ids.includes(id)))
      .toBe(true);

    console.log("PASS: Exact initial unique cards",kind,initialCount);

    await expect(more).toBeEnabled();

    await observeScroll(more);
    if (kind === "premieres") {
      await preparePremieresPosition(more);
    }
    await more.click();
    if (kind === "premieres") {
      await expect(cards).toHaveCount(expandedCount,{timeout:30000});
    }
    await reportScroll(page);
    if (kind === "premieres") {
      await verifyPremieresPosition(page,initialCount,expandedCount);
    }

    await expect(cards).toHaveCount(expandedCount,{
      timeout:30000
    });

    const expanded = await actualRawIds();

    expect(expanded.slice(0,initialCount)).toEqual(initial);
    expect(new Set(expanded).size).toBe(expandedCount);

    console.log("PASS: Six-card expansion",kind,initialCount,expandedCount);
    console.log("PASS: Initial order preserved",kind);

    await expect(more).toBeEnabled();

    await observeScroll(more);
    if (kind === "premieres") {
      await preparePremieresPosition(more);
    }
    await more.click();
    if (kind === "premieres") {
      await expect(cards).toHaveCount(17,{timeout:30000});
    }
    await reportScroll(page);
    if (kind === "premieres") {
      await verifyPremieresPosition(page,expandedCount,17);
    }

    await expect(cards).toHaveCount(17,{
      timeout:30000
    });

    const complete = await actualRawIds();

    expect(new Set(complete).size).toBe(17);

    expect([...complete].sort((a,b)=>a-b))
      .toEqual(ids);

    console.log("PASS: Exact 17 unique identities",kind);

    if (kind !== "schedule") {
      expect(complete.slice(0,expandedCount)).toEqual(expanded);
      console.log("PASS: Expanded order preserved",kind);
    } else {
      expect(expanded.every(id=>complete.includes(id)))
        .toBe(true);
      console.log("PASS: Previous episodes preserved",kind);
    }

    await expect(more).toHaveCount(0);

    console.log("PASS: More removed after exhaustion",kind);
    console.log("FINAL_IDS:",kind,JSON.stringify(complete));
  }

  for (const kind of [
    "top","premieres","popular","schedule"
  ]) {
    const pages = requests
      .filter(x=>x.kind===kind)
      .map(x=>x.page);

    expect(pages).toEqual([1,2]);

    console.log("PASS: Exact two API pages",kind);
  }

  expect(errors).toEqual([]);

  console.log("PASS: No JavaScript errors");
  console.log("RESULT: COMPLETE_TV_PAGINATION_PASS");
});
