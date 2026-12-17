"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");


test("FT-04.10 Hall catalogue API recovery",async({page,context,baseURL})=>{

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
  // Keep the actor spotlight pending while checking the recovered catalogue.
  let actorFeature;

  let activeCredits=0;
  let peakCredits=0;

  await installHttpMock(context);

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
      if(actorFeature && featured.includes(id))await actorFeature.promise;

      // Empty complete credits preserve the catalogue's
      // fallback previews derived from discovered works.
      return fulfill(route,{
        ...person(id),
        biography:"Controlled Hall biography.",
        combined_credits:{crew:[],cast:[]}
      });
    }
  );


  let recoveryPhase="discovery-failure";
  const recoveryFailures=[];

  await context.route(
    /\/3\/discover\/(?:movie|tv)(?:\?|$)/,
    async route=>{

      const url=new URL(route.request().url());

      if(
        url.searchParams.get("sort_by")!=="popularity.desc"||
        url.searchParams.get("vote_count.gte")!=="250"
      ){
        return route.fallback();
      }

      if(recoveryPhase!=="discovery-failure"){
        return route.fallback();
      }

      recoveryFailures.push({
        phase:recoveryPhase,
        kind:url.pathname.split("/").at(-1),
        page:Number(url.searchParams.get("page")),
        status:503
      });

      return route.fulfill({
        status:503,
        contentType:"application/json",
        headers:{"access-control-allow-origin":"*"},
        body:JSON.stringify({
          success:false,
          status_message:"Controlled Hall discovery outage"
        })
      });
    }
  );

  await context.route(
    /\/3\/(?:movie|tv)\/995\d{3}\/credits(?:\?|$)/,
    async route=>{

      if(recoveryPhase!=="credits-failure"){
        return route.fallback();
      }

      const url=new URL(route.request().url());
      const [,kind,raw]=url.pathname.match(
        /\/3\/(movie|tv)\/(\d+)\/credits$/
      );

      recoveryFailures.push({
        phase:recoveryPhase,
        kind,
        id:Number(raw),
        status:503
      });

      return route.fulfill({
        status:503,
        contentType:"application/json",
        headers:{"access-control-allow-origin":"*"},
        body:JSON.stringify({
          success:false,
          status_message:"Controlled Hall credits outage"
        })
      });
    }
  );

  await context.addInitScript(origin=>{

    if(location.origin!==origin)return;

    localStorage.setItem(
      "tmdbKey",JSON.stringify("moven-test-key")
    );

    localStorage.setItem("seen","[]");

    localStorage.setItem(
      "kgHallTab.v1",JSON.stringify("directors")
    );

  },new URL(baseURL).origin);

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

  const recoveryStatus=hall.locator('.kg-hof-catalog > [role="status"]');
  await expect(recoveryStatus).toHaveCount(1);
  const recoveryMore=hall.locator("[data-hof-more]");
  const recoveryCards=hall.locator("[data-hof-card]");

  const recoveryIds=()=>recoveryCards.evaluateAll(nodes=>
    nodes.map(n=>Number(n.dataset.hofCard))
  );

  const recoveryStorage=()=>page.evaluate(()=>
    Object.fromEntries(
      Object.keys(localStorage)
        .filter(key=>/seen|watched|bookmark|favorite|kgPersonActions/i.test(key))
        .sort()
        .map(key=>[key,localStorage.getItem(key)])
    )
  );

  const recoveryBefore=await recoveryStorage();
  const recoveryEvidence=[];

  async function expectCatalogueError(){

    await expect(recoveryStatus)
      .toHaveText("Не удалось загрузить каталог.");

    await expect(recoveryStatus).toBeVisible();

    await expect(recoveryCards).toHaveCount(0);

    await expect(recoveryMore).toBeVisible();
    await expect(recoveryMore).toBeEnabled();

    await expect(recoveryMore).toHaveText("Повторить");

    await expect(recoveryMore)
      .toHaveAttribute("data-hof-local","false");
  }

  await expectCatalogueError();

  expect(recoveryFailures.map(row=>[
    row.kind,row.page,row.status
  ]).sort()).toEqual([
    ["movie",1,503],["tv",1,503]
  ]);

  expect(requests.length).toBe(0);
  expect(creditsRequests.length).toBe(0);

  recoveryEvidence.push({
    phase:"discovery-failure",
    cards:await recoveryIds(),
    message:await recoveryStatus.textContent()
  });

  pass("Both discovery failures display error and enabled retry without false results");

  recoveryPhase="credits-failure";

  await recoveryMore.click();

  await expect.poll(()=>recoveryFailures.filter(
    row=>row.phase==="credits-failure"
  ).length).toBe(20);

  await expectCatalogueError();

  expect(requests.length).toBe(2);

  expect(requests.map(row=>[
    row.kind,row.page
  ]).sort()).toEqual([
    ["movie",1],["tv",1]
  ]);

  pass("Retry after discovery outage requests the original first pages");

  const recoveryExpectedCredits=[
    ...Array.from({length:12},(_,i)=>`movie:${995001+i}`),
    ...Array.from({length:8},(_,i)=>`tv:${995001+i}`)
  ].sort();

  expect(recoveryFailures.filter(
    row=>row.phase==="credits-failure"
  ).map(row=>`${row.kind}:${row.id}`).sort())
    .toEqual(recoveryExpectedCredits);

  expect(creditsRequests.length).toBe(0);

  recoveryEvidence.push({
    phase:"credits-failure",
    cards:await recoveryIds(),
    message:await recoveryStatus.textContent()
  });

  pass("All twenty credit failures preserve empty catalogue and retry control");

  expect(await recoveryStorage()).toEqual(recoveryBefore);

  await expect(hall.locator(
    '[data-hof-tab="directors"]'
  )).toHaveAttribute("aria-pressed","true");

  pass("Both failed attempts preserve user data and selected profession");

  recoveryPhase="healthy";

  await recoveryMore.click();

  const recoveredDirectors=Array.from(
    {length:20},(_,i)=>996001+i
  );

  await expect.poll(()=>recoveryFailures.length).toBe(22);

  await expect.poll(()=>creditsRequests.length).toBe(20);

  await expect(recoveryMore).toBeEnabled();

  await expect.poll(async()=>
    (await recoveryIds()).sort((a,b)=>a-b)
  ).toEqual(recoveredDirectors);

  expect(requests.map(row=>[
    row.kind,row.page
  ]).sort()).toEqual([
    ["movie",1],["movie",1],
    ["tv",1],["tv",1]
  ]);

  pass("Recovery loads exact complete first-page director catalogue without skipping pages");

  expect(creditsRequests.map(row=>
    `${row.kind}:${row.id}`
  ).sort()).toEqual(recoveryExpectedCredits);

  await expect(recoveryStatus).toBeHidden();

  await expect(recoveryMore).toHaveText("Показать ещё");

  await expect(recoveryMore)
    .toHaveAttribute("data-hof-local","false");

  recoveryEvidence.push({
    phase:"healthy",
    cards:(await recoveryIds()).sort((a,b)=>a-b),
    message:await recoveryStatus.textContent()
  });

  pass("Successful retry clears error and restores normal remote pagination");

  const recoveredActors=Array.from(
    {length:16},(_,i)=>996101+i
  );

  actorFeature=Promise.withResolvers();
  try{
    await tab("actors").click();
    await expect.poll(recoveryIds).toEqual(recoveredActors);
    await expect(hall.locator("[data-hof-spotlight] .kg-hof-status"))
      .toHaveText("Загружаем…");
    await expect(recoveryStatus).toBeHidden();
  }finally{
    actorFeature.resolve();
    actorFeature=null;
  }
  await expect(hall.locator("[data-hof-spotlight] .kg-hof-spotlight")).toBeVisible();

  expect(requests.length).toBe(4);
  expect(creditsRequests.length).toBe(20);

  pass("Recovered actor catalogue shares successful credits without extra discovery");

  await hall.locator('[data-hof-tab="directors"]').click();

  await expect.poll(async()=>
    (await recoveryIds()).sort((a,b)=>a-b)
  ).toEqual(recoveredDirectors);

  await hall.locator("[data-hof-back]").click();
  await expect(hall).toBeHidden();

  await openButton.click();

  await expect(hall).toBeVisible();

  await expect.poll(async()=>
    (await recoveryIds()).sort((a,b)=>a-b)
  ).toEqual(recoveredDirectors);

  await expect(recoveryStatus).toBeHidden();

  expect(requests.length).toBe(4);
  expect(creditsRequests.length).toBe(20);

  pass("Reopened Hall retains recovered catalogue without duplicate network requests");

  expect(await recoveryStorage()).toEqual(recoveryBefore);

  expect(recoveryFailures.length).toBe(22);

  await hall.locator("[data-hof-back]").click();

  await expect(hall).toBeHidden();
  await expect(openButton).toBeVisible();

  expect(errors).toEqual([]);

  pass("Catalogue recovery preserves user storage and navigation without JavaScript errors");

  expect(checks).toBe(10);

  console.log("HALL_RECOVERY_FAILURES:",JSON.stringify(
    recoveryFailures
  ));

  console.log("HALL_RECOVERY_EVIDENCE:",JSON.stringify(
    recoveryEvidence
  ));

  console.log("HALL_RECOVERY_DISCOVERY:",JSON.stringify(
    requests
  ));

  console.log("HALL_RECOVERY_CREDITS:",JSON.stringify(
    creditsRequests
  ));

  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("HALL_RECOVERY: PASS");
});
