"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.09 Gold ranking recovery and cache",async({
  page,context
})=>{
  test.setTimeout(120000);

  let checks=0;
  const errors=[];

  const pass=label=>{
    checks++;
    console.log("PASS:",label);
  };

  page.on("pageerror",error=>{
    errors.push(error.message);
  });

  await installHttpMock(context);

  await context.addInitScript(key=>{
    if(location.origin==="http://127.0.0.1:4173"){
      localStorage.setItem(
        "tmdbKey",JSON.stringify(key)
      );
    }
  },API_KEY);

  const response=await page.goto("/",{
    waitUntil:"domcontentloaded"
  });

  expect(response.status()).toBe(200);

  await expect(
    page.locator("#kg-launch-splash")
  ).toHaveCount(0,{timeout:15000});

  const catalog=page.locator("#view-collections");
  const detail=page.locator("#view-collection");

  await page.locator(
    '[data-view="collections"]:visible'
  ).first().click();

  await expect(catalog).toBeVisible();

  pass("Movie catalog opened through real navigation");

  await page.locator('[data-view="home"]:visible').first().click();

  await page.locator(
    '[data-media-view="series"]:visible'
  ).first().click();

  await expect(page.locator("#kg-series-hub")).toBeVisible();

  await page.locator(
    '[data-view="collections"]:visible'
  ).first().click();

  const tvCatalog=page.locator("#view-series-collections");

  await expect(tvCatalog).toBeVisible();

  pass("TV catalogue opened through real navigation");

  const GOLD_BASE=1000000000000;
  const rawId=i=>994000+i;
  const goldId=i=>GOLD_BASE+rawId(i);

  const goldYears=[
    1990,1999,1980,1998,1970,1995,
    2000,2005,2010,2015,2012,
    2016,2020,2024,2021,0
  ];

  const goldRatings=[
    9.5,9.4,9.4,9.3,9.2,9.1,9.0,8.9,
    8.8,8.7,8.6,8.5,8.4,8.3,8.2,8.1
  ];

  const goldVotes=[
    500,300,800,400,900,250,700,600,
    200,1000,350,450,1100,550,650,750
  ];

  const goldFixtures=goldYears.map((year,index)=>{
    const i=index+1;

    const genres=[12,13].includes(i)
      ?[10765]
      :[2,8,10,15].includes(i)?[18,80]:[18];

    return {
      id:rawId(i),
      name:`Gold fixture ${i}`,
      original_name:`Gold fixture ${i}`,
      overview:`Controlled TV catalogue fixture ${i}`,
      media_type:"tv",
      adult:false,
      original_language:"en",
      origin_country:["US"],
      first_air_date:year?`${year}-01-01`:"",
      genre_ids:genres,
      vote_average:goldRatings[index],
      vote_count:goldVotes[index],
      popularity:100+i,
      poster_path:"/gold-fixture.jpg",
      backdrop_path:"/gold-fixture.jpg"
    };
  });

  const goldRequests=[];
  const requestStates=[];
  let failedPage=1;

  const fulfillGold=(route,data)=>route.fulfill({
    status:200,
    contentType:"application/json",
    headers:{
      "access-control-allow-origin":"*",
      "access-control-allow-headers":"*"
    },
    body:JSON.stringify(data)
  });

  await page.context().route(
    /\/3\/discover\/tv(?:\?|$)/,
    async route=>{

      const q=new URL(route.request().url()).searchParams;

      if(
        q.get("vote_count.gte")==="200"
        && q.get("with_type")==="2"
      ){
        return fulfillGold(route,{
          page:1,total_pages:1,total_results:0,results:[]
        });
      }

      if(
        q.get("sort_by")!=="vote_average.desc"
        ||q.get("vote_count.gte")!=="200"
        ||q.get("without_genres")!=="10763,10764,10767"
      ){
        return route.fallback();
      }

      const number=Number(q.get("page")||1);

      goldRequests.push({
        page:number,
        sort:q.get("sort_by"),
        votes:q.get("vote_count.gte"),
        excluded:q.get("without_genres")
      });


      const status=number===failedPage?503:200;

      requestStates.push({
        page:number,status
      });

      if(status===503){
        return route.fulfill({
          status:503,
          contentType:"application/json",
          headers:{
            "access-control-allow-origin":"*",
            "access-control-allow-headers":"*"
          },
          body:JSON.stringify({
            success:false,
            status_message:"Controlled Gold API outage"
          })
        });
      }

      const rows=number===1
        ?goldFixtures.slice(0,10)
        :number===2
          ?[goldFixtures[9],...goldFixtures.slice(10)]
          :[];

      return fulfillGold(route,{
        page:number,
        total_pages:2,
        total_results:16,
        results:rows
      });
    }
  );

  await page.context().route(
    /\/3\/tv\/9940\d{2}(?:\/[^?]*)?(?:\?|$)/,
    async route=>{

      const url=new URL(route.request().url());

      const match=url.pathname.match(
        /\/3\/tv\/(\d+)(?:\/(.*))?$/
      );

      if(!match)return route.fallback();

      const show=goldFixtures.find(
        row=>row.id===Number(match[1])
      );

      if(!show)return route.fallback();

      if(match[2]?.startsWith("season/")){
        return fulfillGold(route,{
          id:show.id*10,
          season_number:1,
          episodes:[]
        });
      }

      if(match[2])return route.fallback();

      return fulfillGold(route,{
        ...show,
        status:"Returning Series",
        last_air_date:show.first_air_date,
        number_of_seasons:2,
        number_of_episodes:16,
        episode_run_time:[45],
        networks:[{id:1,name:"Gold Test Network"}],
        genres:show.genre_ids.map(id=>({
          id,name:({18:"Drama",80:"Crime",10765:"Sci-Fi & Fantasy"})[id]
        })),
        production_countries:[
          {iso_3166_1:"US",name:"United States"}
        ],
        production_companies:[],
        spoken_languages:[],
        created_by:[],
        seasons:[],
        credits:{cast:[],crew:[]},
        aggregate_credits:{cast:[],crew:[]},
        videos:{results:[]},
        content_ratings:{results:[]},
        external_ids:{},
        "watch/providers":{results:{}}
      });
    }
  );


  const cacheStart=Date.parse(
    "2026-12-05T12:00:00+01:00"
  );

  await page.clock.setFixedTime(
    new Date(cacheStart)
  );

  await page.locator(
    '[data-collection-route="series-gold"]:visible'
  ).click();

  const goldRoot=page.locator(".kg-gold");
  const goldCards=goldRoot.locator(".kg-gold-card");
  const goldList=goldRoot.locator(".kg-gold-cards");
  const goldMore=goldRoot.locator("[data-gold-more]");
  const goldSort=goldRoot.locator("[data-gold-sort]");
  const goldTotal=goldRoot.locator(".kg-gold-list > header > span");

  const goldEra=id=>goldRoot.locator(`[data-gold-era="${id}"]`);
  const goldGenre=id=>goldRoot.locator(`[data-gold-genre="${id}"]`);

  const goldRanking=[1,3,2,4,5,6,7,8,9,10,11,12,13,14,15,16];

  async function exactGold(wanted,total){

    await expect(goldCards).toHaveCount(wanted.length);
    await expect(goldTotal).toHaveText(String(total));

    await expect.poll(()=>goldCards.evaluateAll(nodes=>
      nodes.map(node=>({
        id:Number(node.querySelector("[data-gold-open]").dataset.goldOpen),
        rank:node.querySelector(".kg-gold-rank").textContent.trim()
      }))
    )).toEqual(wanted.map(i=>({
      id:goldId(i),
      rank:`#${goldRanking.indexOf(i)+1}`
    })));
  }



  const retry=goldRoot.locator("[data-gold-retry]");

  const errorMessage=goldRoot.getByText(
    "Не удалось загрузить сериалы. Попробуйте ещё раз.",
    {exact:true}
  );

  const daily=goldRoot.locator(
    "[data-gold-daily] .kg-gold-title"
  );

  const progress=goldRoot.locator(
    ".kg-gold-progress progress"
  );

  const spin=goldRoot.locator("[data-gold-random]");

  const reel=goldRoot.locator("[data-gold-reel]");

  const history=()=>page.evaluate(ids=>
    ids.map(id=>({
      id,
      watched:!!window.KGIsFilmWatched(id),
      movieWatched:!!window.KGIsFilmWatched(id-1e12),
      episodes:[...window.KGSeriesDetail.readMarks(id)].sort()
    })),goldFixtures.map(f=>GOLD_BASE+f.id)
  );

  const initialHistory=await history();

  async function exactFailure(){

    await expect(goldRoot).toBeVisible();
    await expect(errorMessage).toBeVisible();
    await expect(retry).toBeVisible();
    await expect(retry).toBeEnabled();

    await expect(goldCards).toHaveCount(0);
    await expect(daily).toHaveCount(0);
    await expect(spin).toHaveCount(0);
    await expect(progress).toHaveCount(0);
    await expect(reel).toBeHidden();

    await expect(goldRoot.locator(
      "[data-gold-highlights] [data-gold-section]"
    )).toHaveCount(0);

    expect(await history()).toEqual(initialHistory);
  }

  await exactFailure();

  expect(requestStates).toEqual([
    {page:1,status:503}
  ]);

  pass("Initial HTTP 503 exposes retry without incomplete ranking");

  failedPage=2;

  await retry.click();
  await exactFailure();

  expect(requestStates).toEqual([
    {page:1,status:503},
    {page:1,status:200},
    {page:2,status:503}
  ]);

  pass("Second-page failure rejects partial ranking and preserves history");

  failedPage=0;

  await retry.click();

  await exactGold(goldRanking.slice(0,5),16);

  await expect(errorMessage).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  await expect(spin).toBeEnabled();
  await expect(progress).toHaveAttribute("max","16");
  await expect(progress).toHaveAttribute("value","0");

  expect(requestStates).toEqual([
    {page:1,status:503},
    {page:1,status:200},
    {page:2,status:503},
    {page:1,status:200},
    {page:2,status:200}
  ]);

  pass("Retry restores ranking and controls without document reload");

  for(const size of [10,15,16]){

    await goldMore.click();

    await exactGold(
      goldRanking.slice(0,size),16
    );
  }

  await expect(goldMore).toHaveCount(0);

  pass("Recovered ranking contains all sixteen exact identities");

  await goldSort.selectOption("votes");
  await goldSort.selectOption("rating");

  await exactGold(goldRanking.slice(0,5),16);

  const first=goldCards.locator(
    `[data-gold-watch="${goldId(1)}"]`
  );

  await first.click();

  const sheet=page.locator("#kg-viewing-note[open]");

  await expect(sheet).toBeVisible();

  await expect(sheet.locator("#kg-vn-title"))
    .toContainText("Gold fixture 1");

  await sheet.locator(
    '[data-date-preset="today"]'
  ).click();

  await sheet.locator(
    'button[type="submit"]'
  ).click();

  await expect(sheet).toHaveCount(0);

  const expectedHistory=initialHistory.map(r=>({
    ...r,
    watched:r.id===goldId(1)
  }));

  async function exactProgress(){

    await expect.poll(history).toEqual(expectedHistory);

    await expect(progress).toHaveAttribute("max","16");
    await expect(progress).toHaveAttribute("value","1");

    await expect(first).toHaveAttribute(
      "aria-pressed","true"
    );
  }

  await exactProgress();

  pass("Recovered catalogue supports real viewing confirmation");

  async function reopenGold(){

    await goldRoot.locator("[data-gold-back]").click();
    await expect(tvCatalog).toBeVisible();

    await page.locator(
      '[data-collection-route="series-gold"]:visible'
    ).click();

    await expect(goldRoot).toBeVisible();

    await exactGold(goldRanking.slice(0,5),16);
    await exactProgress();
  }

  await reopenGold();

  expect(requestStates.length).toBe(5);

  pass("Immediate reopen reuses recovered ranking cache");

  // A changed API response must remain unseen
  // until the existing cache expires.
  goldFixtures[0].name="Gold refreshed 1";
  goldFixtures[0].original_name="Gold refreshed 1";

  await page.clock.setFixedTime(
    new Date(cacheStart+3599000)
  );

  await reopenGold();

  expect(requestStates.length).toBe(5);

  await expect(goldCards.first()).toContainText(
    "Gold fixture 1"
  );

  pass("Cache remains valid at fifty-nine minutes fifty-nine seconds");

  await page.clock.setFixedTime(
    new Date(cacheStart+3601000)
  );

  await reopenGold();

  await expect(goldCards.first()).toContainText(
    "Gold refreshed 1"
  );

  expect(requestStates).toEqual([
    {page:1,status:503},
    {page:1,status:200},
    {page:2,status:503},
    {page:1,status:200},
    {page:2,status:200},
    {page:1,status:200},
    {page:2,status:200}
  ]);

  pass("Expired cache requests both pages and displays fresh API data");

  await reopenGold();

  expect(requestStates.length).toBe(7);

  await exactProgress();

  pass("Refreshed cache preserves viewing progress and independent histories");

  expect(errors).toEqual([]);

  pass("No JavaScript errors during recovery and cache expiry");

  expect(checks).toBe(12);

  console.log("GOLD_RECOVERY_REQUESTS:",
    JSON.stringify(requestStates));

  console.log("GOLD_RECOVERY_HISTORY:",
    JSON.stringify((await history()).filter(r=>r.watched)));

  console.log("GOLD_CACHE_BOUNDARIES:",
    JSON.stringify([3599000,3601000]));

  console.log("GOLD_PROGRESS: 1/16");
  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("GOLD_RECOVERY: PASS");
});
