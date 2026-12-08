"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");


test("FT-04.10 Hall catalogue and pagination",async({page,context,baseURL})=>{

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

  await tab("actors").click();

  await expect(tab("actors"))
    .toHaveAttribute("aria-pressed","true");

  await expect(tab("directors"))
    .toHaveAttribute("aria-pressed","false");

  await exactCards(range(1,16).map(actorId));

  await expect(hall.locator(
    "#kg-hof-catalog-title"
  )).toHaveText("Актёры");

  pass("Actor tab has independent sixteen-person display limit");

  await more.click();

  await exactCards([
    ...range(1,20).map(actorId),
    sharedActor
  ]);

  await expect(more).toBeEnabled();

  expect(requests.length).toBe(2);

  await expect(hall.locator(
    '[data-hof-card="997002"]'
  )).toHaveCount(0);

  pass("Actor catalogue deduplicates shared actors and excludes seventh cast member");

  await tab("directors").click();

  await exactCards(range(1,20).map(directorId));

  await expect(more).toHaveAttribute("data-hof-local","false");

  pass("Returning to directors preserves independent pagination");

  await more.click();

  const finalIndexes=[
    ...range(1,20),22,23,24
  ];

  await exactCards(finalIndexes.map(directorId));

  await expect(more).toBeHidden();

  expect(requests.map(r=>`${r.kind}:${r.page}`).sort())
    .toEqual(["movie:1","movie:2","tv:1","tv:2"]);

  const finalCredits=[
    ...expectedCredits,
    ...[21,22].map(n=>({kind:"movie",id:995000+n})),
    ...[23,24].map(n=>({kind:"tv",id:995000+n}))
  ];

  expect(ordered(creditsRequests))
    .toEqual(ordered(finalCredits));

  pass("Remote pagination loads exact second pages and deduplicates existing people");

  await tab("actors").click();

  await exactCards([
    ...finalIndexes.map(actorId),
    sharedActor
  ]);

  await expect(more).toBeHidden();

  pass("Second-page catalogue data shared across actor and director tabs");

  await hall.locator("[data-hof-back]").click();

  await expect(hall).toBeHidden();

  await openButton.click();

  await expect(hall).toBeVisible();

  await expect(tab("actors"))
    .toHaveAttribute("aria-pressed","true");

  await exactCards([
    ...finalIndexes.map(actorId),
    sharedActor
  ]);

  expect(requests.length).toBe(4);
  expect(creditsRequests.length).toBe(24);

  pass("Reopen preserves selected tab and cached catalogue without extra discovery");

  await hall.locator("[data-hof-back]").click();

  await expect(hall).toBeHidden();

  await expect(openButton).toBeVisible();

  expect(errors).toEqual([]);

  pass("Hall closes through real navigation without JavaScript errors");

  expect(checks).toBe(12);

  console.log("HALL_DISCOVERY:",JSON.stringify(requests));
  console.log("HALL_CREDITS:",JSON.stringify(creditsRequests));
  console.log("HALL_PEAK_CREDITS:",peakCredits);
  console.log("HALL_DIRECTORS:",JSON.stringify(finalIndexes.map(directorId)));
  console.log("HALL_ACTORS:",JSON.stringify([
    ...finalIndexes.map(actorId),sharedActor
  ]));

  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("HALL_CATALOGUE: PASS");
});
