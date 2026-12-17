"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.09 Gold daily and viewing progress",async({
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
      localStorage.setItem("kgGlobeQuality", "economy");
      (sessionStorage.getItem("movenGoldReload")!=="1") && localStorage.setItem(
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


  await page.clock.setFixedTime(
    new Date("2026-12-05T12:00:00+01:00")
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

  await expect(goldRoot).toBeVisible();

  await expect(goldRoot.getByRole("heading",{
    name:"Золотой фонд TV",exact:true
  })).toBeVisible();

  await expect(goldTotal).toHaveText("16");

  await expect(goldRoot.locator("progress")).toHaveAttribute(
    "max","16"
  );

  pass("Gold catalogue loaded with exact total and progress maximum");

  expect(goldRequests).toEqual([1,2].map(page=>({
    page,
    sort:"vote_average.desc",
    votes:"200",
    excluded:"10763,10764,10767"
  })));

  pass("Exact ranking requests and discovery pages");

  const daily=goldRoot.locator(
    "[data-gold-daily] .kg-gold-title"
  );

  const day=await page.evaluate(()=>{
    const d=new Date();
    return Math.floor(
      Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000
    );
  });

  const dailyId=goldId(day%16+1);

  await expect(daily).toHaveAttribute(
    "data-gold-open",String(dailyId)
  );

  await exactGold(goldRanking.slice(0,5),16);

  pass("Initial five rows have exact global ranks");

  const progress=goldRoot.locator(".kg-gold-progress progress");
  const sheet=page.locator("#kg-viewing-note[open]");

  const rowWatch=i=>goldCards.locator(
    `[data-gold-watch="${goldId(i)}"]`
  );

  const heroWatch=goldRoot.locator(
    "[data-gold-daily] [data-gold-watch]"
  );

  async function exactProgress(count){

    await expect(progress).toHaveAttribute("max","16");
    await expect(progress).toHaveAttribute("value",String(count));

    const percent=await page.evaluate(n=>
      new Intl.NumberFormat(interfaceLanguage,{
        style:"percent",
        maximumFractionDigits:1
      }).format(n/16),count
    );

    await expect(
      goldRoot.locator(".kg-gold-progress-copy b")
    ).toHaveText(percent);
  }

  const watchedId=id=>page.evaluate(
    value=>window.KGIsFilmWatched(value),id
  );

  async function exactWatched(wanted){

    const actual=await page.evaluate(ids=>
      ids.filter(id=>window.KGIsFilmWatched(id)),
      goldFixtures.map(f=>GOLD_BASE+f.id)
    );

    expect(actual.sort()).toEqual([...wanted].sort());
  }

  const movieHistory=()=>page.evaluate(ids=>
    ids.map(id=>({
      id,watched:!!window.KGIsFilmWatched(id)
    })),
    goldFixtures.map(f=>f.id)
  );

  const movieBefore=await movieHistory();

  await exactProgress(0);
  await exactWatched([]);

  pass("Initial Gold progress and watched history are empty");

  const featuredIndex=dailyId-GOLD_BASE-994000;

  expect(featuredIndex).toBeGreaterThanOrEqual(1);
  expect(featuredIndex).toBeLessThanOrEqual(16);

  await expect(heroWatch).toHaveAttribute(
    "data-gold-watch",String(dailyId)
  );

  await expect(
    goldRoot.locator(".kg-gold-daily > header > span")
  ).toContainText(String(
    goldRanking.indexOf(featuredIndex)+1
  ));

  pass("Daily series identity and global rank agree");

  // Choose a ranked row different from the daily series.
  const first=goldRanking.slice(0,5).find(
    i=>i!==featuredIndex
  );

  await rowWatch(first).click();
  await expect(sheet).toBeVisible();

  await expect(sheet.locator("#kg-vn-title"))
    .toContainText(`Gold fixture ${first}`);

  // Actual cancellation control, not a direct state change.
  await sheet.getByRole("button",{
    name:/^(Отмена|Закрыть|Отменить)$/
  }).first().click();

  await expect(sheet).toHaveCount(0);

  await exactWatched([]);
  await exactProgress(0);

  await expect(rowWatch(first)).toHaveAttribute(
    "aria-pressed","false"
  );

  pass("Cancelled viewing leaves history and progress unchanged");

  async function confirm(button,i){

    await button.click();
    await expect(sheet).toBeVisible();

    await expect(sheet.locator("#kg-vn-title"))
      .toContainText(`Gold fixture ${i}`);

    await sheet.locator('[data-date-preset="today"]').click();
    await sheet.locator('button[type="submit"]').click();

    await expect(sheet).toHaveCount(0);

    await expect.poll(()=>watchedId(goldId(i))).toBe(true);
  }

  await confirm(rowWatch(first),first);

  await exactWatched([goldId(first)]);
  await exactProgress(1);

  await expect(rowWatch(first)).toHaveAttribute(
    "aria-pressed","true"
  );

  pass("Confirmed ranked series updates history and progress to one");

  await confirm(heroWatch,featuredIndex);

  const expectedWatched=[goldId(first),dailyId];

  await exactWatched(expectedWatched);
  await exactProgress(2);

  await expect(heroWatch).toHaveAttribute(
    "aria-pressed","true"
  );

  pass("Confirmed daily series updates progress to two");

  expect(await movieHistory()).toEqual(movieBefore);

  expect(await watchedId(rawId(first))).toBe(false);
  expect(await watchedId(rawId(featuredIndex))).toBe(false);

  pass("TV viewing does not mark movie identities as watched");

  await goldEra("classic").click();

  await exactGold([1,3,2,4,5],6);
  await exactProgress(2);

  await goldGenre("80").click();
  await exactGold([2],1);
  await exactProgress(2);

  await goldGenre("all").click();
  await goldEra("all").click();

  await exactGold(goldRanking.slice(0,5),16);
  await exactWatched(expectedWatched);

  pass("Era and genre filters preserve global viewing progress");

  await page.evaluate(()=>
    window.KGViewingPreferences.set("collections",true)
  );

  await goldEra("classic").click();
  await goldEra("all").click();

  await exactGold(goldRanking.slice(0,5),16);
  await exactProgress(2);

  await expect(rowWatch(first)).toHaveAttribute(
    "aria-pressed","true"
  );

  await page.evaluate(()=>
    window.KGViewingPreferences.set("collections",false)
  );

  pass("Gold ranking retains watched positions for completion tracking");

  await goldRoot.locator("[data-gold-back]").click();
  await expect(tvCatalog).toBeVisible();

  await page.locator(
    '[data-collection-route="series-gold"]:visible'
  ).click();

  await expect(goldRoot).toBeVisible();
  await exactProgress(2);
  await exactWatched(expectedWatched);

  await expect(daily).toHaveAttribute(
    "data-gold-open",String(dailyId)
  );

  expect(goldRequests.map(q=>q.page)).toEqual([1,2]);

  pass("Reopening Gold preserves progress and reuses ranking cache");

  // Prevent fixture initialization from resetting actual
  // persisted user data on the next document.
  await page.evaluate(()=>
    sessionStorage.setItem("movenGoldReload","1")
  );

  await page.reload({waitUntil:"domcontentloaded"});

  await expect(page.locator("#kg-launch-splash")).toHaveCount(
    0,{timeout:30000}
  );

  await page.locator('[data-view="home"]:visible').first().click();

  await page.locator(
    '[data-media-view="series"]:visible'
  ).first().click();

  await page.locator(
    '[data-view="collections"]:visible'
  ).first().click();

  await expect(tvCatalog).toBeVisible();

  await page.locator(
    '[data-collection-route="series-gold"]:visible'
  ).click();

  await expect(goldRoot).toBeVisible();
  await exactProgress(2);
  await exactWatched(expectedWatched);

  await expect(daily).toHaveAttribute(
    "data-gold-open",String(dailyId)
  );

  expect(await movieHistory()).toEqual(movieBefore);

  pass("Actual page reload restores Gold viewing history");

  const requestsBeforeDayChange=goldRequests.length;

  await page.clock.setFixedTime(
    new Date("2026-12-06T12:00:00+01:00")
  );

  // Exercise the real visibility-change refresh handler.
  // This simulates returning to the app on the next day.
  await page.evaluate(()=>{
    if(document.visibilityState!=="visible"){
      throw new Error("Page is not visible");
    }
    document.dispatchEvent(new Event("visibilitychange"));
  });

  const nextId=goldId(featuredIndex%16+1);

  expect(nextId).not.toBe(dailyId);

  await expect(daily).toHaveAttribute(
    "data-gold-open",String(nextId)
  );

  await exactProgress(2);
  await exactWatched(expectedWatched);

  expect(goldRequests.length).toBe(requestsBeforeDayChange);

  pass("Next local day rotates daily series without altering progress");

  expect(errors).toEqual([]);

  pass("No JavaScript errors in Gold viewing lifecycle");

  expect(checks).toBe(17);

  console.log("GOLD_WATCHED_IDS:",JSON.stringify(
    [...expectedWatched].sort()
  ));

  console.log("GOLD_DAILY_ROTATION:",JSON.stringify([
    dailyId,nextId
  ]));

  console.log("GOLD_PROGRESS: 2/16");
  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("GOLD_PROGRESS_TEST: PASS");
});
