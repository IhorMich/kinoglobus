"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");


test("FT-04.10 Hall favorite people and follow lifecycle",async({page,context,baseURL})=>{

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

  const profile=page.locator("#kg-person-modal");
  const director=directorId(1);
  const actor=actorId(1);
  const evidence=[];

  const directorName=hall.locator(
    `[data-hof-card="${director}"] .kg-hof-person`
  );

  const actorName=hall.locator(
    `[data-hof-card="${actor}"] .kg-hof-person`
  );

  const hallFavorite=id=>hall.locator(
    `[data-hof-favorite="${id}"]`
  );

  const profileFavorite=profile.locator(
    '[data-kg-person-action="favorite"]'
  );

  const headerFavorite=profile.locator(
    '.kgpi-person-header [data-kg-person-action="favorite"]'
  );

  const bodyFavorite=profile.locator(
    '.kgpi-person-actions [data-kg-person-action="favorite"]'
  );

  const follow=profile.locator(
    '[data-kg-person-action="follow"]'
  );

  const storedState=()=>page.evaluate(()=>{
    const data=JSON.parse(
      localStorage.getItem("kgPersonActions.v1")||"{}"
    );

    return Object.entries(data).map(([id,row])=>[
      Number(id),Boolean(row.favorite),Boolean(row.follow)
    ]).sort((a,b)=>a[0]-b[0]);
  });

  async function exactState(label,wanted){

    await expect.poll(storedState).toEqual(wanted);

    const favorites=wanted
      .filter(row=>row[1])
      .map(row=>row[0]);

    await expect.poll(()=>page.evaluate(()=>
      window.KGFavoritePersonIds().sort((a,b)=>a-b)
    )).toEqual(favorites);

    await expect.poll(()=>page.evaluate(()=>
      window.KGPeopleActions.list().map(row=>[
        row.id,Boolean(row.favorite),Boolean(row.follow)
      ]).sort((a,b)=>a[0]-b[0])
    )).toEqual(wanted);

    evidence.push({
      label,
      records:await storedState()
    });
  }

  async function exactFavorite(active){

    await expect(profileFavorite).toHaveCount(2);

    await expect(headerFavorite)
      .toHaveAttribute("aria-pressed",String(active));

    await expect(bodyFavorite)
      .toHaveAttribute("aria-pressed",String(active));
  }

  async function exactFollow(active){

    await expect(follow)
      .toHaveAttribute("aria-pressed",String(active));

    await expect(follow).toContainText(
      active?"Отслеживается":"Отслеживать"
    );
  }

  async function exactHallFavorite(id,active){

    await expect(hallFavorite(id))
      .toHaveAttribute("aria-pressed",String(active));

    await expect(hallFavorite(id)).toHaveText(
      active?"В любимых":"В любимые"
    );
  }

  async function openPerson(opener,id,count){

    await opener.click();

    await expect(profile).toBeVisible();

    await expect(profile).toHaveAttribute(
      "data-person-id",String(id)
    );

    await expect(profile.locator(
      "[data-kg-person-title]"
    )).toHaveText(`Hall Person ${id}`);

    await expect(profile.locator(
      "[data-kg-person-count]"
    )).toHaveText(String(count));
  }

  async function closePerson(opener){

    await profile.locator(
      "[data-kg-person-close]"
    ).click();

    await expect(profile).toHaveCount(0);
    await expect(hall).toBeVisible();
    await expect(opener).toBeFocused();
  }

  const unrelatedStorage=()=>page.evaluate(()=>
    Object.fromEntries(
      Object.keys(localStorage)
        .filter(key=>
          key!=="kgPersonActions.v1"&&
          /seen|watched|bookmark|favorite/i.test(key)
        )
        .sort()
        .map(key=>[key,localStorage.getItem(key)])
    )
  );

  const initialStorage=await unrelatedStorage();

  await exactHallFavorite(director,false);
  await exactState("initial",[]);

  pass("Initial person favorites and following are empty");

  await openPerson(directorName,director,6);

  await exactFavorite(false);
  await exactFollow(false);

  await bodyFavorite.click();

  await exactFavorite(true);
  await exactFollow(false);

  await exactState("director-favorite",[
    [director,true,false]
  ]);

  const directorMetadata=await page.evaluate(id=>
    JSON.parse(
      localStorage.getItem("kgPersonActions.v1")
    )[id],director
  );

  expect(directorMetadata.name)
    .toBe(`Hall Person ${director}`);

  expect(directorMetadata.role).toBe("Режиссёр");
  expect(directorMetadata.profilePath)
    .toBe("/hall-person.jpg");

  pass("Director favorite saves exact metadata and synchronizes profile controls");

  await closePerson(directorName);
  await exactHallFavorite(director,true);

  pass("Closing director profile synchronizes favorite state in Hall catalogue");

  await tab("actors").click();

  await exactCards(range(1,16).map(actorId));
  await exactHallFavorite(actor,false);

  await hallFavorite(actor).click();
  await exactHallFavorite(actor,true);

  await exactState("two-favorites",[
    [director,true,false],
    [actor,true,false]
  ]);

  await openPerson(actorName,actor,5);

  await exactFavorite(true);
  await exactFollow(false);

  await closePerson(actorName);

  pass("Actor favorite added in catalogue is reflected in the real person profile");

  await tab("directors").click();

  await openPerson(directorName,director,6);

  await exactFavorite(true);
  await exactFollow(false);

  await follow.click();

  await exactFavorite(true);
  await exactFollow(true);

  await expect(profile.locator(
    "[data-kg-person-status]"
  )).toHaveText(
    "Отслеживание сохранено на устройстве."
  );

  await exactState("director-favorite-follow",[
    [director,true,true],
    [actor,true,false]
  ]);

  await closePerson(directorName);

  pass("Director following is saved independently from favorites");

  await hallFavorite(director).click();

  await exactHallFavorite(director,false);

  await exactState("director-follow-only",[
    [director,false,true],
    [actor,true,false]
  ]);

  await openPerson(directorName,director,6);

  await exactFavorite(false);
  await exactFollow(true);

  pass("Removing director favorite from Hall preserves following and actor favorite");

  await headerFavorite.click();

  await exactFavorite(true);
  await exactFollow(true);

  await exactState("header-favorite-restored",[
    [director,true,true],
    [actor,true,false]
  ]);

  await bodyFavorite.click();

  await exactFavorite(false);
  await exactFollow(true);

  await exactState("body-favorite-removed",[
    [director,false,true],
    [actor,true,false]
  ]);

  await closePerson(directorName);
  await exactHallFavorite(director,false);

  expect(requests.length).toBe(2);
  expect(creditsRequests.length).toBe(20);

  pass("Header and body favorite controls remain synchronized without changing follow state");

  await hall.locator("[data-hof-back]").click();
  await expect(hall).toBeHidden();

  await page.reload({waitUntil:"domcontentloaded"});

  await expect(page.locator("#kg-launch-splash"))
    .toHaveCount(0,{timeout:30000});

  await openButton.click();

  await expect(hall).toBeVisible();

  await exactCards(range(1,16).map(directorId));
  await expect.poll(()=>creditsRequests.length).toBe(40);

  await exactState("first-reload",[
    [director,false,true],
    [actor,true,false]
  ]);

  await exactHallFavorite(director,false);

  await openPerson(directorName,director,6);

  await exactFavorite(false);
  await exactFollow(true);

  pass("Reload preserves following-only director and independent actor favorite");

  await follow.click();

  await exactFollow(false);
  await exactFavorite(false);

  await exactState("director-unfollowed",[
    [actor,true,false]
  ]);

  await closePerson(directorName);
  await exactHallFavorite(director,false);

  pass("Disabling last director action removes only the director storage record");

  await tab("actors").click();

  await exactCards(range(1,16).map(actorId));
  await exactHallFavorite(actor,true);

  await openPerson(actorName,actor,5);

  await exactFavorite(true);
  await exactFollow(false);

  await headerFavorite.click();

  await exactFavorite(false);
  await exactFollow(false);

  await exactState("actor-removed",[]);

  await closePerson(actorName);
  await exactHallFavorite(actor,false);

  pass("Removing actor favorite through profile updates catalogue and clears final record");

  await hall.locator("[data-hof-back]").click();
  await expect(hall).toBeHidden();

  await page.reload({waitUntil:"domcontentloaded"});

  await expect(page.locator("#kg-launch-splash"))
    .toHaveCount(0,{timeout:30000});

  await openButton.click();

  await exactCards(range(1,16).map(directorId));

  await expect.poll(()=>creditsRequests.length).toBe(60);

  await exactHallFavorite(director,false);

  await tab("actors").click();

  await exactCards(range(1,16).map(actorId));
  await exactHallFavorite(actor,false);

  await exactState("final-reload",[]);

  pass("Removed favorites and following remain absent after a second reload");

  expect(await unrelatedStorage()).toEqual(initialStorage);

  expect(requests.map(row=>
    `${row.kind}:${row.page}`
  ).sort()).toEqual([
    "movie:1","movie:1","movie:1",
    "tv:1","tv:1","tv:1"
  ]);

  expect(creditsRequests.length).toBe(60);

  await hall.locator("[data-hof-back]").click();

  await expect(hall).toBeHidden();
  await expect(profile).toHaveCount(0);
  await expect(openButton).toBeVisible();

  expect(errors).toEqual([]);

  pass("People actions preserve unrelated user storage and discovery contract without JavaScript errors");

  expect(checks).toBe(17);

  console.log("HALL_PEOPLE_LIFECYCLE:",JSON.stringify(
    evidence
  ));

  console.log("HALL_PEOPLE_FINAL:",JSON.stringify(
    await storedState()
  ));

  console.log("HALL_DISCOVERY_COUNT:",requests.length);
  console.log("HALL_CREDITS_COUNT:",creditsRequests.length);
  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("HALL_PEOPLE_ACTIONS: PASS");
});
