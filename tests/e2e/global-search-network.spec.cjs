"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

test("FT-03.01 Global search network recovery and races",
async ({page,context}) => {
  test.setTimeout(90000);

  const errors = [];
  const requests = [];
  let checks = 0;
  let recover = false;
  let releaseSlow;

  const slowGate = new Promise(resolve => {
    releaseSlow = resolve;
  });

  const pass = message => {
    checks++;
    console.log("PASS:",message);
  };

  page.on("pageerror",error =>
    errors.push(error.message)
  );

  const base = createCatalogHttpMock();

  const queries = [
    "PartialFT0301",
    "RecoveryFT0301",
    "SlowFT0301",
    "FastFT0301"
  ];

  const mock = {
    async dispatch(input) {
      const url = new URL(input.url);

      const endpoint = url.pathname.match(
        /^\/3\/search\/(movie|tv|person)$/
      );

      const query = url.searchParams.get("query");

      if (!endpoint || !queries.includes(query)) {
        return base.dispatch(input);
      }

      const kind = endpoint[1];

      const record = {
        query,
        kind,
        completed:false,
        status:null
      };

      requests.push(record);

      if(query==="SlowFT0301"){
        await slowGate;
      }

      const failed =
        (query==="PartialFT0301" && kind==="person") ||
        (query==="RecoveryFT0301" && !recover);

      record.status = failed ? 503 : 200;
      record.completed = true;

      if(failed){
        return {
          status:503,
          headers:{"content-type":"application/json"},
          body:JSON.stringify({
            status_message:"Controlled service failure"
          })
        };
      }

      let results = [];

      if(kind==="movie"){
        results=[{
          id:991201,
          title:query,
          original_title:query,
          media_type:"movie",
          adult:false,
          original_language:"en",
          release_date:"2024-01-01",
          genre_ids:[18],
          popularity:50,
          vote_average:8,
          vote_count:500,
          poster_path:null
        }];
      }

      if(kind==="tv" && query==="PartialFT0301"){
        results=[{
          id:991202,
          name:query+" Series",
          original_name:query+" Series",
          media_type:"tv",
          adult:false,
          original_language:"en",
          first_air_date:"2024-01-01",
          genre_ids:[18],
          popularity:20,
          vote_average:7,
          vote_count:300,
          poster_path:null
        }];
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

    window.__ft0301Aborts = [];

    const originalFetch = window.fetch;

    window.fetch = function(resource,options){
      const url = new URL(
        typeof resource==="string"
          ? resource
          : resource.url || String(resource),
        location.href
      );

      const signal = options?.signal || resource?.signal;

      if(
        url.pathname.includes("/search/") &&
        url.searchParams.get("query")==="SlowFT0301" &&
        signal
      ){
        const record = {
          endpoint:url.pathname,
          aborted:signal.aborted
        };

        window.__ft0301Aborts.push(record);

        signal.addEventListener("abort",()=>{
          record.aborted=true;
        },{once:true});
      }

      return originalFetch.apply(this,arguments);
    };
  },LOCAL_ORIGIN);

  const root = page.locator("#kg-global-search");
  const input = root.locator('input[type="search"]');
  const cards = root.locator("[data-kgs-item]");
  const titles = root.locator(".kgs-result-title");
  const results = root.locator("[data-kgs-results]");

  const records = query =>
    requests.filter(r=>r.query===query);

  try {
    const response = await page.goto("/",{
      waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(
      page.locator("#kg-launch-splash")
    ).toHaveCount(0,{timeout:15000});

    await page.locator(
      "[data-kg-search-open]:visible"
    ).first().click();

    await expect(root).toBeVisible();

    await input.fill("PartialFT0301");

    await expect(cards).toHaveCount(2);

    await expect(titles).toHaveText([
      "PartialFT0301",
      "PartialFT0301 Series"
    ]);

    pass("Partial failure preserves movie and TV results");

    expect(
      records("PartialFT0301")
        .map(r=>r.status).sort()
    ).toEqual([200,200,503]);

    pass("Exact partial failure verified");

    await input.fill("RecoveryFT0301");

    await expect(results).toContainText(
      "Ошибка TMDB (503)"
    );

    await expect(cards).toHaveCount(0);

    pass("Complete failure displays error without stale cards");

    expect(
      records("RecoveryFT0301")
        .map(r=>r.status)
    ).toEqual([503,503,503]);

    pass("All three endpoints failed");

    recover=true;

    await input.press("Enter");

    await expect(cards).toHaveCount(1);

    await expect(titles).toHaveText([
      "RecoveryFT0301"
    ]);

    pass("Same query recovers after service restoration");

    expect(
      records("RecoveryFT0301")
        .map(r=>r.status)
    ).toEqual([503,503,503,200,200,200]);

    pass("Recovery requests verified");

    await input.fill("SlowFT0301");

    await expect.poll(
      ()=>records("SlowFT0301").length
    ).toBe(3);

    expect(
      records("SlowFT0301")
        .every(r=>!r.completed)
    ).toBe(true);

    pass("Previous query remains in flight");

    await input.fill("FastFT0301");

    await expect(cards).toHaveCount(1);

    await expect(titles).toHaveText([
      "FastFT0301"
    ]);

    pass("New query completes before previous query");

    await expect.poll(async()=>{
      return page.evaluate(()=>
        window.__ft0301Aborts.filter(
          record=>record.aborted
        ).length
      );
    }).toBe(3);

    pass("All three previous fetch signals aborted");

    releaseSlow();

    await expect.poll(
      ()=>records("SlowFT0301")
        .filter(r=>r.completed).length
    ).toBe(3);

    await page.waitForTimeout(500);

    await expect(input).toHaveValue("FastFT0301");

    await expect(cards).toHaveCount(1);

    await expect(titles).toHaveText([
      "FastFT0301"
    ]);

    pass("Late previous responses cannot overwrite current results");

    expect(
      records("FastFT0301").map(r=>r.status)
    ).toEqual([200,200,200]);

    pass("Latest query request set verified");

    expect(errors).toEqual([]);

    pass("No JavaScript errors");

    expect(checks).toBe(12);

    console.log("CHECKS:",checks);
    console.log("RESULT: GLOBAL_SEARCH_NETWORK_PASS");

  } finally {
    releaseSlow();

    console.log(
      "REQUESTS:",
      JSON.stringify(requests,null,2)
    );

    console.log(
      "ABORT_SIGNALS:",
      JSON.stringify(
        await page.evaluate(
          ()=>window.__ft0301Aborts
        ).catch(()=>null)
      )
    );

    console.log(
      "PAGE_ERRORS:",
      JSON.stringify(errors)
    );
  }
});
