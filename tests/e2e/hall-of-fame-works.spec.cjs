"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");


test("FT-04.10 Hall movie and TV detail navigation",async({page,context,baseURL})=>{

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
          crew:isDirector?[
            ...fullWorks(1,"directors"),
            ...(id===directorId(1)?[
              {
                ...work("movie",83),
                release_date:"2029-01-15",
                job:"Director"
              },
              {
                ...work("movie",81),
                release_date:"2026-12-15",
                job:"Director"
              },
              {
                ...work("movie",82),
                release_date:"2027-01-15",
                job:"Director"
              }
            ]:[])
          ]:[],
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


  const detailRequests=[];

  await context.route(
    /\/3\/(?:movie|tv)\/995\d{3}(?:\?|$)/,
    async route=>{

      const url=new URL(route.request().url());

      const [,kind,raw]=url.pathname.match(
        /\/3\/(movie|tv)\/(\d+)$/
      );

      const id=Number(raw);
      const n=id-995000;

      detailRequests.push({
        kind,id,
        language:url.searchParams.get("language")
      });

      const fixture=work(kind,n);

      return fulfill(route,{
        ...fixture,
        ...(kind==="movie"&&n===81
          ?{release_date:"2026-12-15"}
          :{}),
        overview:`Hall navigation detail ${kind} ${n}`,
        runtime:110,
        episode_run_time:[45],
        status:kind==="tv"?"Ended":"Released",
        genres:[{id:18,name:"Драма"}],
        production_countries:[
          {iso_3166_1:"US",name:"United States"}
        ],
        production_companies:[],
        spoken_languages:[
          {iso_639_1:"en",name:"English"}
        ],
        networks:[],
        created_by:[],
        number_of_seasons:1,
        number_of_episodes:2,
        seasons:[{
          id:995900+n,
          season_number:1,
          episode_count:2,
          name:"Season 1",
          air_date:"2020-01-01"
        }],
        credits:{cast:[],crew:[]},
        aggregate_credits:{cast:[],crew:[]},
        videos:{results:[]},
        images:{posters:[],backdrops:[]},
        release_dates:{results:[]},
        content_ratings:{results:[]},
        translations:{translations:[]},
        external_ids:{},
        recommendations:{results:[],total_pages:1},
        similar:{results:[],total_pages:1},
        "watch/providers":{results:{}}
      });
    }
  );

  await context.route(
    /\/3\/tv\/995\d{3}\/season\/1(?:\?|$)/,
    async route=>{

      const id=Number(
        new URL(route.request().url()).pathname.split("/")[3]
      );

      return fulfill(route,{
        id:id+100,
        season_number:1,
        episodes:[1,2].map(n=>({
          id:id*100+n,
          name:`Hall episode ${n}`,
          episode_number:n,
          season_number:1,
          air_date:"2020-01-01",
          runtime:45,
          overview:"Controlled episode fixture",
          still_path:null,
          vote_average:8,
          vote_count:100
        }))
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

  const director=directorId(1);
  const actor=actorId(1);

  const favorites=page.locator("#kg-favorites");
  const people=favorites.locator("[data-favorites-people]");
  const profile=page.locator("#kg-person-modal");

  const evidence=[];

  const favoriteTab=favorites.locator(
    '[data-favorites-filter="people"]'
  );

  const personFilter=key=>people.locator(
    `[data-fv-people-filter="${key}"]`
  );

  const favoritePerson=id=>people.locator(
    `[data-fv-person="${id}"]`
  );

  const personCard=id=>people.locator(".kg-fv-person")
    .filter({has:page.locator(`[data-fv-person="${id}"]`)});

  const followButton=id=>people.locator(
    `[data-fv-person-follow="${id}"]`
  );

  const removeFavorite=id=>people.locator(
    `[data-fv-person-favorite="${id}"]`
  );

  const hallFavorite=id=>hall.locator(
    `[data-hof-favorite="${id}"]`
  );

  const upcoming=personCard(director).locator(
    "[data-fv-work]"
  );

  const upcomingIds=()=>upcoming.evaluateAll(nodes=>
    nodes.map(n=>Number(n.dataset.fvWork))
  );

  const storedState=()=>page.evaluate(()=>{
    const records=JSON.parse(
      localStorage.getItem("kgPersonActions.v1")||"{}"
    );

    return Object.entries(records).map(([id,row])=>[
      Number(id),Boolean(row.favorite),Boolean(row.follow)
    ]).sort((a,b)=>a[0]-b[0]);
  });

  async function exactState(label,wanted){

    await expect.poll(storedState).toEqual(wanted);

    await expect.poll(()=>page.evaluate(()=>
      window.KGFavoritePersonIds().sort((a,b)=>a-b)
    )).toEqual(
      wanted.filter(row=>row[1]).map(row=>row[0])
    );

    evidence.push({
      label,
      records:await storedState()
    });
  }

  async function exactPeople(wanted,total){

    const buttons=people.locator("[data-fv-person]");

    await expect(buttons).toHaveCount(wanted.length);

    await expect.poll(()=>buttons.evaluateAll(nodes=>
      nodes.map(n=>Number(n.dataset.fvPerson))
        .sort((a,b)=>a-b)
    )).toEqual([...wanted].sort((a,b)=>a-b));

    await expect(favoriteTab.locator("small"))
      .toHaveText(String(total));
  }

  async function selectPeopleFilter(key){

    await personFilter(key).click();

    await expect(personFilter(key))
      .toHaveAttribute("aria-pressed","true");

    await expect(personFilter(key)).toBeFocused();
  }

  async function openFavorites(){

    // Use the actual public application entry point.
    // The profile-menu navigation itself is outside
    // this particular integration test.
    await page.evaluate(()=>window.KGFavorites.open());

    await expect(favorites).toBeVisible();

    await expect(favorites.locator("#kg-favorites-title"))
      .toHaveText("Любимые");

    await favoriteTab.click();

    await expect(people).toBeVisible();

    await expect(favoriteTab)
      .toHaveAttribute("aria-pressed","true");

    await expect(personFilter("all"))
      .toHaveAttribute("aria-pressed","true");
  }

  async function closeFavorites(){

    await favorites.locator("[data-favorites-back]").click();

    await expect(favorites).toBeHidden();
  }

  async function exactHallState(id,enabled){

    await expect(hallFavorite(id))
      .toHaveAttribute("aria-pressed",String(enabled));

    await expect(hallFavorite(id)).toHaveText(
      enabled?"В любимых":"В любимые"
    );
  }

  const otherStorage=()=>page.evaluate(()=>
    Object.fromEntries(
      Object.keys(localStorage)
        .filter(key=>/seen|watched|bookmark|favorite/i.test(key))
        .sort()
        .map(key=>[key,localStorage.getItem(key)])
    )
  );

  const initialStorage=await otherStorage();

  await exactHallState(director,false);

  await hallFavorite(director).click();

  await exactHallState(director,true);

  await tab("actors").click();

  await exactCards(range(1,16).map(actorId));

  await hallFavorite(actor).click();

  await exactHallState(actor,true);

  await exactState("hall-added",[
    [director,true,false],
    [actor,true,false]
  ]);

  pass("Hall saves exact independent director and actor favorites");

  await hall.locator("[data-hof-back]").click();

  await expect(hall).toBeHidden();

  await openFavorites();

  await exactPeople([director,actor],2);

  for(const [id,role] of [
    [director,"Режиссёр"],
    [actor,"Актёр"]
  ]){

    await expect(favoritePerson(id).locator("strong"))
      .toHaveText(`Hall Person ${id}`);

    await expect(favoritePerson(id).locator("small"))
      .toHaveText(role);

    await expect(removeFavorite(id)).toBeVisible();

    await expect(followButton(id))
      .toHaveAttribute("aria-pressed","false");
  }

  await expect(favorites.locator("[data-favorites-movies]"))
    .toHaveText("0");

  await expect(favorites.locator("[data-favorites-series]"))
    .toHaveText("0");

  await expect(favorites.locator("[data-favorites-random]"))
    .toBeHidden();

  await expect(favorites.locator("[data-favorites-genres]"))
    .toBeHidden();

  pass("Favorites people section displays exact identities without affecting movie and TV counters");

  await selectPeopleFilter("follow");

  await exactPeople([],2);

  await expect(people.locator(".kg-favorites-empty h2"))
    .toHaveText("В этом разделе пока пусто");

  await selectPeopleFilter("all");

  await exactPeople([director,actor],2);

  pass("Following filter correctly handles an empty subset");

  await followButton(director).click();

  await expect(followButton(director))
    .toHaveAttribute("aria-pressed","true");

  await expect(followButton(actor))
    .toHaveAttribute("aria-pressed","false");

  await exactState("director-followed",[
    [director,true,true],
    [actor,true,false]
  ]);

  pass("Following from favorites preserves both favorite records");

  const expectedUpcoming=[995081,995082,995003];

  await expect(personCard(director).locator(
    ".kg-fv-upcoming h3"
  )).toHaveText("Ближайшие работы");

  await expect(upcoming).toHaveCount(3);

  await expect.poll(upcomingIds).toEqual(expectedUpcoming);

  await expect(upcoming.locator("strong")).toHaveText([
    "Hall Movie 81","Hall Movie 82","Hall Movie 3"
  ]);

  const dates=await page.evaluate(()=>
    ["2026-12-15","2027-01-15","2028-01-01"].map(day=>
      new Intl.DateTimeFormat("ru",{
        day:"numeric",month:"short",year:"numeric"
      }).format(new Date(day+"T12:00:00"))
    )
  );

  await expect(upcoming.locator("small")).toHaveText(dates);

  await expect(personCard(actor).locator(".kg-fv-upcoming"))
    .toHaveCount(0);

  const upcomingEvidence=await upcomingIds();

  pass("Upcoming projects include today and exact next releases capped at three");

  const transitions=[];

  const movieDialog=page.getByRole("dialog",{
    name:"Фильм",exact:true
  });

  const tvDialog=page.getByRole("dialog",{
    name:"Сериал",exact:true
  });

  const feature=hall.locator(".kg-hof-spotlight");

  const history=()=>page.evaluate(()=>
    Object.fromEntries(
      Object.keys(localStorage)
        .filter(key=>
          /seen|watched|bookmark|favorite|kgPersonActions/i.test(key)
        )
        .sort()
        .map(key=>[key,localStorage.getItem(key)])
    )
  );

  const beforeNavigation=await history();

  async function visitWork(
    origin,opener,kind,rawId,title,parent
  ){

    const normalized=kind==="tv"
      ?BASE+rawId:rawId;

    await expect(opener).toHaveCount(1);

    await opener.scrollIntoViewIfNeeded();
    await expect(opener).toBeVisible();

    await opener.click();

    const selected=kind==="tv"?tvDialog:movieDialog;
    const other=kind==="tv"?movieDialog:tvDialog;

    await expect(selected).toBeVisible();
    await expect(other).toBeHidden();

    if(kind==="movie"){

      await expect(selected.locator(
        ".kg-film-detail"
      )).toHaveAttribute(
        "data-selected-film",String(normalized)
      );

      await expect(selected.locator(
        "[data-kg-film-title]"
      )).toHaveText(title);

    }else{

      await expect(selected.getByRole("heading",{
        name:title,exact:true,level:1
      })).toBeVisible();
    }

    await expect(selected.locator(
      `[data-kg-favorite="${normalized}"]`
    )).toHaveCount(1);

    await expect.poll(()=>detailRequests.some(row=>
      row.kind===kind&&row.id===rawId
    )).toBe(true);

    await selected.getByRole("button",{
      name:"Назад",exact:true
    }).click();

    await expect(selected).toBeHidden();

    await expect(parent).toBeVisible();
    await expect(opener).toBeFocused();
    await expect(opener).toBeInViewport();

    expect(await history()).toEqual(beforeNavigation);

    transitions.push({
      origin,kind,id:normalized,title,returned:true
    });
  }

  await selectPeopleFilter("follow");

  await exactPeople([director],2);

  const premiere=people.locator(
    `[data-fv-work="995081"][data-fv-work-owner="${director}"]`
  );

  await visitWork(
    "favorites-upcoming",
    premiere,"movie",995081,"Hall Movie 81",favorites
  );

  await exactPeople([director],2);

  await expect(personFilter("follow"))
    .toHaveAttribute("aria-pressed","true");

  await expect.poll(upcomingIds).toEqual(expectedUpcoming);

  pass("Upcoming premiere opens exact movie and restores following filter");

  const savedPerson=favoritePerson(director);

  await savedPerson.click();

  await expect(profile).toHaveAttribute(
    "data-person-id",String(director)
  );

  await expect(profile.locator(
    "[data-kg-person-count]"
  )).toHaveText("9");

  const roleFilter=key=>profile.locator(
    `[data-kg-person-role-filter="${key}"]`
  );

  const mediaFilter=key=>profile.locator(
    `[data-kg-person-media-filter="${key}"]`
  );

  const profileWork=id=>profile.locator(
    `[data-kg-person-film-open="${id}"]`
  );

  await roleFilter("director").click();
  await mediaFilter("movie").click();

  const filmographyMovieIds=()=>profile.locator(
    "[data-kg-person-film-open]"
  ).evaluateAll(nodes=>nodes.map(
    n=>Number(n.dataset.kgPersonFilmOpen)
  ));

  const moviesBefore=await filmographyMovieIds();

  await visitWork(
    "profile-movie",profileWork(995001),
    "movie",995001,"Hall Movie 1",profile
  );

  await expect(roleFilter("director"))
    .toHaveAttribute("aria-pressed","true");

  await expect(mediaFilter("movie"))
    .toHaveAttribute("aria-pressed","true");

  expect(await filmographyMovieIds())
    .toEqual(moviesBefore);

  pass("Profile movie opens exact film and restores combined filmography filters");

  await mediaFilter("tv").click();

  await expect(profile.locator(
    "[data-kg-person-film-open]"
  )).toHaveCount(1);

  await visitWork(
    "profile-tv",profileWork(BASE+995001),
    "tv",995001,"Hall TV 1",profile
  );

  await expect(roleFilter("director"))
    .toHaveAttribute("aria-pressed","true");

  await expect(mediaFilter("tv"))
    .toHaveAttribute("aria-pressed","true");

  expect(await filmographyMovieIds()).toEqual([
    BASE+995001
  ]);

  pass("Profile TV opens distinct normalized series with identical raw TMDB ID");

  await profile.locator("[data-kg-person-close]").click();

  await expect(profile).toHaveCount(0);

  await expect(favorites).toBeVisible();
  await expect(savedPerson).toBeFocused();

  await exactPeople([director],2);
  await expect.poll(upcomingIds).toEqual(expectedUpcoming);

  pass("Nested filmography navigation returns through profile to saved person");

  await closeFavorites();

  await openButton.click();

  await expect(hall).toBeVisible();

  await tab("directors").click();

  await exactCards(range(1,20).map(directorId));

  await expect(feature.locator(
    '[data-hof-person="7399"]'
  )).toBeVisible();

  const hallWork=(root,id)=>root.locator(
    `[data-hof-work="${id}"]`
  );

  await visitWork(
    "monthly-movie",hallWork(feature,995001),
    "movie",995001,"Hall Movie 1",hall
  );

  await expect(tab("directors"))
    .toHaveAttribute("aria-pressed","true");

  await exactCards(range(1,20).map(directorId));

  pass("Monthly director work opens exact movie and preserves expanded catalogue");

  await visitWork(
    "monthly-tv",hallWork(feature,BASE+995001),
    "tv",995001,"Hall TV 1",hall
  );

  await exactCards(range(1,20).map(directorId));

  pass("Monthly director work opens exact TV series and restores Hall");

  const directorCard=hall.locator(
    `[data-hof-card="${director}"]`
  );

  await directorCard.scrollIntoViewIfNeeded();

  await expect(directorCard.locator(
    "[data-hof-card-meta]"
  )).toContainText("Работ в фильмографии: 8");

  const main=hall.locator(".kg-hof-main");

  await hallWork(directorCard,995001)
    .scrollIntoViewIfNeeded();

  const movieScroll=await main.evaluate(
    node=>node.scrollTop
  );

  await visitWork(
    "catalogue-movie",hallWork(directorCard,995001),
    "movie",995001,"Hall Movie 1",hall
  );

  await expect.poll(async()=>Math.abs(
    await main.evaluate(node=>node.scrollTop)-movieScroll
  )).toBeLessThanOrEqual(2);

  pass("Catalogue movie restores exact originating work and scroll position");

  await hallWork(directorCard,BASE+995001)
    .scrollIntoViewIfNeeded();

  const tvScroll=await main.evaluate(
    node=>node.scrollTop
  );

  await visitWork(
    "catalogue-tv",hallWork(directorCard,BASE+995001),
    "tv",995001,"Hall TV 1",hall
  );

  await expect.poll(async()=>Math.abs(
    await main.evaluate(node=>node.scrollTop)-tvScroll
  )).toBeLessThanOrEqual(2);

  pass("Catalogue TV restores exact originating work and scroll position");

  await exactCards(range(1,20).map(directorId));

  await expect(hallFavorite(director))
    .toHaveAttribute("aria-pressed","true");

  expect(requests.length).toBe(2);
  expect(creditsRequests.length).toBe(20);

  expect(await storedState()).toEqual([
    [director,true,true],
    [actor,true,false]
  ]);

  expect(await history()).toEqual(beforeNavigation);

  await hall.locator("[data-hof-back]").click();

  await expect(hall).toBeHidden();
  await expect(favorites).toBeHidden();
  await expect(profile).toHaveCount(0);
  await expect(movieDialog).toBeHidden();
  await expect(tvDialog).toBeHidden();

  await expect(openButton).toBeVisible();

  expect(errors).toEqual([]);

  pass("Seven work transitions preserve saved state and catalogue cache without JavaScript errors");

  expect(transitions).toHaveLength(7);
  expect(checks).toBe(19);

  console.log("HALL_WORK_TRANSITIONS:",JSON.stringify(
    transitions
  ));

  console.log("HALL_WORK_DETAIL_REQUESTS:",JSON.stringify(
    detailRequests
  ));

  console.log("HALL_WORK_SAVED_STATE:",JSON.stringify(
    await storedState()
  ));

  console.log("HALL_DISCOVERY_COUNT:",requests.length);
  console.log("HALL_CREDITS_COUNT:",creditsRequests.length);
  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("HALL_WORKS: PASS");
});
