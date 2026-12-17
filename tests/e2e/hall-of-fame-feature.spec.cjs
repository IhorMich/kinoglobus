"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");


test("FT-04.10 Hall monthly features and filmographies",async({page,context,baseURL})=>{

  test.setTimeout(180000);

  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));

  let checks=0;

  const pass=message=>{
    checks++;
    console.log("PASS:",message);
  };

  const BASE=1000000000000;
  const directorId=i=>996000+i;
  const actorId=i=>996100+i;
  const sharedActor=996199;

  const range=(start,end)=>
    Array.from({length:end-start+1},(_,i)=>start+i);

  const person=(id,extra={})=>({
    id,
    name:`Hall Person ${id}`,
    popularity:1000-(id%100),
    adult:false,
    profile_path:"/hall-person.jpg",
    ...extra
  });

  const work=(kind,n)=>({
    id:995000+n,
    media_type:kind,
    ...(kind==="tv"?{
      name:`Hall TV ${n}`,
      original_name:`Hall TV ${n}`,
      first_air_date:"2020-01-01",
      origin_country:["US"]
    }:{
      title:`Hall Movie ${n}`,
      original_title:`Hall Movie ${n}`,
      release_date:"2020-01-01"
    }),
    adult:false,
    original_language:"en",
    overview:"Controlled Hall of Fame fixture",
    vote_average:8,
    vote_count:500+n,
    popularity:1000-n,
    genre_ids:[18],
    poster_path:"/hall-poster.jpg",
    backdrop_path:"/hall-backdrop.jpg"
  });

  const projects={
    movie:{
      1:range(1,13).map(n=>work("movie",n)),
      2:[21,22].map(n=>work("movie",n))
    },
    tv:{
      1:range(1,9).map(n=>work("tv",n)),
      2:[23,24].map(n=>work("tv",n))
    }
  };

  const projectIndex=(kind,n)=>
    kind==="tv"&&n<=9?12+n:n;

  const creditIndex=(kind,n)=>{
    const i=projectIndex(kind,n);
    return i===21?1:i;
  };

  const requests=[];
  const creditsRequests=[];

  const personRequests=[];

  const featuredDirectors=[525,137427,7467,7399];
  const featuredActors=[2037,3894,6193,5064];

  function fullWorks(n,mode){

    const first={
      ...work("movie",n),
      vote_count:900
    };

    const rows=[
      first,
      {
        ...work("tv",n),
        vote_count:800
      },
      {
        ...work("movie",n+1),
        vote_count:700
      },
      {
        ...work("movie",n+2),
        release_date:"2028-01-01",
        vote_count:1200
      },
      {
        ...work("movie",n+3),
        poster_path:null,
        backdrop_path:null,
        vote_count:1300
      },
      {
        ...work("movie",n+4),
        adult:true,
        vote_count:9999
      },
      {...first}
    ];

    if(mode==="directors"){
      return rows.map(f=>({...f,job:"Director"}))
        .concat({
          ...work("movie",n+5),
          job:"Producer",
          vote_count:9998
        });
    }

    return rows.map(f=>({...f,character:"Test role"}));
  }


  let activeCredits=0;
  let peakCredits=0;

  await installHttpMock(context);

  const fixtureImageRequests=[];

  await context.route(
    /^https:\/\/image\.tmdb\.org\/t\/p\/[^/]+\/hall-(?:person|poster|backdrop)\.jpg(?:\?.*)?$/,
    async route=>{

      const url=new URL(route.request().url());

      await route.fulfill({
        status:200,
        contentType:"image/svg+xml",
        headers:{
          "access-control-allow-origin":"*"
        },
        body:
          '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="180" viewBox="0 0 120 180">'+
          '<rect width="120" height="180" fill="#334155"/>'+
          '<circle cx="60" cy="55" r="25" fill="#cbd5e1"/>'+
          '<rect x="25" y="95" width="70" height="65" rx="15" fill="#cbd5e1"/>'+
          '</svg>'
      });

      fixtureImageRequests.push({
        path:url.pathname,
        status:200
      });
    }
  );


  const fulfill=(route,data)=>route.fulfill({
    status:200,
    contentType:"application/json",
    headers:{
      "access-control-allow-origin":"*",
      "access-control-allow-headers":"*"
    },
    body:JSON.stringify(data)
  });

  await context.route(
    /\/3\/discover\/(?:movie|tv)(?:\?|$)/,
    async route=>{

      const url=new URL(route.request().url());
      const q=url.searchParams;

      if(q.get("sort_by")!=="popularity.desc"||
         q.get("vote_count.gte")!=="250"){
        return route.fallback();
      }

      const kind=url.pathname.split("/").at(-1);
      const number=Number(q.get("page")||1);

      requests.push({
        kind,
        page:number,
        sort:q.get("sort_by"),
        votes:q.get("vote_count.gte")
      });

      const rows=projects[kind][number]||[];

      return fulfill(route,{
        page:number,
        total_pages:2,
        total_results:
          projects[kind][1].length+projects[kind][2].length,
        results:rows
      });
    }
  );

  await context.route(
    /\/3\/(?:movie|tv)\/995\d{3}\/credits(?:\?|$)/,
    async route=>{

      const url=new URL(route.request().url());

      const [,kind,raw]=url.pathname.match(
        /\/3\/(movie|tv)\/(\d+)\/credits$/
      );

      const n=Number(raw)-995000;
      const i=creditIndex(kind,n);

      creditsRequests.push({kind,id:Number(raw)});

      activeCredits++;
      peakCredits=Math.max(peakCredits,activeCredits);

      try{

        await new Promise(resolve=>setTimeout(resolve,30));

        return await fulfill(route,{
          id:Number(raw),
          crew:[
            person(directorId(i),{
              job:i%2?"Director":"Co-Director",
              department:"Directing",
              known_for_department:"Directing"
            }),
            person(directorId(i),{
              job:"Director",
              department:"Directing",
              known_for_department:"Directing"
            }),
            person(997001,{
              job:"Producer",
              department:"Production"
            })
          ],
          cast:[
            person(actorId(i),{
              character:"Lead",
              order:0,
              known_for_department:"Acting"
            }),
            ...range(1,5).map(order=>
              person(sharedActor,{
                popularity:1,
                character:`Supporting ${order}`,
                order,
                known_for_department:"Acting"
              })
            ),
            person(997002,{
              character:"Seventh cast member",
              order:6,
              known_for_department:"Acting"
            })
          ]
        });

      }finally{
        activeCredits--;
      }
    }
  );

  await context.route(
    /\/3\/person\/\d+(?:\?|$)/,
    async route=>{

      const url=new URL(route.request().url());
      const id=Number(url.pathname.split("/").at(-1));

      const featured=[
        525,137427,7467,7399,2037,3894,6193,5064
      ];

      if(!featured.includes(id)&&
         !(id>=996000&&id<=996199)){
        return route.fallback();
      }

      if(!url.searchParams.get("append_to_response")
        ?.includes("combined_credits")){
        return route.fallback();
      }

      personRequests.push(id);


      const isDirector=featuredDirectors.includes(id)||
        id===directorId(1);

      const isActor=featuredActors.includes(id)||
        id===actorId(1);

      const isFeatured=featured.includes(id);

      return fulfill(route,{
        ...person(id),
        name:isFeatured?`Featured ${id}`:person(id).name,
        profile_path:featuredActors.includes(id)
          ?null:"/hall-person.jpg",
        biography:"First biography paragraph.\n\nSecond biography paragraph.",
        combined_credits:{
          crew:isDirector?fullWorks(1,"directors"):[],
          cast:isActor?fullWorks(7,"actors"):[]
        }
      });
    }
  );

  await context.addInitScript(origin=>{

    if(location.origin!==origin)return;

    localStorage.setItem("kgGlobeQuality", "economy");
    localStorage.setItem(
      "tmdbKey",JSON.stringify("moven-test-key")
    );

    localStorage.setItem("seen","[]");

    localStorage.setItem(
      "kgHallTab.v1",JSON.stringify("directors")
    );

  },new URL(baseURL).origin);

  await page.clock.setFixedTime(
    new Date("2026-12-15T12:00:00Z")
  );

  await page.goto("/",{waitUntil:"domcontentloaded"});

  await expect(page.locator("#kg-launch-splash"))
    .toHaveCount(0,{timeout:30000});

  const openButton=page.locator(
    '[data-view="hall"]:visible'
  ).first();

  await openButton.click();

  const hall=page.locator("#kg-hall-of-fame");
  const cards=hall.locator("[data-hof-card]");
  const more=hall.locator("[data-hof-more]");
  const tab=mode=>hall.locator(`[data-hof-tab="${mode}"]`);

  await expect(hall).toBeVisible();

  await expect(hall.locator("#kg-hof-title"))
    .toHaveText("Зал славы");

  await expect(tab("directors"))
    .toHaveAttribute("aria-pressed","true");

  pass("Hall opened through real bottom navigation");

  const ids=()=>cards.evaluateAll(nodes=>
    nodes.map(n=>Number(n.dataset.hofCard))
  );

  async function exactCards(wanted){

    await expect(cards).toHaveCount(wanted.length);

    await expect.poll(ids).toEqual(wanted);
  }

  await expect.poll(()=>creditsRequests.length).toBe(20);

  await exactCards(range(1,16).map(directorId));

  await expect(more).toHaveAttribute("data-hof-local","true");

  pass("Initial director catalogue contains exact sixteen identities");

  const expectedCredits=[
    ...range(1,12).map(n=>({kind:"movie",id:995000+n})),
    ...range(1,8).map(n=>({kind:"tv",id:995000+n}))
  ];

  const ordered=rows=>[...rows].sort(
    (a,b)=>a.kind.localeCompare(b.kind)||a.id-b.id
  );

  expect(ordered(creditsRequests))
    .toEqual(ordered(expectedCredits));

  expect(requests.map(r=>`${r.kind}:${r.page}`).sort())
    .toEqual(["movie:1","tv:1"]);

  expect(peakCredits).toBeLessThanOrEqual(5);

  pass("Real TMDB adapter routes twelve movie and eight TV credit requests");

  await more.click();

  await exactCards(range(1,20).map(directorId));

  await expect(more).toBeEnabled();
  await expect(more).toHaveAttribute("data-hof-local","false");

  expect(requests.length).toBe(2);

  pass("Local pagination expands directors without additional discovery");

  const directorTV=hall.locator(
    `[data-hof-card="${directorId(13)}"]`
  );

  const directorMovie=hall.locator(
    `[data-hof-card="${directorId(1)}"]`
  );

  await expect(directorMovie.locator(
    '[data-hof-work="995001"]'
  )).toHaveCount(1);

  await expect(directorTV.locator(
    `[data-hof-work="${BASE+995001}"]`
  )).toHaveCount(1);

  await expect(directorTV.locator(
    '[data-hof-work="995001"]'
  )).toHaveCount(0);

  await expect(hall.locator(
    '[data-hof-card="997001"]'
  )).toHaveCount(0);

  pass("Director professions deduplicated and movie TV work identities separated");

  const feature=hall.locator(".kg-hof-spotlight");

  const featuredWorkIds=()=>feature.locator(
    "[data-hof-work]"
  ).evaluateAll(nodes=>
    nodes.map(n=>Number(n.dataset.hofWork))
  );

  const featureHistory=[];

  async function exactFeature(mode,id,n){

    await expect(feature).toBeVisible();

    await expect(feature.locator(
      ".kg-hof-feature-label"
    )).toHaveText(
      mode==="directors"?"Режиссёр месяца":"Актёр месяца"
    );

    const profile=feature.locator(".kg-hof-feature-link");

    await expect(profile)
      .toHaveAttribute("data-hof-person",String(id));

    await expect(profile)
      .toHaveText(`Featured ${id}`);

    await expect(feature.locator(
      ".kg-hof-identity p"
    )).toHaveText("First biography paragraph.");

    await expect.poll(featuredWorkIds).toEqual([
      995000+n,
      BASE+995000+n,
      995001+n
    ]);

    featureHistory.push({mode,id});
  }

  async function exactMetrics(){

    const metrics=feature.locator(
      ".kg-hof-metrics > span"
    );

    await expect(metrics).toHaveText([
      "Работ: 5",
      "★ 8 TMDB",
      "2020–2028"
    ]);

    await expect(feature.locator(
      ".kg-hof-works button"
    )).toHaveCount(3);
  }

  async function exactHydratedCard(id,mode,n){

    const card=hall.locator(
      `[data-hof-card="${id}"]`
    );

    await card.scrollIntoViewIfNeeded();

    await expect(card.locator(
      "[data-hof-card-meta]"
    )).toContainText(
      "Работ в фильмографии: 5"
    );

    await expect(card.locator(
      ".kg-hof-credit-list small"
    )).toHaveText(
      mode==="directors"?"Знаковые фильмы":"Знаковые роли"
    );

    await expect.poll(()=>card.locator(
      "[data-hof-work]"
    ).evaluateAll(nodes=>
      nodes.map(n=>Number(n.dataset.hofWork))
    )).toEqual([
      995003+n,
      995000+n,
      BASE+995000+n
    ]);
  }

  const banner=hall.locator("[data-hof-banner]");

  await expect(banner).toHaveCount(1);

  await expect(banner).toHaveAttribute(
    "src","assets/hall-of-fame/banner.png"
  );

  await expect.poll(()=>banner.evaluate(img=>
    img.complete&&img.naturalWidth>0
  )).toBe(true);

  pass("Local Hall banner loads successfully");

  await exactFeature("directors",7399,1);

  pass("December director feature has exact identity and first biography paragraph");

  await exactMetrics();

  await expect(feature.locator(
    ".kg-hof-identity .kg-hof-photo img"
  )).toHaveCount(1);

  const directorPortrait=feature.locator(
    ".kg-hof-identity .kg-hof-photo img"
  );

  await directorPortrait.scrollIntoViewIfNeeded();

  await expect(directorPortrait).toHaveAttribute(
    "src",
    "https://image.tmdb.org/t/p/w342/hall-person.jpg"
  );

  await expect.poll(()=>directorPortrait.evaluate(img=>
    img.complete&&img.naturalWidth>0
  )).toBe(true);


  pass("Director feature shows exact metrics and three released illustrated works");

  await exactHydratedCard(directorId(1),"directors",1);

  pass("Director catalogue card hydrates exact role-specific filmography");

  await tab("actors").click();

  await exactCards(range(1,16).map(actorId));

  await exactFeature("actors",5064,7);

  pass("December actor feature uses independent identity and works");

  await exactMetrics();

  await expect(feature.locator(
    ".kg-hof-identity .kg-hof-photo img"
  )).toHaveCount(0);

  await expect(feature.locator(
    ".kg-hof-identity .kg-hof-photo svg"
  )).toBeVisible();

  pass("Actor feature preserves metrics and portrait fallback");

  await exactHydratedCard(actorId(1),"actors",7);

  pass("Actor catalogue card hydrates exact role-specific filmography");

  await tab("directors").click();

  await exactFeature("directors",7399,1);
  await exactMetrics();

  expect(personRequests.filter(id=>id===7399))
    .toHaveLength(1);

  expect(personRequests.filter(id=>id===5064))
    .toHaveLength(1);

  expect(personRequests.filter(id=>id===directorId(1)))
    .toHaveLength(1);

  expect(personRequests.filter(id=>id===actorId(1)))
    .toHaveLength(1);

  pass("Returning to featured people and hydrated cards reuses role-specific cache");

  await hall.locator("[data-hof-back]").click();
  await expect(hall).toBeHidden();

  await page.clock.setFixedTime(
    new Date("2027-01-15T12:00:00Z")
  );

  await openButton.click();

  await expect(hall).toBeVisible();

  await exactFeature("directors",525,1);
  await exactMetrics();

  pass("January reopening rotates director to the next exact identity");

  await tab("actors").click();

  await exactFeature("actors",2037,7);
  await exactMetrics();

  await expect(feature.locator(
    ".kg-hof-identity .kg-hof-photo img"
  )).toHaveCount(0);

  pass("January actor rotation remains independent from director rotation");

  const featuredRequests=personRequests.filter(id=>
    featuredDirectors.includes(id)||
    featuredActors.includes(id)
  );

  expect(featuredRequests).toEqual([
    7399,5064,525,2037
  ]);

  expect(requests.length).toBe(2);
  expect(creditsRequests.length).toBe(20);

  await hall.locator("[data-hof-back]").click();

  await expect(hall).toBeHidden();
  await expect(openButton).toBeVisible();

  expect(errors).toEqual([]);

  pass("Monthly rotation and filmography hydration preserve discovery cache without JavaScript errors");

  expect(checks).toBe(16);

  console.log("HALL_FEATURE_HISTORY:",JSON.stringify(featureHistory));
  console.log("HALL_FEATURE_REQUESTS:",JSON.stringify(featuredRequests));
  console.log("HALL_HYDRATED_REQUESTS:",JSON.stringify(
    personRequests.filter(id=>
      id===directorId(1)||id===actorId(1)
    )
  ));
  console.log("HALL_DISCOVERY_COUNT:",requests.length);
  console.log("HALL_CREDITS_COUNT:",creditsRequests.length);
  console.log("HALL_FIXTURE_IMAGES:",JSON.stringify(
    fixtureImageRequests
  ));
  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("HALL_FEATURE: PASS");
});
