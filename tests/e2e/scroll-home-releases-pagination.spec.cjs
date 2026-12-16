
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
  await button.evaluate(el => el.scrollIntoView({
    block: "center", inline: "nearest", behavior: "instant"
  }));
  // Avoid counting the browser's own scroll to a partially covered button.
  await button.click({trial: true});
  await button.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))
  ));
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

    window.__movenScrollY = window.scrollY;
  });

  console.log(
    "SCROLL_BEFORE:",
    JSON.stringify(await scrollSnapshot(button))
  );
}

async function reportScroll(page) {
  const result = await page.evaluate(async () => {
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

test("FT-02.10 scroll diagnostic movie releases pagination",
  async ({page,context}) => {

  test.setTimeout(120000);

  const errors = [];
  const requests = [];

  page.on("pageerror", e => errors.push(e.message));

  const base = createCatalogHttpMock();

  const fixtures = {
    digital: Array.from(
      {length:17},(_,i)=>970001+i
    ),
    cinema: Array.from(
      {length:17},(_,i)=>971001+i
    ),
    upcoming: Array.from(
      {length:17},(_,i)=>972001+i
    )
  };

  await installHttpMock(context,{
    mock:{
      async dispatch(request) {
        const url = new URL(request.url);
        const q = url.searchParams;

        const result = await base.dispatch(request);

        if (
          url.pathname !== "/3/discover/movie" ||
          !q.has("with_release_type") ||
          !q.has("release_date.gte") ||
          !q.has("release_date.lte") ||
          result.status !== 200
        ) return result;

        const type = q.get("with_release_type");

        const now = new Date();
        const today = [
          now.getFullYear(),
          String(now.getMonth()+1).padStart(2,"0"),
          String(now.getDate()).padStart(2,"0")
        ].join("-");

        const kind = type === "4"
          ? "digital"
          : type === "3|2"
            ? q.get("release_date.gte") > today
              ? "upcoming"
              : "cinema"
            : null;

        if (!kind) return result;

        const number = Number(q.get("page") || 1);

        requests.push({kind,page:number});

        const ids = fixtures[kind];

        const selected = number === 1
          ? ids.slice(0,12)
          : number === 2
            ? [
                ids[2],
                ...ids.slice(12),
                ids[15]
              ]
            : [];

        const payload = JSON.parse(result.body);

        const template = payload.results?.[0] || {
          original_language:"en",
          adult:false,
          genre_ids:[18],
          vote_average:8,
          vote_count:500,
          popularity:100,
          overview:"Pagination fixture",
          poster_path:null,
          backdrop_path:null
        };

        return {
          ...result,
          body:JSON.stringify({
            page:number,
            total_pages:2,
            total_results:19,
            results:selected.map(id=>({
              ...template,
              id,
              title:`Release ${id}`,
              original_title:`Release ${id}`,
              release_date:q.get("release_date.gte"),
              adult:false
            }))
          })
        };
      }
    }
  });

  await context.addInitScript(key=>{
    localStorage.setItem(
      "tmdbKey",JSON.stringify(key)
    );
  },API_KEY);

  await page.goto("/",{
    waitUntil:"domcontentloaded"
  });

  await expect(page.locator("#kg-launch-splash"))
    .toHaveCount(0,{timeout:15000});

  for (const kind of [
    "digital","cinema","upcoming"
  ]) {
    const feed = page.locator(
      `#kg-release-${kind}-feed`
    );

    const cards = feed.locator(
      '[data-release-action="film"]'
    );

    const more = feed.locator(
      '[data-release-action="expand"]'
    );

    const readIds = () => cards.evaluateAll(
      elements => elements.map(
        el=>Number(el.dataset.id)
      )
    );

    const expected = fixtures[kind];
    const limit = kind === "digital" ? 6 : 7;

    await expect(cards).toHaveCount(limit,{
      timeout:30000
    });

    const initial = await readIds();

    expect(initial).toEqual(
      expected.slice(0,limit)
    );

    console.log(
      "PASS: Exact initial identities",kind
    );

    await expect(more).toHaveCount(1);
    await expect(more).toBeEnabled();

    console.log("PASS: Initial More button",kind);

    await observeScroll(more);
    await more.click();
    await reportScroll(page);

    await expect(cards).toHaveCount(12);

    const expanded = await readIds();

    expect(expanded).toEqual(
      expected.slice(0,12)
    );

    console.log(
      "PASS: First page fully expanded",kind
    );

    expect(expanded.slice(0,limit))
      .toEqual(initial);

    console.log(
      "PASS: Initial identities preserved",kind
    );

    expect(requests.filter(x=>x.kind===kind)
      .map(x=>x.page)).toEqual([1]);

    console.log(
      "PASS: No premature next page request",kind
    );

    await expect(more).toBeEnabled();
    await observeScroll(more);
    await more.click();
    await reportScroll(page);

    await expect(cards).toHaveCount(17,{
      timeout:30000
    });

    const complete = await readIds();

    expect(complete).toEqual(expected);

    console.log(
      "PASS: Exact final 17 identities",kind
    );

    expect(new Set(complete).size).toBe(17);

    console.log(
      "PASS: Cross-page duplicates excluded",kind
    );

    expect(complete.slice(0,12))
      .toEqual(expanded);

    console.log(
      "PASS: Previous page identities preserved",kind
    );

    expect(requests.filter(x=>x.kind===kind)
      .map(x=>x.page)).toEqual([1,2]);

    console.log(
      "PASS: Exact two API pages",kind
    );

    await expect(more).toHaveCount(0);

    console.log(
      "PASS: More removed after exhaustion",kind
    );

    console.log(
      "FINAL_IDS:",kind,JSON.stringify(complete)
    );
  }

  expect(errors).toEqual([]);

  console.log("PASS: No JavaScript errors");
  console.log("RESULT: RELEASES_PAGINATION_PASS");
});
