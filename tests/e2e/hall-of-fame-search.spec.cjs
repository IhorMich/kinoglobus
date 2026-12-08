"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");


test("FT-04.10 Hall search alphabet and sorting",async({page,context,baseURL})=>{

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
    name:id>=996001&&id<=996020
      ? ({
          996001:"Hall Zulu",
          996002:"Hall Alpha",
          996003:"Hall Éclair",
          996004:"Hall Beta"
        }[id]||`Hall ${id} Delta`)
      : `Hall Person ${id}`,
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


  const searchRequests=[];

  const searchPeople=[
    person(996001,{
      name:"Hall Zulu",
      popularity:99,
      known_for_department:"Acting",
      known_for:[work("movie",1)]
    }),
    person(996050,{
      name:"Hall Alpha",
      popularity:60,
      known_for_department:"Directing",
      known_for:[work("movie",2)]
    }),
    person(996051,{
      name:"Hall Éclair",
      popularity:80,
      known_for_department:"Directing",
      known_for:[work("tv",1)]
    }),
    person(996150,{
      name:"Hall Omega",
      popularity:90,
      known_for_department:"Acting",
      known_for:[work("movie",3)]
    }),
    person(996151,{
      name:"Hall Beta",
      popularity:70,
      known_for_department:"Acting",
      known_for:[work("tv",2)]
    }),
    person(997003,{
      name:"Hall Writer",
      popularity:100,
      known_for_department:"Writing",
      known_for:[]
    })
  ];

  await context.route(
    /\/3\/search\/person(?:\?|$)/,
    async route=>{

      const q=new URL(route.request().url()).searchParams;
      const query=q.get("query");

      if(!["hall","missing"].includes(query)){
        return route.fallback();
      }

      searchRequests.push({
        query,
        language:q.get("language"),
        page:q.get("page")
      });

      const rows=query==="hall"?searchPeople:[];

      return fulfill(route,{
        page:1,
        total_pages:1,
        total_results:rows.length,
        results:rows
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

  const sort=hall.locator("[data-hof-sort]");
  const input=hall.getByRole("searchbox");
  const clear=hall.locator("[data-hof-clear]");
  const status=hall.locator(".kg-hof-status");

  const letter=value=>hall.locator(
    `[data-hof-letter="${value}"]`
  );

  const sorted=[
    2,4,...range(5,20),3,1
  ].map(directorId);

  await sort.selectOption("name");

  await exactCards(sorted);

  await expect(sort).toHaveValue("name");

  pass("Surname sorting produces exact director order");

  await expect(letter("e")).toHaveText("E");

  await letter("e").click();

  await exactCards([directorId(3)]);

  await expect(letter("e"))
    .toHaveAttribute("aria-pressed","true");

  await expect(cards.first().locator(".kg-hof-person"))
    .toHaveText("Hall Éclair");

  pass("Alphabet normalizes accented surnames and selects the exact person");

  await letter("").click();

  await exactCards(sorted.slice(0,16));

  await expect(letter(""))
    .toHaveAttribute("aria-pressed","true");

  pass("Resetting alphabet restores the sorted catalogue");

  await input.fill("h");

  await exactCards(sorted.slice(0,16));

  // Allow the complete 240 ms debounce interval to elapse.
  await page.waitForTimeout(350);

  expect(searchRequests).toEqual([]);

  await expect(clear).toBeVisible();

  pass("Single-character query does not request person search");

  await input.fill("  hall  ");

  await exactCards([996050,996051,996001]);

  expect(searchRequests).toEqual([{
    query:"hall",
    language:"ru-RU",
    page:"1"
  }]);

  await expect(status).toBeHidden();
  await expect(more).toBeHidden();

  await expect(hall.locator(
    '[data-hof-card="997003"]'
  )).toHaveCount(0);

  await expect(hall.locator(
    '[data-hof-card="996150"]'
  )).toHaveCount(0);

  pass("Director search trims query filters professions and preserves known directors");

  await letter("e").click();

  await exactCards([996051]);

  await expect(letter("e"))
    .toHaveAttribute("aria-pressed","true");

  pass("Alphabet filter combines with director search results");

  await tab("actors").click();

  await expect(tab("actors"))
    .toHaveAttribute("aria-pressed","true");

  await expect(input).toHaveValue("");
  await expect(sort).toHaveValue("popularity");
  await expect(clear).toBeHidden();

  await exactCards(range(1,16).map(actorId));

  expect(searchRequests.length).toBe(1);

  pass("Actor tab retains independent query sorting and alphabet state");

  await input.fill("hall");

  const actorSearch=[996001,996150,996151];

  await exactCards(actorSearch);

  expect(searchRequests.length).toBe(2);

  await expect(hall.locator(
    '[data-hof-card="996050"]'
  )).toHaveCount(0);

  await expect(hall.locator(
    '[data-hof-card="996051"]'
  )).toHaveCount(0);

  pass("Actor search selects exact acting identities in popularity order");

  await tab("directors").click();

  await expect(input).toHaveValue("  hall  ");
  await expect(sort).toHaveValue("name");

  await exactCards([996051]);

  await expect(letter("e"))
    .toHaveAttribute("aria-pressed","true");

  expect(searchRequests.length).toBe(2);

  pass("Returning to directors restores search alphabet and sorting without new request");

  await input.fill("missing");

  await expect(status).toHaveText("Ничего не найдено");
  await expect(status).toBeVisible();

  await expect(cards).toHaveCount(0);
  await expect(more).toBeHidden();

  await expect(hall.locator(".kg-hof-letters"))
    .toBeHidden();

  expect(searchRequests.length).toBe(3);

  pass("Empty search displays correct message and hides unavailable controls");

  await clear.click();

  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await expect(clear).toBeHidden();

  await exactCards(sorted.slice(0,16));

  await expect(sort).toHaveValue("name");

  await expect(letter(""))
    .toHaveAttribute("aria-pressed","true");

  await expect(status).toBeHidden();

  pass("Clearing search restores catalogue alphabet and input focus");

  const expectedRequests=[
    {query:"hall",language:"ru-RU",page:"1"},
    {query:"hall",language:"ru-RU",page:"1"},
    {query:"missing",language:"ru-RU",page:"1"}
  ];

  expect(searchRequests).toEqual(expectedRequests);
  expect(requests.length).toBe(2);
  expect(creditsRequests.length).toBe(20);

  const finalIds=await ids();

  await hall.locator("[data-hof-back]").click();

  await expect(hall).toBeHidden();
  await expect(openButton).toBeVisible();

  expect(errors).toEqual([]);

  pass("Search preserves original discovery cache and navigation without JavaScript errors");

  expect(checks).toBe(17);

  console.log("HALL_SEARCH_REQUESTS:",JSON.stringify(searchRequests));
  console.log("HALL_SEARCH_FINAL_IDS:",JSON.stringify(finalIds));
  console.log("HALL_ACTOR_SEARCH_IDS:",JSON.stringify(actorSearch));
  console.log("HALL_DISCOVERY_COUNT:",requests.length);
  console.log("HALL_CREDITS_COUNT:",creditsRequests.length);
  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("HALL_SEARCH: PASS");
});
