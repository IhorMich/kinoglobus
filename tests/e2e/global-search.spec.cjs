"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

test("FT-03.01 Global search results and controls",
async ({page,context}) => {
  test.setTimeout(90000);

  const errors = [];
  const requests = [];
  let checks = 0;

  const pass = message => {
    checks++;
    console.log("PASS:",message);
  };

  page.on("pageerror",error =>
    errors.push(error.message)
  );

  const base = createCatalogHttpMock();

  const movie = {
    id:991101,
    title:"Atlas",
    original_title:"Atlas",
    media_type:"movie",
    adult:false,
    original_language:"en",
    release_date:"2024-01-01",
    genre_ids:[18],
    popularity:10,
    vote_average:8,
    vote_count:500,
    poster_path:null
  };

  const tv = {
    id:991102,
    name:"Atlas Series",
    original_name:"Atlas Series",
    title:"Atlas Series",
    original_title:"Atlas Series",
    media_type:"tv",
    adult:false,
    original_language:"en",
    first_air_date:"2024-01-01",
    genre_ids:[18],
    popularity:20,
    vote_average:7,
    vote_count:400,
    poster_path:null
  };

  const people = [
    ["Atlas Director","Directing",90],
    ["Atlas Actor","Acting",80],
    ["Atlas Producer","Production",70]
  ].map(([name,department,popularity],i)=>({
    id:991110+i,
    name,
    original_name:name,
    known_for_department:department,
    popularity,
    adult:false,
    profile_path:null,
    known_for:[]
  }));

  const mock = {
    async dispatch(input) {
      const url = new URL(input.url);
      const endpoint = url.pathname.match(
        /^\/3\/search\/(movie|tv|person)$/
      );

      const query = url.searchParams.get("query");

      if (!endpoint ||
          !["Atlas","NoSuchFT0301"].includes(query)) {
        return base.dispatch(input);
      }

      const kind = endpoint[1];

      requests.push({
        kind,
        query,
        language:url.searchParams.get("language"),
        page:url.searchParams.get("page")
      });

      let results = [];

      if(query==="Atlas"){
        if(kind==="movie") results=[movie];
        if(kind==="tv") results=[tv];
        if(kind==="person") results=people;
      }

      return {
        status:200,
        headers:{"content-type":"application/json"},
        body:JSON.stringify({
          page:1,
          results,
          total_pages:1,
          total_results:results.length
        })
      };
    }
  };

  await installHttpMock(context,{mock});

  await page.addInitScript(origin=>{
    if(location.origin!==origin)return;

    localStorage.setItem(
      "tmdbKey",
      JSON.stringify("moven-test-key")
    );

    localStorage.removeItem("kgSearchHistory.v1");
  },LOCAL_ORIGIN);

  const root = page.locator("#kg-global-search");
  const input = root.locator('input[type="search"]');
  const cards = root.locator("[data-kgs-item]");
  const titles = root.locator(".kgs-result-title");

  try {
    const response = await page.goto("/",{
      waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(
      page.locator("#kg-launch-splash")
    ).toHaveCount(0,{timeout:15000});

    await expect(root).toBeHidden();

    await page.locator(
      "[data-kg-search-open]:visible"
    ).first().click();

    await expect(root).toBeVisible();
    pass("Global search opens");

    await input.fill("A");

    await expect(
      root.locator("[data-kgs-results]")
    ).toContainText("Введите минимум две буквы");

    await expect(cards).toHaveCount(0);
    pass("Minimum query length");

    await input.fill("Atlas");

    await expect(cards).toHaveCount(5);

    expect(
      requests.filter(r=>r.query==="Atlas")
        .map(r=>r.kind).sort()
    ).toEqual(["movie","person","tv"]);

    pass("Three independent search endpoints");

    expect(
      requests.every(r=>r.page==="1")
    ).toBe(true);

    pass("Search page parameter");

    await expect(titles).toHaveText([
      "Atlas",
      "Atlas Director",
      "Atlas Actor",
      "Atlas Producer",
      "Atlas Series"
    ]);

    pass("Exact match first, popularity second");

    await expect(
      cards.first().locator(".kgs-exact")
    ).toHaveText("Точное совпадение");

    pass("Exact match indicator");

    await expect(
      cards.first()
    ).toContainText("Фильм");

    await expect(
      cards.last()
    ).toContainText("Сериал");

    pass("Movie and TV result types");

    for(const [role,title] of [
      ["Directing","Atlas Director"],
      ["Acting","Atlas Actor"],
      ["Production","Atlas Producer"]
    ]){
      const button = root.locator(
        `[data-kgs-filter="${role}"]`
      );

      await button.click();

      await expect(button).toHaveAttribute(
        "aria-pressed","true"
      );

      await expect(cards).toHaveCount(1);
      await expect(titles).toHaveText([title]);

      pass("Profession filter "+role);
    }

    await root.locator(
      '[data-kgs-filter="all"]'
    ).click();

    await expect(cards).toHaveCount(5);
    pass("All results restored");

    expect(
      requests.filter(r=>r.query==="Atlas")
    ).toHaveLength(3);

    pass("Profession filters use loaded results");

    await root.locator("[data-kgs-clear]").click();

    await expect(input).toHaveValue("");
    await expect(cards).toHaveCount(0);

    pass("Clear query");

    await input.fill("NoSuchFT0301");
    await input.press("Enter");

    await expect(
      root.locator("[data-kgs-results]")
    ).toContainText("Ничего не нашлось");

    await expect(cards).toHaveCount(0);
    pass("Empty results");

    await expect(
      root.locator("[data-kgs-recent]")
    ).toHaveText("NoSuchFT0301");

    pass("Submitted query saved in history");

    await root.locator("[data-kgs-clear]").click();

    await root.locator("[data-kgs-recent]").click();

    await expect(input).toHaveValue("NoSuchFT0301");

    await expect(
      root.locator("[data-kgs-results]")
    ).toContainText("Ничего не нашлось");

    await expect(
      root.locator("[data-kgs-recent]")
    ).toHaveCount(1);

    pass("Repeat history query without duplicates");

    await root.locator(
      "[data-kgs-history-delete]"
    ).click();

    await expect(
      root.locator("[data-kgs-recent]")
    ).toHaveCount(0);

    await expect(
      root.locator(".kgs-history")
    ).toBeHidden();

    pass("Delete individual history entry");

    await root.locator("[data-kgs-clear]").click();

    await input.fill("NoSuchFT0301");
    await input.press("Enter");

    await expect(
      root.locator("[data-kgs-recent]")
    ).toHaveCount(1);

    await root.locator(
      "[data-kgs-history-clear]"
    ).click();

    await expect(
      root.locator("[data-kgs-recent]")
    ).toHaveCount(0);

    pass("Clear complete search history");

    await root.locator("[data-kgs-close]").click();

    await expect(root).toBeHidden();
    pass("Close search");

    await page.locator(
      "[data-kg-search-open]:visible"
    ).first().click();

    await expect(root).toBeVisible();
    await expect(input).toHaveValue("");
    await expect(cards).toHaveCount(0);

    await expect(
      root.locator('[data-kgs-filter="all"]')
    ).toHaveAttribute("aria-pressed","true");

    pass("Reopen search with clean state");

    await input.fill("Atlas");

    await expect(cards).toHaveCount(5);
    pass("Repeated search succeeds");

    expect(errors).toEqual([]);
    pass("No JavaScript errors");

    expect(checks).toBe(22);

    console.log("CHECKS:",checks);
    console.log("RESULT: GLOBAL_SEARCH_PILOT_PASS");

  } finally {
    console.log(
      "SEARCH_REQUESTS:",
      JSON.stringify(requests,null,2)
    );

    console.log(
      "PAGE_ERRORS:",
      JSON.stringify(errors)
    );

    console.log(
      "FINAL_DOM:",
      await root.innerText().catch(()=>null)
    );
  }
});
