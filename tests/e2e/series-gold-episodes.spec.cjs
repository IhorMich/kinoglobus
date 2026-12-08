"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.09 Gold pilots and finales",async({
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

        const season=Number(match[2].split("/")[1]);
        const i=show.id-994000;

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

  const pilotSection=goldRoot.locator(
    '[data-gold-section="pilot"]'
  );

  const finaleSection=goldRoot.locator(
    '[data-gold-section="finale"]'
  );

  const jump=id=>goldRoot.locator(
    `[data-gold-jump="${id}"]`
  );

  const expectedPilots=[15,5,4,6,7,3];
  const expectedFinales=[13,1,6,5,16,10];

  const expectedSample=[
    1,2,3,4,5,6,7,8,9,10,11,12,13,15,16
  ];

  function expectedRows(kind,wanted){

    return wanted.map(i=>({
      id:rawId(i),
      season:kind==="Pilot"?1:lastSeason(i),
      episode:kind==="Pilot"?1:2,
      title:`${kind} fixture ${i}`,
      series:`Gold fixture ${i}`,
      score:(kind==="Pilot"
        ?pilotRatings[i-1]
        :finaleRatings[i-1]).toFixed(1).replace(".", ",")
    }));
  }

  async function readRows(section){

    return section.locator("[data-gold-episode]")
      .evaluateAll((nodes,base)=>nodes.map(node=>{

        const [id,season,episode]=
          node.dataset.goldEpisode.split(":").map(Number);

        return {
          id:id%base,
          season,
          episode,
          title:node.querySelector("strong").textContent.trim(),
          series:node.querySelector("small")
            .textContent.split(" · S")[0],
          score:node.querySelector("b")
            .textContent.replace("★","").trim()
        };
      }),GOLD_BASE);
  }

  async function exactEpisodes(section,kind,wanted){

    await expect(section).toBeVisible();

    await expect(
      section.locator("[data-gold-episode]")
    ).toHaveCount(wanted.length);

    await expect.poll(
      ()=>readRows(section),{timeout:20000}
    ).toEqual(expectedRows(kind,wanted));
  }

  await exactEpisodes(
    pilotSection,"Pilot",expectedPilots
  );

  pass("Six best pilots have exact identities scores and episode numbers");

  await exactEpisodes(
    finaleSection,"Finale",expectedFinales
  );

  pass("Six best finales have exact identities scores and episode numbers");

  await expect(goldRoot.getByText(
    "Загружаем эпизоды…",{exact:true}
  )).toHaveCount(0);

  const orderedRequests=()=>[...goldEpisodeRequests].sort(
    (a,b)=>a.id-b.id||a.season-b.season
  );

  const expectedRequests=expectedSample.flatMap(i=>[
    {id:rawId(i),season:1},
    ...(!ongoing(i)&&i!==16
      ?[{id:rawId(i),season:2}]
      :[])
  ]);

  expect(expectedRequests.length).toBe(27);

  expect(orderedRequests()).toEqual(expectedRequests);

  pass("Episode requests match exact deduplicated ranking sample");

  const initialPilots=await readRows(pilotSection);
  const initialFinales=await readRows(finaleSection);

  expect(initialPilots.at(-1)).toMatchObject({
    id:rawId(3),season:1,episode:1,score:"8,5"
  });

  expect(initialFinales.at(-1)).toMatchObject({
    id:rawId(10),season:2,episode:2,score:"8,5"
  });

  expect(initialPilots.map(r=>r.id))
    .not.toContain(rawId(1));

  expect(initialFinales.map(r=>r.id))
    .not.toContain(rawId(2));

  expect(initialFinales.map(r=>r.id))
    .not.toContain(rawId(4));

  expect(initialFinales.map(r=>r.id))
    .not.toContain(rawId(15));

  expect(initialFinales.find(r=>r.id===rawId(16)))
    .toMatchObject({season:1,episode:2});

  expect([...initialPilots,...initialFinales]
    .some(r=>r.title.startsWith("Decoy"))).toBe(false);

  pass("Rating boundaries zero votes ongoing series and decoy episodes handled correctly");

  await jump("pilot").click();

  await expect(jump("pilot")).toHaveAttribute(
    "aria-pressed","true"
  );

  await jump("finale").click();

  await expect(jump("finale")).toHaveAttribute(
    "aria-pressed","true"
  );

  await expect(jump("pilot")).toHaveAttribute(
    "aria-pressed","false"
  );

  pass("Pilot and finale navigation selects the correct section");

  async function hiddenHighlights(){

    await expect(pilotSection).toHaveCount(0);
    await expect(finaleSection).toHaveCount(0);
    await expect(jump("pilot")).toHaveCount(0);
    await expect(jump("finale")).toHaveCount(0);

    await expect(jump("top")).toHaveAttribute(
      "aria-pressed","true"
    );
  }

  await goldEra("gold").click();

  await hiddenHighlights();

  pass("Era filter hides episode highlights and resets section navigation");

  await goldEra("all").click();

  await exactEpisodes(
    pilotSection,"Pilot",expectedPilots
  );

  await jump("pilot").click();

  await goldGenre("18").click();

  await hiddenHighlights();

  pass("Genre filter hides both episode highlight sections");

  await goldGenre("all").click();

  await exactEpisodes(
    pilotSection,"Pilot",expectedPilots
  );

  await exactEpisodes(
    finaleSection,"Finale",expectedFinales
  );

  expect(orderedRequests()).toEqual(expectedRequests);
  expect(goldRequests.length).toBe(2);

  pass("Clearing filters restores exact highlights without additional requests");

  await goldRoot.locator("[data-gold-back]").click();
  await expect(tvCatalog).toBeVisible();

  await page.locator(
    '[data-collection-route="series-gold"]:visible'
  ).click();

  await exactEpisodes(
    pilotSection,"Pilot",expectedPilots
  );

  await exactEpisodes(
    finaleSection,"Finale",expectedFinales
  );

  expect(orderedRequests()).toEqual(expectedRequests);
  expect(goldRequests.length).toBe(2);

  await expect(goldRoot.locator(
    ".kg-gold-progress progress"
  )).toHaveAttribute("value","0");

  pass("Reopening Gold preserves episode cache and viewing progress");

  expect(errors).toEqual([]);

  pass("No JavaScript errors in Gold episode highlights");

  expect(checks).toBe(15);

  console.log("GOLD_PILOTS:",JSON.stringify(
    await readRows(pilotSection)
  ));

  console.log("GOLD_FINALES:",JSON.stringify(
    await readRows(finaleSection)
  ));

  console.log("GOLD_EPISODE_REQUESTS:",JSON.stringify(
    orderedRequests()
  ));

  console.log("GOLD_EPISODE_SAMPLE: 15");
  console.log("GOLD_EPISODE_REQUEST_COUNT: 27");
  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("GOLD_EPISODES: PASS");
});
