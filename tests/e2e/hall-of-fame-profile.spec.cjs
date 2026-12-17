"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");


test("FT-04.10 Hall person profiles and filmography",async({page,context,baseURL})=>{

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
  const profileNetwork=[];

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
        vote_count:800,vote_average:9.2
      },
      {
        ...work("movie",n+1),
        vote_count:700,vote_average:8.8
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
          vote_count:9998,vote_average:9.5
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

      profileNetwork.push({
        id,
        language:url.searchParams.get("language"),
        combined:Boolean(
          url.searchParams.get("append_to_response")
            ?.includes("combined_credits")
        )
      });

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
        birthday:"1980-01-01",
        place_of_birth:"Hall Test City",
        also_known_as:[],
        biography:"First biography paragraph.\n\nSecond biography paragraph.",
        combined_credits:{
          crew:isDirector?fullWorks(1,"directors"):[],
          cast:isActor?fullWorks(7,"actors"):[]
        }
      });
    }
  );


  await context.route(
    /\/3\/person\/\d+\/images(?:\?|$)/,
    async route=>{

      const id=Number(
        new URL(route.request().url()).pathname.split("/")[3]
      );

      if(![...featuredDirectors,...featuredActors].includes(id)&&
         !(id>=996000&&id<=996199)){
        return route.fallback();
      }

      return fulfill(route,{id,profiles:[]});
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
  const profile=page.locator("#kg-person-modal");
  const main=hall.locator(".kg-hof-main");

  const films=profile.locator("[data-kg-person-film-open]");
  const transitions=[];
  const filterEvidence={};

  const directorWorks=[
    995001,BASE+995001,
    995002,995003,995004
  ];

  const actorWorks=[
    995007,BASE+995007,
    995008,995009,995010
  ];

  const allDirectorWorks=[...directorWorks,995006];

  const orderedFilmIds=values=>[...values].sort((a,b)=>a-b);

  const actualFilmIds=()=>films.evaluateAll(nodes=>
    nodes.map(n=>Number(n.dataset.kgPersonFilmOpen))
  );

  async function exactFilms(wanted){

    await expect(films).toHaveCount(wanted.length);

    await expect.poll(async()=>
      orderedFilmIds(await actualFilmIds())
    ).toEqual(orderedFilmIds(wanted));

    await expect(profile.locator(
      "[data-kg-person-credit-total]"
    )).toHaveText(`(${wanted.length})`);

    return await actualFilmIds();
  }

  const roleFilter=value=>profile.locator(
    `[data-kg-person-role-filter="${value}"]`
  );

  const mediaFilter=value=>profile.locator(
    `[data-kg-person-media-filter="${value}"]`
  );

  const sortFilter=value=>profile.locator(
    `[data-kg-person-sort="${value}"]`
  );

  const directorCards=range(1,20).map(directorId);
  const actorCards=range(1,16).map(actorId);

  const history=()=>page.evaluate(()=>
    Object.fromEntries(
      Object.keys(localStorage)
        .filter(key=>/seen|watched/i.test(key))
        .sort()
        .map(key=>[key,localStorage.getItem(key)])
    )
  );

  const beforeHistory=await history();

  async function openProfile(
    opener,id,name,mode,origin,wanted
  ){

    await opener.scrollIntoViewIfNeeded();

    const scrollBefore=await main.evaluate(
      node=>node.scrollTop
    );

    await opener.click();

    await expect(profile).toBeVisible();

    await expect(profile).toHaveAttribute(
      "data-person-id",String(id)
    );

    await expect(profile.locator(
      "[data-kg-person-title]"
    )).toHaveText(name);

    await expect(profile.locator(
      "[data-kg-person-age]"
    )).toHaveText("46 лет");

    await expect(profile.locator(
      "[data-kg-person-location]"
    )).toHaveText("Hall Test City");

    await expect(profile.locator(
      "[data-kg-person-bio-preview]"
    )).toHaveText(
      "First biography paragraph. Second biography paragraph."
    );

    await exactFilms(wanted);

    await expect(profile.locator(
      "[data-kg-person-count]"
    )).toHaveText(String(wanted.length));

    await expect(roleFilter("all"))
      .toHaveAttribute("aria-pressed","true");

    await expect(mediaFilter("all"))
      .toHaveAttribute("aria-pressed","true");

    await expect(sortFilter("new"))
      .toHaveAttribute("aria-pressed","true");

    const record={
      id:Number(await profile.getAttribute("data-person-id")),
      name:await profile.locator(
        "[data-kg-person-title]"
      ).textContent(),
      mode,
      origin,
      projects:orderedFilmIds(await actualFilmIds()),
      returned:false,
      scrollBefore
    };

    transitions.push(record);

    return record;
  }

  async function returnToHall(
    opener,record,wantedCards
  ){

    await profile.locator(
      "[data-kg-person-close]"
    ).click();

    await expect(profile).toHaveCount(0);

    await expect(hall).toBeVisible();

    await expect(tab(record.mode))
      .toHaveAttribute("aria-pressed","true");

    await exactCards(wantedCards);

    await expect(opener).toBeFocused();

    await expect.poll(async()=>
      Math.abs(
        await main.evaluate(node=>node.scrollTop)
        -record.scrollBefore
      )
    ).toBeLessThanOrEqual(2);

    record.returned=true;
  }

  const decemberDirector=feature.locator(
    '[data-hof-person="7399"]'
  );

  await expect(decemberDirector).toBeVisible();

  let record=await openProfile(
    decemberDirector,7399,"Featured 7399",
    "directors","director-feature",allDirectorWorks
  );

  pass("Director feature opens exact person profile with biography and personal metadata");

  await expect(profile.locator(
    "[data-kg-person-roles] > span"
  )).toHaveText(["Режиссёр","Продюсер"]);

  await expect(roleFilter("director"))
    .toHaveText("Режиссёр (5)");

  await expect(roleFilter("producer"))
    .toHaveText("Продюсер (1)");

  await expect(profile.locator(
    "[data-kg-person-favorites]"
  )).toHaveText("0");

  await expect(profile.locator(
    `[data-kg-person-film-open="${BASE+995001}"] .kgpi-credit-kind`
  )).toHaveText("Сериал");

  await expect(profile.locator(
    '[data-kg-person-film-open="995001"] .kgpi-credit-kind'
  )).toHaveText("Фильм");

  pass("Profile merges exact unique movie and TV credits and profession counts");

  expect((await actualFilmIds())[0]).toBe(995003);

  await sortFilter("rating").click();

  await expect(sortFilter("rating"))
    .toHaveAttribute("aria-pressed","true");

  await expect.poll(async()=>
    (await actualFilmIds()).slice(0,3)
  ).toEqual([
    995006,BASE+995001,995002
  ]);

  filterEvidence.ratingTop=(
    await actualFilmIds()
  ).slice(0,3);

  await sortFilter("new").click();

  await expect.poll(async()=>
    (await actualFilmIds())[0]
  ).toBe(995003);

  pass("Profile rating and release date sorting produce exact leading works");

  await roleFilter("director").click();

  filterEvidence.director=orderedFilmIds(
    await exactFilms(directorWorks)
  );

  await mediaFilter("tv").click();

  filterEvidence.directorTV=await exactFilms([
    BASE+995001
  ]);

  await expect(roleFilter("director"))
    .toHaveAttribute("aria-pressed","true");

  await expect(mediaFilter("tv"))
    .toHaveAttribute("aria-pressed","true");

  pass("Director profession and TV filters combine correctly");

  await roleFilter("producer").click();

  await exactFilms([]);

  await expect(profile.locator(
    "[data-kg-person-films]"
  )).toHaveText("Ничего не найдено");

  await expect(profile.locator(
    "[data-kg-person-more]"
  )).toBeHidden();

  filterEvidence.producerTV=await actualFilmIds();

  await mediaFilter("movie").click();

  filterEvidence.producerMovie=await exactFilms([
    995006
  ]);

  await roleFilter("all").click();
  await mediaFilter("all").click();

  await exactFilms(allDirectorWorks);

  pass("Empty combined filter and producer recovery preserve full filmography");

  await returnToHall(
    decemberDirector,record,directorCards
  );

  pass("Closing director feature profile restores Hall catalogue scroll and focus");

  const directorDetailRequests=()=>profileNetwork.filter(
    row=>row.id===7399&&row.combined
  ).length;

  expect(directorDetailRequests()).toBe(2);

  record=await openProfile(
    decemberDirector,7399,"Featured 7399",
    "directors","director-feature-repeat",allDirectorWorks
  );

  await returnToHall(
    decemberDirector,record,directorCards
  );

  expect(directorDetailRequests()).toBe(2);

  pass("Repeated profile opening reuses person details cache");

  const directorName=hall.locator(
    `[data-hof-card="${directorId(1)}"] .kg-hof-person`
  );

  record=await openProfile(
    directorName,directorId(1),
    `Hall Person ${directorId(1)}`,
    "directors","director-name",allDirectorWorks
  );

  await returnToHall(
    directorName,record,directorCards
  );

  pass("Director catalogue name opens correct profile and restores originating card");

  await tab("actors").click();

  await exactCards(actorCards);

  const actorPortrait=hall.locator(
    `[data-hof-card="${actorId(1)}"] .kg-hof-portrait-button`
  );

  record=await openProfile(
    actorPortrait,actorId(1),
    `Hall Person ${actorId(1)}`,
    "actors","actor-portrait",actorWorks
  );

  await expect(profile.locator(
    "[data-kg-person-roles] > span"
  )).toHaveText(["Актёр"]);

  await expect(roleFilter("director")).toHaveCount(0);
  await expect(roleFilter("producer")).toHaveCount(0);

  await expect(roleFilter("actor"))
    .toHaveText("Актёр (5)");

  await returnToHall(
    actorPortrait,record,actorCards
  );

  pass("Actor portrait opens independent exact acting filmography");

  const decemberActor=feature.locator(
    '[data-hof-person="5064"]'
  );

  await expect(decemberActor).toBeVisible();

  record=await openProfile(
    decemberActor,5064,"Featured 5064",
    "actors","actor-feature",actorWorks
  );

  await expect(profile.locator(
    "[data-kg-person-image] svg"
  )).toBeVisible();

  await expect(profile.locator(
    "[data-kg-person-image] img"
  )).toHaveCount(0);

  await mediaFilter("tv").click();

  filterEvidence.actorTV=await exactFilms([
    BASE+995007
  ]);

  await returnToHall(
    decemberActor,record,actorCards
  );

  pass("Actor monthly profile handles missing portrait and TV filter with correct return");

  expect(requests.length).toBe(2);
  expect(creditsRequests.length).toBe(20);

  expect(await history()).toEqual(beforeHistory);

  expect(transitions.every(row=>row.returned)).toBe(true);

  pass("Profile navigation preserves discovery cache and viewing history");

  await hall.locator("[data-hof-back]").click();

  await expect(hall).toBeHidden();
  await expect(profile).toHaveCount(0);
  await expect(openButton).toBeVisible();

  expect(errors).toEqual([]);

  pass("All person profiles and Hall close without JavaScript errors");

  expect(checks).toBe(17);

  console.log("HALL_PROFILE_TRANSITIONS:",JSON.stringify(
    transitions
  ));

  console.log("HALL_PROFILE_FILTERS:",JSON.stringify(
    filterEvidence
  ));

  console.log("HALL_PROFILE_CACHE_REQUESTS:",directorDetailRequests());
  console.log("HALL_DISCOVERY_COUNT:",requests.length);
  console.log("HALL_CREDITS_COUNT:",creditsRequests.length);
  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("HALL_PROFILES: PASS");
});
