"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");


test("FT-04.10 Hall partial API recovery observation",async({page,context,baseURL})=>{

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

      // Empty complete credits preserve the catalogue's
      // fallback previews derived from discovered works.
      return fulfill(route,{
        ...person(id),
        biography:"Controlled Hall biography.",
        combined_credits:{crew:[],cast:[]}
      });
    }
  );


  let recoveryPhase="partial";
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

      if(
        recoveryPhase!=="partial"||
        !url.pathname.endsWith("/tv")||
        url.searchParams.get("page")!=="1"
      ){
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

      if(
        recoveryPhase!=="partial"||
        !new URL(route.request().url()).pathname
          .endsWith("/movie/995012/credits")
      ){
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

  const partialStatus=hall.locator(".kg-hof-status");
  const partialMore=hall.locator("[data-hof-more]");
  const partialCards=hall.locator("[data-hof-card]");

  const partialIds=()=>partialCards.evaluateAll(nodes=>
    nodes.map(n=>Number(n.dataset.hofCard))
      .sort((a,b)=>a-b)
  );

  const partialStorage=()=>page.evaluate(()=>
    Object.fromEntries(
      Object.keys(localStorage)
        .filter(key=>/seen|watched|bookmark|favorite|kgPersonActions/i.test(key))
        .sort()
        .map(key=>[key,localStorage.getItem(key)])
    )
  );

  const partialBefore=await partialStorage();

  const initialExpected=Array.from(
    {length:11},(_,i)=>996001+i
  );

  const missingExpected=Array.from(
    {length:9},(_,i)=>996012+i
  );

  const finalExpected=[
    ...initialExpected,996022,996023,996024
  ];

  const completeExpected=[
    ...Array.from({length:20},(_,i)=>996001+i),
    996022,996023,996024
  ];

  const partialEvidence=[];

  async function snapshot(label){

    partialEvidence.push({
      label,
      ids:await partialIds(),
      discovery:requests.length,
      credits:creditsRequests.length,
      message:await partialStatus.textContent(),
      statusVisible:await partialStatus.isVisible(),
      moreVisible:await partialMore.isVisible()
    });
  }

  await expect.poll(()=>recoveryFailures.length).toBe(2);

  await expect.poll(()=>creditsRequests.length).toBe(11);

  await expect(partialMore).toBeEnabled();

  await expect.poll(partialIds).toEqual(initialExpected);

  expect(requests.map(row=>[
    row.kind,row.page
  ])).toEqual([["movie",1]]);

  expect(recoveryFailures).toEqual([
    {
      phase:"partial",kind:"tv",page:1,status:503
    },
    {
      phase:"partial",kind:"movie",id:995012,status:503
    }
  ]);

  expect(creditsRequests.map(row=>
    `${row.kind}:${row.id}`
  ).sort()).toEqual(
    Array.from(
      {length:11},(_,i)=>`movie:${995001+i}`
    ).sort()
  );

  pass("Partial outage preserves exact successful movie credits and identities");

  await expect(partialStatus).toBeHidden();

  await expect(partialMore).toBeVisible();

  await expect(partialMore).toHaveText("Показать ещё");

  await expect(partialMore)
    .toHaveAttribute("data-hof-local","false");

  await snapshot("partial-initial");

  pass("Partial catalogue is displayed without incomplete data warning");

  const affectedBefore=completeExpected.filter(
    id=>missingExpected.includes(id)
  );

  expect(affectedBefore).toEqual(missingExpected);

  expect((await partialIds()).filter(
    id=>missingExpected.includes(id)
  )).toEqual([]);

  expect(await partialStorage()).toEqual(partialBefore);

  pass("Nine first-page director identities are absent without changing user storage");

  recoveryPhase="healthy";

  await hall.locator("[data-hof-back]").click();

  await expect(hall).toBeHidden();

  await openButton.click();

  await expect(hall).toBeVisible();

  await expect.poll(partialIds).toEqual(initialExpected);

  await expect(partialMore).toBeEnabled();

  await expect(partialMore).toHaveText("Показать ещё");

  await expect(partialStatus).toBeHidden();

  // Observe immediate reopening without modifying
  // the application's catalogue or cache state.
  await page.waitForTimeout(500);

  expect(requests.length).toBe(1);
  expect(creditsRequests.length).toBe(11);

  await snapshot("healthy-reopen");

  pass("Reopening after API restoration retains incomplete cached catalogue");

  await partialMore.click();

  await expect.poll(()=>requests.length).toBe(3);

  await expect.poll(()=>creditsRequests.length).toBe(15);

  await expect.poll(partialIds).toEqual(finalExpected);

  expect(requests.map(row=>[
    row.kind,row.page
  ]).sort()).toEqual([
    ["movie",1],["movie",2],["tv",2]
  ]);

  pass("Remote pagination advances to page two without retrying failed first-page discovery");

  await expect(partialMore).toBeHidden();
  await expect(partialStatus).toBeHidden();

  expect((await partialIds()).filter(
    id=>missingExpected.includes(id)
  )).toEqual([]);

  expect(creditsRequests.some(row=>
    row.kind==="movie"&&row.id===995012
  )).toBe(false);

  await snapshot("partial-exhausted");

  pass("Exhausted partial catalogue retains missing identities and exposes no retry control");

  await hall.locator("[data-hof-back]").click();

  await expect(hall).toBeHidden();

  await page.reload({waitUntil:"domcontentloaded"});

  await expect(page.locator("#kg-launch-splash"))
    .toHaveCount(0,{timeout:30000});

  await openButton.click();

  await expect(hall).toBeVisible();

  await expect.poll(()=>requests.length).toBe(5);

  await expect.poll(()=>creditsRequests.length).toBe(35);

  await expect.poll(partialIds).toEqual(
    completeExpected.slice(0,16)
  );

  await expect(partialMore)
    .toHaveAttribute("data-hof-local","true");

  await partialMore.click();

  await expect.poll(partialIds).toEqual(
    completeExpected.slice(0,20)
  );

  await snapshot("reload-first-page");

  pass("Full application reload restores all twenty first-page director identities");

  await expect(partialMore)
    .toHaveAttribute("data-hof-local","false");

  await partialMore.click();

  await expect.poll(()=>requests.length).toBe(7);

  await expect.poll(()=>creditsRequests.length).toBe(39);

  await expect.poll(partialIds).toEqual(completeExpected);

  await expect(partialMore).toBeHidden();
  await expect(partialStatus).toBeHidden();

  expect((await partialIds()).filter(
    id=>missingExpected.includes(id)
  )).toEqual(missingExpected);

  await snapshot("reload-complete");

  pass("Healthy reload and pagination recover all nine missing identities");

  expect(recoveryFailures.length).toBe(2);

  expect(await partialStorage()).toEqual(partialBefore);

  await hall.locator("[data-hof-back]").click();

  await expect(hall).toBeHidden();
  await expect(openButton).toBeVisible();

  expect(errors).toEqual([]);

  pass("Partial recovery observation preserves user storage and navigation without JavaScript errors");

  expect(checks).toBe(10);

  console.log("HALL_PARTIAL_FAILURES:",JSON.stringify(
    recoveryFailures
  ));

  console.log("HALL_PARTIAL_EVIDENCE:",JSON.stringify(
    partialEvidence
  ));

  console.log("HALL_PARTIAL_MISSING:",JSON.stringify(
    missingExpected
  ));

  console.log("HALL_PARTIAL_DISCOVERY:",JSON.stringify(
    requests
  ));

  console.log("HALL_PARTIAL_CREDITS:",JSON.stringify(
    creditsRequests
  ));

  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("HALL_PARTIAL: OBSERVATION_CONFIRMED");
});
