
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

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

for (const media of ["movie","tv"]) {
  test(`FT-02.10 scroll diagnostic recommendation pagination ${media}`,
    async ({page,context}) => {

    test.setTimeout(90000);

    const errors = [];
    page.on("pageerror", e => errors.push(e.message));

    await installHttpMock(context);

    await context.addInitScript(key => {
      localStorage.setItem("tmdbKey",JSON.stringify(key));
      localStorage.setItem("kgSeriesMode","original");
    },API_KEY);

    await page.goto("/",{
      waitUntil:"domcontentloaded"
    });

    await expect(page.locator("#kg-launch-splash"))
      .toHaveCount(0,{timeout:15000});

    if (media === "tv") {
      await page.locator("#kg-mode-series").click();

      const hub = page.locator("#kg-series-hub");

      await expect(hub).toBeVisible();

      await expect(hub).not.toHaveAttribute(
        "aria-busy","true",{timeout:60000}
      );
    }

    const section = page.locator(
      media === "movie"
        ? "#kg-home-personal-movie"
        : "#kg-home-personal-tv"
    );

    const cards = section.locator(
      '[data-recommendation-action="film"]'
    );

    const more = section.locator(
      '[data-recommendation-action="more"]'
    );

    const readIds = () => cards.evaluateAll(
      elements => elements.map(el => el.dataset.id)
    );

    const fixture = await page.evaluate(media => {
      const isTV = media === "tv";

      const rows = Array.from({length:29},(_,i) => ({
        id:980001+i,
        media_type:media,
        title:`Pagination movie ${i+1}`,
        original_title:`Pagination movie ${i+1}`,
        name:`Pagination series ${i+1}`,
        original_name:`Pagination series ${i+1}`,
        original_language:"en",
        release_date:"2024-01-01",
        first_air_date:"2024-01-01",
        vote_average:8,
        vote_count:500,
        popularity:100-i,
        genre_ids:[18],
        origin_country:["US"],
        adult:false,
        poster_path:null,
        backdrop_path:null,
        number_of_seasons:1,
        number_of_episodes:8
      }));

      const expected = rows.map(row =>
        String(isTV
          ? window.KGSeries.normalize(row).id
          : row.id)
      );

      const input = [
        ...rows.slice(0,5),
        {...rows[2]},
        ...rows.slice(5,15),
        {...rows[7]},
        ...rows.slice(15),
        {...rows[28]}
      ];

      const ui = window.KGHomeRecommendations;

      if (isTV) {
        ui.hideSeries();
        ui.showSeries(input);
      } else {
        ui.hideMovie();
        ui.showMovie(input);
      }

      return {
        expected,
        inputCount:input.length
      };
    },media);

    expect(fixture.inputCount).toBe(32);
    expect(new Set(fixture.expected).size).toBe(29);

    console.log("PASS: Controlled duplicate fixture",media);

    await expect(section).toBeVisible();
    await expect(cards).toHaveCount(12);

    const initial = await readIds();

    expect(initial).toEqual(
      fixture.expected.slice(0,12)
    );

    console.log("PASS: Exact initial 12 cards",media);

    await expect(more).toHaveCount(1);
    await expect(more).toBeEnabled();

    console.log("PASS: Initial More button",media);

    await observeScroll(more);
    await more.click();
    await reportScroll(page);

    await expect(cards).toHaveCount(24);

    const expanded = await readIds();

    expect(expanded).toEqual(
      fixture.expected.slice(0,24)
    );

    console.log("PASS: Expansion 12 to 24",media);

    expect(expanded.slice(0,12)).toEqual(initial);

    console.log("PASS: Initial identities preserved",media);

    expect(new Set(expanded).size).toBe(24);

    console.log("PASS: No duplicates after expansion",media);

    await expect(more).toBeEnabled();
    await observeScroll(more);
    await more.click();
    await reportScroll(page);

    await expect(cards).toHaveCount(29);

    const complete = await readIds();

    expect(complete).toEqual(fixture.expected);
    expect(new Set(complete).size).toBe(29);

    console.log("PASS: Exact 29 unique identities",media);

    expect(complete.slice(0,24)).toEqual(expanded);

    console.log("PASS: Expanded identities preserved",media);

    await expect(more).toHaveCount(0);

    console.log("PASS: More removed after exhaustion",media);

    expect(errors).toEqual([]);

    console.log("PASS: No JavaScript errors",media);
    console.log("FINAL_IDS:",JSON.stringify(complete));
    console.log("RESULT: RECOMMENDATION_PAGINATION_PASS",media);
  });
}
