"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");
const {prepareReelClock, spinAndSkip} = require("../helpers/reel-controls.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

for(const mode of ["projection","cassette"]){
test(`FT-04.09 Gold TV reel ${mode}`,async({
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
      localStorage.setItem(
        "tmdbKey",JSON.stringify(key)
      );
    }
  },API_KEY);

  await prepareReelClock(page);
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

  await page.emulateMedia({
    reducedMotion:"no-preference"
  });

  await page.evaluate(mode=>{
    window.setCinemaReelStyle(mode);
    window.KGViewingPreferences.set("roulette",false);
  },mode);

  expect(await page.evaluate(()=>({
    projection:window.KGCinemaReel.isProjectionMode(),
    cassette:window.KGCinemaReel.isCassetteMode()
  }))).toEqual({
    projection:mode==="projection",
    cassette:mode==="cassette"
  });

  const spin=goldRoot.locator("[data-gold-random]");
  const reel=goldRoot.locator("[data-gold-reel]");
  const skip=reel.locator("[data-gold-spin-skip]");
  const close=reel.locator("[data-gold-spin-close]");

  const winner=reel.locator(
    "[data-gold-winner] [data-selected-film]"
  );

  const status=reel.locator("[data-gold-spin-status]");

  const recent=[12,13,14,15];
  const classic=[1,3,2,4,5,6];

  const outcomes=[];

  const history=()=>page.evaluate(ids=>
    ids.map(id=>({
      id,
      watched:!!window.KGIsFilmWatched(id),
      movieWatched:!!window.KGIsFilmWatched(id-1e12),
      episodes:[...window.KGSeriesDetail.readMarks(id)].sort()
    })),goldFixtures.map(f=>GOLD_BASE+f.id)
  );

  const initialHistory=await history();

  async function exactWatched(wanted){

    const expected=initialHistory.map(r=>({
      ...r,
      watched:wanted.map(goldId).includes(r.id)
    }));

    await expect.poll(history).toEqual(expected);

    await expect(goldRoot.locator(
      ".kg-gold-progress progress"
    )).toHaveAttribute("value",String(wanted.length));
  }

  async function startSpin(){

    await expect(spin).toBeEnabled();

    await spin.click();

    await expect(spin).toBeDisabled();

    await expect(spin).toHaveAttribute(
      "aria-busy","true"
    );

    await expect(reel).toBeVisible();

    await expect(winner).toHaveCount(0);

    await expect(skip).toBeVisible();

    await expect(reel.locator(
      mode==="projection"
        ?".kg-projection"
        :"[data-kg-cassette-deck]"
    )).toBeVisible();
  }

  async function exactWinner(label,eligible){

    await expect(status).toHaveText(
      "Сериал выбран",{timeout:20000}
    );

    await expect(winner).toBeVisible({
      timeout:20000
    });

    const id=Number(await winner.getAttribute(
      "data-selected-film"
    ));

    const i=id-GOLD_BASE-994000;

    expect(eligible).toContain(i);

    await expect(winner).toContainText(
      `Gold fixture ${i}`
    );

    await expect(spin).toBeEnabled();

    await expect(spin).toHaveAttribute(
      "aria-busy","false"
    );

    await expect(skip).toBeHidden();

    outcomes.push({label,id});

    return i;
  }

  async function closeReel(active=false){
    // Stop the page's smooth scroll without changing the reel animation.
    await close.evaluate(button => button.scrollIntoView({block:"center",behavior:"instant"}));
    if(active)await expect(spin).toHaveAttribute("aria-busy","true");
    await close.click();

    await expect(reel).toBeHidden();
    await expect(winner).toHaveCount(0);

    await expect(spin).toBeEnabled();

    await expect(spin).toHaveAttribute(
      "aria-busy","false"
    );
  }

  await goldEra("recent").click();

  await exactGold(recent,4);
  await exactWatched([]);

  pass(`${mode} roulette prepared with exact recent era`);

  await spinAndSkip(page, startSpin, skip);

  pass("Roulette locks launch control and accepts skip");

  await exactWinner("initial-skip",recent);

  await exactGold(recent,4);
  await exactWatched([]);

  pass("Skipped roulette selects only a series from the chosen era");

  await startSpin();

  // No skip or animation override in this execution.
  await exactWinner("natural",recent);

  await exactWatched([]);

  pass("Natural repeat completes and restores roulette controls");

  await closeReel();

  pass("Closing completed roulette clears its result");

  const sheet=page.locator("#kg-viewing-note[open]");

  async function mark(i){

    const button=goldCards.locator(
      `[data-gold-watch="${goldId(i)}"]`
    );

    await expect(button).toHaveAttribute(
      "aria-pressed","false"
    );

    await button.click();
    await expect(sheet).toBeVisible();

    await expect(sheet.locator("#kg-vn-title"))
      .toContainText(`Gold fixture ${i}`);

    await sheet.locator(
      '[data-date-preset="today"]'
    ).click();

    await sheet.locator(
      'button[type="submit"]'
    ).click();

    await expect(sheet).toHaveCount(0);

    await expect(button).toHaveAttribute(
      "aria-pressed","true"
    );
  }

  for(const i of [12,13,14]){
    await mark(i);
  }

  await exactWatched([12,13,14]);

  pass("Three real viewing confirmations leave exactly one fresh series");

  await goldGenre("10765").click();
  await exactGold([12,13],2);

  await page.evaluate(()=>
    window.KGViewingPreferences.set("roulette",true)
  );

  await spinAndSkip(page, startSpin, skip);

  await exactWinner("single-fresh",[15]);

  await exactGold([12,13],2);

  await exactWatched([12,13,14]);

  pass("Roulette prioritizes the only fresh series within the era");

  // This records the implemented scope, not approval of
  // a new rule: genre filters affect the list, not roulette.
  pass("Genre filter scope differs from roulette era scope");

  await closeReel();

  await goldGenre("all").click();
  await exactGold(recent,4);

  await mark(15);

  await exactWatched(recent);

  pass("All four series in the selected era are now watched");

  await page.evaluate(()=>
    window.KGViewingPreferences.set("roulette",false)
  );

  await spinAndSkip(page, startSpin, skip);

  await exactWinner("all-watched-fallback",recent);

  await exactWatched(recent);

  pass("With exclusion disabled all-watched era still produces a valid result");

  await startSpin();

  // Cancel while the reel is still spinning.
  await closeReel(true);

  pass("Closing active roulette cancels animation and unlocks controls");

  await goldEra("classic").click();

  await exactGold(classic.slice(0,5),6);

  await spinAndSkip(page, startSpin, skip);

  await exactWinner("classic-after-cancel",classic);

  await exactGold(classic.slice(0,5),6);
  await exactWatched(recent);

  pass("New era after cancellation produces only its own eligible result");

  await closeReel();

  expect(goldRequests.map(q=>q.page)).toEqual([1,2]);

  await exactWatched(recent);

  expect(errors).toEqual([]);

  pass("Roulette preserves ranking cache and viewing histories without JavaScript errors");

  expect(await page.evaluate(()=>({
    projection:window.KGCinemaReel.isProjectionMode(),
    cassette:window.KGCinemaReel.isCassetteMode()
  }))).toEqual({
    projection:mode==="projection",
    cassette:mode==="cassette"
  });

  pass("Requested reel mode rendered and retained");

  expect(checks).toBe(19);

  console.log("GOLD_ROULETTE_OUTCOMES:",
    JSON.stringify(outcomes));

  console.log("GOLD_ROULETTE_WATCHED:",
    JSON.stringify((await history()).filter(r=>r.watched)));

  console.log("GOLD_ROULETTE_MODE:",mode);
  console.log("GOLD_PROGRESS: 4/16");
  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("GOLD_ROULETTE: PASS");
});
}
