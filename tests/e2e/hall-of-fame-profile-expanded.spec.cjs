"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");


test("FT-04.10 Hall expanded person profile",async({page,context,baseURL})=>{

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
  const expandedPhotoRequests=[];

  const longBiography=Array.from(
    {length:12},
    (_,i)=>`Биография. Этап ${i+1}. Контрольный текст о творческой деятельности режиссёра.`
  ).join(" ");

  const expandedCrew=[
    ...range(31,43).map(n=>({
      ...work("movie",n),
      release_date:`${2000+n-30}-01-01`,
      job:"Director",
      department:"Directing"
    })),
    ...range(31,42).map(n=>({
      ...work("tv",n),
      first_air_date:`${1988+n-30}-01-01`,
      job:"Series Director",
      department:"Directing"
    })),
    {
      ...work("movie",90),
      release_date:"2020-01-01",
      job:"Producer",
      department:"Production"
    }
  ];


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
    /^https:\/\/image\.tmdb\.org\/t\/p\/[^/]+\/hall-(?:person|poster|backdrop|photo-\d+)\.jpg(?:\?.*)?$/,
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
        biography:id===7399
          ?longBiography
          :"First biography paragraph.\n\nSecond biography paragraph.",
        combined_credits:{
          crew:id===7399
            ?expandedCrew
            :isDirector?fullWorks(1,"directors"):[],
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


      expandedPhotoRequests.push(id);

      const profiles=id===7399
        ?range(1,26).map(n=>({
          file_path:`/hall-photo-${n}.jpg`,
          vote_average:1+n/3,
          vote_count:100+n,
          aspect_ratio:2/3,
          width:120,
          height:180
        }))
        :[];

      return fulfill(route,{id,profiles});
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
  const feature=hall.locator(".kg-hof-spotlight");
  const opener=feature.locator('[data-hof-person="7399"]');
  const main=hall.locator(".kg-hof-main");

  const projectRows=profile.locator(
    "[data-kg-person-film-open]"
  );

  const projectIds=()=>projectRows.evaluateAll(nodes=>
    nodes.map(n=>Number(n.dataset.kgPersonFilmOpen))
  );

  const movieIds=range(31,43)
    .reverse().map(n=>995000+n);

  const tvIds=range(31,42)
    .reverse().map(n=>BASE+995000+n);

  const allIds=[995090,...movieIds,...tvIds];

  const biography=profile.locator(".kgpi-person-bio");
  const preview=profile.locator("[data-kg-person-bio-preview]");
  const full=profile.locator("[data-kg-person-bio-full]");
  const details=profile.locator("[data-kg-person-bio-details]");
  const summary=details.locator("summary");
  const profileMore=profile.locator("[data-kg-person-more]");

  const roleFilter=value=>profile.locator(
    `[data-kg-person-role-filter="${value}"]`
  );

  const mediaFilter=value=>profile.locator(
    `[data-kg-person-media-filter="${value}"]`
  );

  const expandedEvidence={};

  async function exactRows(wanted,total){

    await expect(projectRows).toHaveCount(wanted.length);
    await expect.poll(projectIds).toEqual(wanted);

    await expect(profile.locator(
      "[data-kg-person-credit-total]"
    )).toHaveText(`(${total})`);
  }

  const history=()=>page.evaluate(()=>
    Object.fromEntries(
      Object.keys(localStorage)
        .filter(key=>/seen|watched/i.test(key))
        .sort()
        .map(key=>[key,localStorage.getItem(key)])
    )
  );

  const beforeHistory=await history();

  await opener.scrollIntoViewIfNeeded();

  const hallScroll=await main.evaluate(
    node=>node.scrollTop
  );

  await opener.click();

  await expect(profile).toBeVisible();

  await expect(profile).toHaveAttribute(
    "data-person-id","7399"
  );

  await expect(profile.locator(
    "[data-kg-person-title]"
  )).toHaveText("Featured 7399");

  await expect(profile.locator(
    "[data-kg-person-count]"
  )).toHaveText("26");

  await expect(roleFilter("director"))
    .toHaveText("Режиссёр (25)");

  await expect(roleFilter("producer"))
    .toHaveText("Продюсер (1)");

  await exactRows(allIds.slice(0,12),26);

  await expect(profileMore)
    .toHaveText("Показать ещё (14)");

  expandedEvidence.initial=await projectIds();

  pass("Expanded profile displays exact total and first twelve projects");

  const expectedPreview=longBiography
    .slice(0,320)
    .replace(/\s+\S*$/,"")+"…";

  await expect(biography).toBeVisible();

  await expect(preview).toHaveText(expectedPreview);

  await expect(details).toBeVisible();
  await expect(full).toBeHidden();

  await expect(details).not.toHaveAttribute("open","");

  pass("Long biography is correctly abbreviated before expansion");

  await summary.click();

  await expect(details).toHaveAttribute("open","");
  await expect(full).toBeVisible();
  await expect(full).toHaveText(longBiography);

  pass("Biography expansion displays the complete original text");

  await summary.click();

  await expect(details).not.toHaveAttribute("open","");
  await expect(full).toBeHidden();
  await expect(preview).toHaveText(expectedPreview);

  pass("Collapsing biography restores abbreviated presentation");

  await profileMore.click();

  await exactRows(allIds.slice(0,24),26);

  await expect(profileMore)
    .toHaveText("Показать ещё (2)");

  expandedEvidence.second=await projectIds();

  pass("Filmography pagination expands from twelve to twenty-four exact projects");

  await profileMore.click();

  await exactRows(allIds,26);

  await expect(profileMore).toBeHidden();

  expandedEvidence.complete=await projectIds();

  pass("Final pagination displays all twenty-six unique projects");

  await mediaFilter("tv").click();

  await exactRows(tvIds,12);

  await expect(profileMore).toBeHidden();

  expandedEvidence.tv=await projectIds();

  pass("TV filter preserves exact twelve normalized series identities");

  await roleFilter("director").click();
  await mediaFilter("movie").click();

  await exactRows(movieIds.slice(0,12),13);

  await expect(profileMore)
    .toHaveText("Показать ещё (1)");

  await expect(roleFilter("director"))
    .toHaveAttribute("aria-pressed","true");

  await expect(mediaFilter("movie"))
    .toHaveAttribute("aria-pressed","true");

  pass("Combined profession and movie filters reset pagination to twelve projects");

  await profileMore.click();

  await exactRows(movieIds,13);

  await expect(profileMore).toBeHidden();

  expandedEvidence.directorMovies=await projectIds();

  pass("Filtered pagination loads the exact remaining director movie");

  const gallery=profile.locator("[data-kg-person-photos]");
  const photos=gallery.locator("[data-kg-person-photo]");

  await expect(gallery).toBeVisible();

  await expect(gallery.locator(
    "[data-kg-person-photo-total]"
  )).toHaveText("24");

  await expect(photos).toHaveCount(24);

  const expectedPhotos=range(3,26).reverse()
    .map(n=>`/t/p/w185/hall-photo-${n}.jpg`);

  const actualPhotos=()=>photos.evaluateAll(nodes=>
    nodes.map(button=>
      new URL(button.querySelector("img").src).pathname
    )
  );

  await expect.poll(actualPhotos).toEqual(expectedPhotos);

  const firstPhoto=photos.first().locator("img");

  await firstPhoto.scrollIntoViewIfNeeded();

  await expect.poll(()=>firstPhoto.evaluate(img=>
    img.complete&&img.naturalWidth>0
  )).toBe(true);

  expandedEvidence.photos=await actualPhotos();

  pass("Photo gallery limits and ranks twenty-four images with successful decoding");

  await profile.locator("[data-kg-person-close]").click();

  await expect(profile).toHaveCount(0);

  await expect(hall).toBeVisible();

  await expect(opener).toBeFocused();

  await expect.poll(async()=>
    Math.abs(
      await main.evaluate(node=>node.scrollTop)-hallScroll
    )
  ).toBeLessThanOrEqual(2);

  await opener.click();

  await expect(profile).toHaveAttribute(
    "data-person-id","7399"
  );

  await exactRows(allIds.slice(0,12),26);

  await expect(roleFilter("all"))
    .toHaveAttribute("aria-pressed","true");

  await expect(mediaFilter("all"))
    .toHaveAttribute("aria-pressed","true");

  await expect(details).not.toHaveAttribute("open","");

  await expect(photos).toHaveCount(24);

  await expect.poll(actualPhotos).toEqual(expectedPhotos);

  const detailCount=profileNetwork.filter(
    row=>row.id===7399&&row.combined
  ).length;

  const photoCount=expandedPhotoRequests.filter(
    id=>id===7399
  ).length;

  expect(detailCount).toBe(2);
  expect(photoCount).toBe(1);

  expandedEvidence.reopen=await projectIds();
  expandedEvidence.detailRequests=detailCount;
  expandedEvidence.photoRequests=photoCount;

  pass("Reopened profile resets controls and reuses cached details and photos");

  await profile.locator("[data-kg-person-close]").click();

  await expect(profile).toHaveCount(0);
  await expect(hall).toBeVisible();

  await exactCards(range(1,20).map(directorId));

  expect(requests.length).toBe(2);
  expect(creditsRequests.length).toBe(20);

  expect(await history()).toEqual(beforeHistory);

  await hall.locator("[data-hof-back]").click();

  await expect(hall).toBeHidden();
  await expect(openButton).toBeVisible();

  expect(errors).toEqual([]);

  expandedEvidence.discoveryRequests=requests.length;
  expandedEvidence.creditsRequests=creditsRequests.length;

  pass("Expanded profile preserves Hall catalogue and viewing history without JavaScript errors");

  expect(checks).toBe(17);

  console.log("HALL_EXPANDED_EVIDENCE:",JSON.stringify(
    expandedEvidence
  ));

  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("HALL_EXPANDED: PASS");
});
