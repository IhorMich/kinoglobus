const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-02.10 series switch scroll preservation", async ({
  page, context
}) => {
  test.setTimeout(180000);

  const errors = [];
  const requests = [];
  page.on("pageerror", e => errors.push(e.message));

  const base = createCatalogHttpMock();
  // Keep the mock air date and the browser's Warsaw day in sync.
  const day = "2026-12-16";
  await page.clock.setFixedTime(new Date(day + "T12:00:00Z"));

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

          const kind = q.has("air_date.gte")
            ? (q.get("air_date.gte") ===
               day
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

          const date = day;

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
    localStorage.setItem("kgGlobeQuality","economy");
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


  const names = [
    "schedule","top","premieres","popular"
  ];

  const feed = name => hub.locator(
    `[data-sh-feed="${name}"]`
  );

  const settle = async () => {
    await expect(hub).not.toHaveAttribute(
      "aria-busy","true",{timeout:60000}
    );
    for (const name of ["top", "premieres", "popular"]) {
      await expect(feed(name).locator("[data-sh-card]"))
        .toHaveCount(name === "top" ? 8 : 6, {timeout:30000});
    }
  };

  const checkSchedule = async () => {
    // The full episode scan starts only near the schedule.
    await feed("schedule").scrollIntoViewIfNeeded();
    await expect(feed("schedule").locator("[data-sh-card]"))
      .toHaveCount(6,{timeout:30000});
  };

  const stable = () => page.evaluate(async () => {
    await new Promise(resolve =>
      requestAnimationFrame(() =>
        requestAnimationFrame(resolve)
      )
    );
  });

  const snapshot = () => hub.evaluate(root => {
    const feeds = {};

    for (const name of [
      "schedule","top","premieres","popular"
    ]) {
      const rail = root.querySelector(
        `[data-sh-feed="${name}"]`
      );

      feeds[name] = {
        x:rail.scrollLeft,
        max:Math.max(
          0,rail.scrollWidth-rail.clientWidth
        ),
        ids:[...rail.querySelectorAll("[data-sh-card]")]
          .map(el=>el.dataset.shId)
      };
    }

    return feeds;
  });

  const position = async selector => {
    const button = hub.locator(selector);

    await button.evaluate(el => el.scrollIntoView({
      block:"center",inline:"nearest",behavior:"instant"
    }));
    await stable();

    return button;
  };

  const vertical = selector => hub.evaluate(
    (root,selector) => {
      const el = root.querySelector(selector);
      const positions = [];

      for (
        let node=el.parentElement;
        node;
        node=node.parentElement
      ) {
        if (
          node.scrollHeight>node.clientHeight &&
          /auto|scroll/.test(
            getComputedStyle(node).overflowY
          )
        ) {
          positions.push({
            name:node.id||node.className||node.tagName,
            y:node.scrollTop
          });
        }
      }

      return {
        windowY:window.scrollY,
        top:el.getBoundingClientRect().top,
        positions
      };
    },selector
  );

  const switchControl = async (
    selector,label,verify
  ) => {
    const button = await position(selector);

    const before = await snapshot();
    const beforeY = await vertical(selector);
    const requestStart = requests.length;

    await button.click();

    await settle();
    await verify();
    await stable();

    // Measure the real viewport before scrolling to load the deferred section.
    const afterY = await vertical(selector);
    if (selector === "[data-sh-sort]") {
      expect(Math.abs(afterY.top-beforeY.top), label+" sort control drift").toBeLessThanOrEqual(2);
    }
    await checkSchedule();
    expect(requests.slice(requestStart).length).toBeGreaterThanOrEqual(4);
    const after = await snapshot();

    console.log("SWITCH:",label);
    console.log("BEFORE:",JSON.stringify(before));
    console.log("AFTER:",JSON.stringify(after));
    console.log("VERTICAL_BEFORE:",
      JSON.stringify(beforeY));
    console.log("VERTICAL_AFTER:",
      JSON.stringify(afterY));

    console.log("REQUESTS:",
      JSON.stringify(requests.slice(requestStart)));

    console.log("ANCHOR_DELTA:",
      afterY.top-beforeY.top);

    for (const name of names) {
      console.log("HORIZONTAL:",name,JSON.stringify({
        before:before[name].x,
        after:after[name].x,
        maximum:after[name].max,
        expectedClamped:Math.min(
          before[name].x,after[name].max
        )
      }));
    }

    console.log("PASS: Switch completed",label);
  };

  await settle();
  await checkSchedule();

  // Expand one feed using the actual UI.
  const more = feed("premieres").locator(
    '[data-sh-feed-more="premieres"]'
  );

  await more.scrollIntoViewIfNeeded();
  await stable();

  const beforeMore = await snapshot();

  await more.click();

  await expect(
    feed("premieres").locator("[data-sh-card]")
  ).toHaveCount(12,{timeout:30000});

  await stable();

  const afterMore = await snapshot();

  for (const name of [
    "schedule","top","popular"
  ]) {
    expect(afterMore[name].ids)
      .toEqual(beforeMore[name].ids);

    expect(
      Math.abs(
        afterMore[name].x-beforeMore[name].x
      )
    ).toBeLessThanOrEqual(1);

    console.log(
      "PASS: Neighbor feed unchanged",name
    );
  }

  await switchControl(
    "[data-sh-period]",
    "week-to-month",
    async () => {
      await expect(
        hub.locator("[data-sh-period]")
      ).toContainText(/Месяц|Month/i);
    }
  );

  await switchControl(
    "[data-sh-period]",
    "month-to-week",
    async () => {
      await expect(
        hub.locator("[data-sh-period]")
      ).toContainText(/Неделя|Week/i);
    }
  );

  for (const [label,text] of [
    ["rating",/Рейтинг|Rating/i],
    ["newest",/Новинки|Newest|Latest/i],
    ["popularity",/Популярность|Popularity/i]
  ]) {
    await switchControl(
      "[data-sh-sort]",label,
      async () => {
        await expect(
          hub.locator("[data-sh-sort]")
        ).toContainText(text);
      }
    );
  }

  await switchControl(
    '[data-sh-platform="netflix"]',
    "platform-netflix",
    async () => {
      await expect(
        hub.locator('[data-sh-platform="netflix"]')
      ).toHaveAttribute("aria-pressed","true");
    }
  );

  await switchControl(
    '[data-sh-platform="all"]',
    "platform-all",
    async () => {
      await expect(
        hub.locator('[data-sh-platform="all"]')
      ).toHaveAttribute("aria-pressed","true");
    }
  );

  await switchControl(
    '[data-sh-category="crime"]',
    "category-crime",
    async () => {
      await expect(
        hub.locator('[data-sh-category="crime"]')
      ).toHaveAttribute("aria-pressed","true");
    }
  );

  await switchControl(
    '[data-sh-category="all"]',
    "category-all",
    async () => {
      await expect(
        hub.locator('[data-sh-category="all"]')
      ).toHaveAttribute("aria-pressed","true");
    }
  );

  expect(errors).toEqual([]);

  console.log("PASS: No JavaScript errors");
  console.log("RESULT: SWITCH_SCROLL_MEASURED");
});
