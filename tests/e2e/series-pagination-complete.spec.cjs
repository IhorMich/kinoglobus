const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-02.09 complete TV pagination", async ({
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
  expect(requests.filter(({kind}) => kind === "schedule")).toHaveLength(0);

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

    await more.click();

    await expect(cards).toHaveCount(expandedCount,{
      timeout:30000
    });

    const expanded = await actualRawIds();

    expect(expanded.slice(0,initialCount)).toEqual(initial);
    expect(new Set(expanded).size).toBe(expandedCount);

    console.log("PASS: Six-card expansion",kind,initialCount,expandedCount);
    console.log("PASS: Initial order preserved",kind);

    await expect(more).toBeEnabled();

    await more.click();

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
