"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.09 Gold secondary API recovery",async({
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


  const goldEpisodeRequests=[];

  const pilotRatings=[
    9.9,8.4,8.5,9.6,9.6,9.5,9.4,8.5,
    8.4,8.4,8.4,8.4,8.4,10,9.7,8.4
  ];

  const finaleRatings=[
    9.8,9.7,8.4,10,9.6,9.6,8.5,8.4,
    8.4,8.5,8.4,8.4,9.9,10,10,9.5
  ];

  const ongoing=i=>[4,15].includes(i);

  const pilotVotes=i=>
    i===1?0:i===4?50:i===5?200:i===8?1:100;

  const finaleVotes=i=>
    i===2?0:i===5?100:i===6?200:i===7?1:100;

  const lastSeason=i=>i===16?1:2;

  function episodeFixture(i,season,number,kind){

    const pilot=kind==="Pilot";
    const finale=kind==="Finale";

    return {
      id:rawId(i)*100+season*10+number,
      name:`${kind} fixture ${i}`,
      overview:`Controlled episode ${kind} ${i}`,
      season_number:season,
      episode_number:number,
      air_date:"2024-01-01",
      runtime:45,
      still_path:"/gold-fixture.jpg",
      vote_average:pilot?pilotRatings[i-1]:
        finale?finaleRatings[i-1]:10,
      vote_count:pilot?pilotVotes(i):
        finale?finaleVotes(i):1000
    };
  }


  const goldRequests=[];
  const secondaryRequests=[];

  let failSecondary=true;

  const faultTargets=[
    "mini:2",
    "detail:994001",
    "season:994015:1",
    "season:994013:2"
  ];

  const miniFixtures=goldFixtures.filter(
    show=>![rawId(1),rawId(3)].includes(show.id)
  );

  function secondaryStatus(key){

    const status=failSecondary&&faultTargets.includes(key)
      ?503:200;

    secondaryRequests.push({key,status});

    return status;
  }

  function outage(route){

    return route.fulfill({
      status:503,
      contentType:"application/json",
      headers:{
        "access-control-allow-origin":"*",
        "access-control-allow-headers":"*"
      },
      body:JSON.stringify({
        success:false,
        status_message:"Controlled secondary API outage"
      })
    });
  }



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

        const number=Number(q.get("page")||1);

        if(secondaryStatus(`mini:${number}`)===503){
          return outage(route);
        }

        return fulfillGold(route,{
          page:number,
          total_pages:2,
          total_results:14,
          results:number===1
            ?miniFixtures.slice(0,7)
            :miniFixtures.slice(7)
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

      if(!match[2]&&
        secondaryStatus(`detail:${show.id}`)===503){
        return outage(route);
      }


      if(match[2]?.startsWith("season/")){


        const season=Number(match[2].split("/")[1]);
        const i=show.id-994000;

        if(secondaryStatus(
          `season:${show.id}:${season}`
        )===503){
          return outage(route);
        }

        goldEpisodeRequests.push({
          id:show.id,
          season
        });

        const episodes=season===1?[
          episodeFixture(i,1,1,"Pilot"),
          episodeFixture(i,1,2,
            i===16?"Finale":"Decoy")
        ]:[
          episodeFixture(i,season,1,"Decoy"),
          episodeFixture(i,season,2,"Finale")
        ];

        return fulfillGold(route,{
          id:show.id*10+season,
          name:`Season ${season}`,
          season_number:season,
          episodes
        });
      }

      if(match[2])return route.fallback();

      return fulfillGold(route,{
        ...show,

        status:ongoing(show.id-994000)
          ?"Returning Series":"Ended",

        last_episode_to_air:episodeFixture(
          show.id-994000,
          lastSeason(show.id-994000),
          2,
          "Finale"
        ),
        last_air_date:show.first_air_date,
        number_of_seasons:lastSeason(show.id-994000),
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

  await page.clock.setFixedTime(new Date(cacheStart));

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

  const minis=goldRoot.locator(
    '[data-gold-section="minis"]'
  );

  const pilots=goldRoot.locator(
    '[data-gold-section="pilot"] [data-gold-episode]'
  );

  const finales=goldRoot.locator(
    '[data-gold-section="finale"] [data-gold-episode]'
  );

  const retry=goldRoot.locator("[data-gold-retry]");

  const progress=goldRoot.locator(
    ".kg-gold-progress progress"
  );

  const loading=goldRoot.getByText(
    "Загружаем эпизоды…",{exact:true}
  );

  const failedKeys=()=>[...new Set(
    secondaryRequests
      .filter(r=>r.status===503)
      .map(r=>r.key)
  )].sort();

  const recoveredKeys=()=>[...new Set(
    secondaryRequests
      .filter(r=>r.status===200&&faultTargets.includes(r.key))
      .map(r=>r.key)
  )].sort();

  async function exactEpisodes(locator,wanted){

    await expect(locator).toHaveCount(wanted.length);

    await expect.poll(()=>locator.evaluateAll(nodes=>
      nodes.map(n=>n.dataset.goldEpisode)
    )).toEqual(wanted);
  }

  const episodeKeys=(ids,kind)=>ids.map(i=>
    `${goldId(i)}:${kind==="pilot"?1:lastSeason(i)}:${kind==="pilot"?1:2}`
  );

  const degradedPilots=[5,4,6,7,3,8];
  const degradedFinales=[6,5,16,10,7];

  const restoredPilots=[15,5,4,6,7,3];
  const restoredFinales=[13,1,6,5,16,10];

  const metadata=i=>goldCards.filter({
    has:page.locator(
      `[data-gold-open="${goldId(i)}"]`
    )
  }).locator(".kg-gold-card-copy > small");

  await expect.poll(failedKeys).toEqual(
    [...faultTargets].sort()
  );

  await exactEpisodes(
    pilots,episodeKeys(degradedPilots,"pilot")
  );

  await exactEpisodes(
    finales,episodeKeys(degradedFinales,"finale")
  );

  await expect(loading).toHaveCount(0);

  await exactGold(goldRanking.slice(0,5),16);

  expect(goldRequests.map(q=>q.page)).toEqual([1,2]);

  await expect(retry).toHaveCount(0);
  await expect(progress).toHaveAttribute("max","16");
  await expect(progress).toHaveAttribute("value","0");

  await expect(goldRoot.locator(
    "[data-gold-random]"
  )).toBeEnabled();

  pass("Secondary HTTP 503 responses isolated from complete ranking");

  await expect(metadata(1)).toHaveText("1990");

  await expect(metadata(3)).toContainText(
    "Gold Test Network"
  );

  pass("Unavailable metadata falls back while healthy rows retain details");

  await expect(minis).toHaveCount(0);

  await expect(goldRoot.locator(
    '[data-gold-jump="minis"]'
  )).toHaveCount(0);

  pass("Miniseries failure does not expose a partial selection");

  const degraded={
    pilots:await pilots.evaluateAll(nodes=>
      nodes.map(n=>n.dataset.goldEpisode)),
    finales:await finales.evaluateAll(nodes=>
      nodes.map(n=>n.dataset.goldEpisode))
  };

  expect(degraded.pilots).toEqual(
    episodeKeys(degradedPilots,"pilot")
  );

  expect(degraded.finales).toEqual(
    episodeKeys(degradedFinales,"finale")
  );

  pass("Failed seasons and metadata omitted from episode rankings");

  const history=()=>page.evaluate(ids=>
    ids.map(id=>({
      id,
      watched:!!window.KGIsFilmWatched(id),
      movieWatched:!!window.KGIsFilmWatched(id-1e12),
      episodes:[...window.KGSeriesDetail.readMarks(id)].sort()
    })),goldFixtures.map(f=>GOLD_BASE+f.id)
  );

  const historyBefore=await history();

  expect(historyBefore.every(r=>
    !r.watched&&!r.movieWatched&&!r.episodes.length
  )).toBe(true);

  await goldEra("gold").click();
  await exactGold([7,8,9,10,11],5);

  await goldEra("all").click();
  await exactGold(goldRanking.slice(0,5),16);

  const watch=goldCards.locator(
    `[data-gold-watch="${goldId(3)}"]`
  );

  await watch.click();

  const sheet=page.locator("#kg-viewing-note[open]");

  await expect(sheet).toBeVisible();

  await expect(sheet.locator("#kg-vn-title"))
    .toContainText("Gold fixture 3");

  await sheet.locator(
    '[data-date-preset="today"]'
  ).click();

  await sheet.locator(
    'button[type="submit"]'
  ).click();

  await expect(sheet).toHaveCount(0);

  const expectedHistory=historyBefore.map(r=>({
    ...r,
    watched:r.id===goldId(3)
  }));

  async function exactHistory(){

    await expect.poll(history).toEqual(expectedHistory);

    await expect(progress).toHaveAttribute("value","1");
    await expect(progress).toHaveAttribute("max","16");

    await expect(watch).toHaveAttribute(
      "aria-pressed","true"
    );
  }

  await exactHistory();

  pass("Catalogue controls and confirmed viewing work during secondary outage");

  async function reopenGold(){

    await goldRoot.locator("[data-gold-back]").click();
    await expect(tvCatalog).toBeVisible();

    await page.locator(
      '[data-collection-route="series-gold"]:visible'
    ).click();

    await exactGold(goldRanking.slice(0,5),16);
    await exactHistory();
  }

  failSecondary=false;

  await reopenGold();

  await expect(metadata(1)).toContainText(
    "Gold Test Network"
  );

  expect(recoveredKeys()).toContain("detail:994001");

  expect(goldRequests.map(q=>q.page)).toEqual([1,2]);

  const cachedSecondaryRecovery={
    miniseries:await minis.count(),
    pilotRestored:await goldRoot.locator(
      `[data-gold-section="pilot"] [data-gold-episode="${goldId(15)}:1:1"]`
    ).count(),
    recoveredKeys:recoveredKeys()
  };

  console.log("GOLD_SECONDARY_CACHE_OBSERVATION:",
    JSON.stringify(cachedSecondaryRecovery));

  pass("Visible metadata recovers on cached reopen");

  await page.clock.setFixedTime(
    new Date(cacheStart+3601000)
  );

  await reopenGold();

  const expectedMinis=[
    2,4,5,6,7,8,9,10,11,12,13,14
  ];

  const miniCards=minis.locator(".kg-gold-mini");

  await expect(miniCards).toHaveCount(12);

  await expect.poll(()=>miniCards.evaluateAll(nodes=>
    nodes.map(n=>Number(
      n.querySelector("[data-gold-open]").dataset.goldOpen
    ))
  )).toEqual(expectedMinis.map(goldId));

  await expect(minis.locator("header > span"))
    .toHaveText("12");

  pass("Cache expiry restores all twelve miniseries");

  await exactEpisodes(
    pilots,episodeKeys(restoredPilots,"pilot")
  );

  await exactEpisodes(
    finales,episodeKeys(restoredFinales,"finale")
  );

  await expect(loading).toHaveCount(0);

  await expect.poll(recoveredKeys).toEqual(
    [...faultTargets].sort()
  );

  pass("Cache expiry restores exact pilot and finale rankings");

  expect(goldRequests.map(q=>q.page)).toEqual(
    [1,2,1,2]
  );

  expect(secondaryRequests.filter(
    r=>r.key.startsWith("mini:")
  )).toEqual([
    {key:"mini:1",status:200},
    {key:"mini:2",status:503},
    {key:"mini:1",status:200},
    {key:"mini:2",status:200}
  ]);

  await exactHistory();

  await expect(retry).toHaveCount(0);

  pass("Refreshed secondary data preserves ranking and viewing history");

  expect(errors).toEqual([]);

  pass("No JavaScript errors during secondary API recovery");

  expect(checks).toBe(15);

  console.log("GOLD_SECONDARY_FAILED:",
    JSON.stringify(failedKeys()));

  console.log("GOLD_SECONDARY_RECOVERED:",
    JSON.stringify(recoveredKeys()));

  console.log("GOLD_SECONDARY_DEGRADED:",
    JSON.stringify(degraded));

  console.log("GOLD_SECONDARY_RESTORED:",
    JSON.stringify({
      minis:expectedMinis.map(rawId),
      pilots:await pilots.evaluateAll(nodes=>
        nodes.map(n=>n.dataset.goldEpisode)),
      finales:await finales.evaluateAll(nodes=>
        nodes.map(n=>n.dataset.goldEpisode))
    }));

  console.log("GOLD_SECONDARY_HISTORY:",
    JSON.stringify((await history()).filter(r=>r.watched)));

  console.log("GOLD_SECONDARY_REQUESTS:",
    JSON.stringify(secondaryRequests));

  console.log("GOLD_PROGRESS: 1/16");
  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("GOLD_SECONDARY_RECOVERY: PASS");
});
