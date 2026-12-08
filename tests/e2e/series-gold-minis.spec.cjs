"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.09 Gold cult miniseries",async({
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


  const miniRequests=[];

  const miniFixtures=goldFixtures.filter(
    show=>![rawId(1),rawId(3)].includes(show.id)
  );

  const outsider={
    ...goldFixtures[0],
    id:994099,
    name:"Gold outsider",
    original_name:"Gold outsider",
    vote_average:9.9
  };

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

        const number=Number(q.get("page")||1);

        miniRequests.push({
          page:number,
          type:q.get("with_type"),
          sort:q.get("sort_by"),
          votes:q.get("vote_count.gte"),
          cutoff:q.get("vote_average.gte")
        });

        const rows=number===1
          ?[outsider,...miniFixtures.slice(0,7)]
          :number===2
            ?[miniFixtures[6],...miniFixtures.slice(7)]
            :[];

        return fulfillGold(route,{
          page:number,
          total_pages:2,
          total_results:15,
          results:rows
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

  const miniGroup=goldRoot.locator(
    '[data-gold-section="minis"]'
  );

  const miniCards=miniGroup.locator(".kg-gold-mini");

  const miniJump=goldRoot.locator(
    '[data-gold-jump="minis"]'
  );

  const expectedMinis=[
    2,4,5,6,7,8,9,10,11,12,13,14
  ];

  async function exactMinis(wanted){

    if(!wanted.length){
      await expect(miniGroup).toHaveCount(0);
      await expect(miniJump).toHaveCount(0);
      return;
    }

    await expect(miniGroup).toBeVisible();

    await expect(miniCards).toHaveCount(wanted.length);

    await expect(
      miniGroup.locator("header > span")
    ).toHaveText(String(wanted.length));

    await expect.poll(()=>miniCards.evaluateAll(nodes=>
      nodes.map(node=>Number(
        node.querySelector("[data-gold-open]").dataset.goldOpen
      ))
    )).toEqual(wanted.map(goldId));

    await expect(miniJump).toBeVisible();
  }

  expect(miniFixtures.length).toBe(14);

  await exactMinis(expectedMinis);

  const actualIds=await miniCards.evaluateAll(nodes=>
    nodes.map(node=>Number(
      node.querySelector("[data-gold-open]").dataset.goldOpen
    ))
  );

  expect(new Set(actualIds).size).toBe(12);
  expect(actualIds).not.toContain(GOLD_BASE+994099);
  expect(actualIds).not.toContain(goldId(15));
  expect(actualIds).not.toContain(goldId(16));

  pass("Miniseries intersect ranking and retain only the best twelve identities");

  expect(miniRequests).toEqual([1,2].map(page=>({
    page,
    type:"2",
    sort:"vote_average.desc",
    votes:"200",
    cutoff:"8.1"
  })));

  pass("Miniseries requests use exact type rating cutoff and pagination");

  await expect.poll(()=>miniCards.evaluateAll(nodes=>
    nodes.map(node=>node.querySelector(
      ".kg-gold-mini-copy small"
    ).textContent)
  )).toEqual(expectedMinis.map(i=>
    `Gold Test Network · ${goldYears[i-1]} · Сезонов: 2 · Серий: 16`
  ));

  pass("All twelve miniseries display hydrated network and episode metadata");

  await miniJump.click();

  await expect(miniJump).toHaveAttribute(
    "aria-pressed","true"
  );

  await expect(goldRoot.locator(
    '[data-gold-jump="top"]'
  )).toHaveAttribute("aria-pressed","false");

  pass("Miniseries section navigation selects the correct section");

  await goldEra("gold").click();

  await exactMinis([7,8,9,10,11]);
  await exactGold([7,8,9,10,11],5);

  pass("Miniseries and ranking share the selected era");

  await goldEra("recent").click();

  await exactMinis([12,13,14]);

  await goldGenre("10765").click();

  await exactMinis([12,13]);
  await exactGold([12,13],2);

  pass("Miniseries apply combined era and genre filters");

  await goldEra("classic").click();

  await exactMinis([]);

  await expect(goldTotal).toHaveText("0");

  await expect(goldRoot.locator(
    '[data-gold-jump="top"]'
  )).toHaveAttribute("aria-pressed","true");

  pass("Empty miniseries filter removes section and restores navigation state");

  await goldRoot.locator("[data-gold-reset]").click();

  await exactMinis(expectedMinis);
  await exactGold(goldRanking.slice(0,5),16);

  expect(miniRequests.length).toBe(2);
  expect(goldRequests.length).toBe(2);

  pass("Reset restores exact miniseries without additional discovery requests");

  await goldRoot.locator("[data-gold-back]").click();
  await expect(tvCatalog).toBeVisible();

  await page.locator(
    '[data-collection-route="series-gold"]:visible'
  ).click();

  await exactMinis(expectedMinis);

  expect(miniRequests.length).toBe(2);
  expect(goldRequests.length).toBe(2);

  await expect(goldRoot.locator(
    ".kg-gold-progress progress"
  )).toHaveAttribute("value","0");

  pass("Reopening Gold preserves miniseries cache and viewing progress");

  expect(errors).toEqual([]);

  pass("No JavaScript errors in Gold miniseries lifecycle");

  expect(checks).toBe(15);

  console.log("GOLD_MINI_IDS:",JSON.stringify(
    actualIds.map(id=>id-GOLD_BASE)
  ));

  console.log("GOLD_MINI_REQUESTS:",JSON.stringify(miniRequests));
  console.log("GOLD_MINI_ELIGIBLE: 14");
  console.log("GOLD_MINI_VISIBLE: 12");
  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("GOLD_MINIS: PASS");
});
