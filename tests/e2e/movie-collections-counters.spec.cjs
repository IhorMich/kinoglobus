{
"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.01 Movie collection watched counters",async({
  page,context
})=>{
  test.setTimeout(180000);

  const errors=[];
  const requests=[];
  const checks=new Set();

  function pass(label){
    expect(checks.has(label)).toBe(false);
    checks.add(label);
    console.log("PASS:",label);
  }

  page.on("pageerror",error=>{
    errors.push(error.message);
  });

  const films=Array.from({length:13},(_,i)=>({
    id:984001+i,
    title:`Italian comedy ${i+1}`,
    original_title:`Italian comedy ${i+1}`,
    overview:"Controlled Movie collection fixture",
    release_date:`${2000+(i*5)%13}-05-01`,
    original_language:"it",
    origin_country:["IT"],
    production_countries:[
      {iso_3166_1:"IT",name:"Italy"}
    ],
    genre_ids:[35],
    adult:false,
    vote_average:7+i/10,
    vote_count:2000,
    popularity:100-i,
    poster_path:null,
    backdrop_path:null
  }));

  const original=createCatalogHttpMock();

  const mock={
    async dispatch(input){
      const url=new URL(input.url);
      const p=url.searchParams;

      if(
        url.pathname==="/3/discover/movie" &&
        p.get("with_origin_country")==="IT" &&
        p.get("with_genres")==="35"
      ){
        const number=Number(p.get("page")||1);

        requests.push({
          page:number,
          country:p.get("with_origin_country"),
          genre:p.get("with_genres"),
          votes:p.get("vote_count.gte"),
          rating:p.get("vote_average.gte"),
          sort:p.get("sort_by")
        });

        const results=number===1
          ?films.slice(0,8)
          :number===2
            ?[films[0],...films.slice(8)]
            :[];

        return {
          status:200,
          headers:{
            "content-type":"application/json",
            "cache-control":"no-store"
          },
          body:JSON.stringify({
            page:number,
            total_pages:2,
            total_results:13,
            results
          })
        };
      }

      return original.dispatch(input);
    }
  };

  await installHttpMock(context,{mock});

  await context.addInitScript(key=>{
    if(location.origin==="http://127.0.0.1:4173"){
      localStorage.setItem(
        "tmdbKey",JSON.stringify(key)
      );
      localStorage.setItem("watched","[]");
      localStorage.setItem(
        "kgHideWatchedCollections","false"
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

  await page.locator(
    '[data-view="collections"]:visible'
  ).first().click();

  const catalog=page.locator("#view-collections");
  const detail=page.locator("#view-collection");

  await expect(catalog).toBeVisible();

  await catalog.locator("#cat-search")
    .fill("Итальянские комедии");

  await catalog.locator(
    '[data-t="itcom"].collection-card .kg-catalog-title button'
  ).click();

  await expect(detail).toBeVisible();

  await expect(detail.locator("h2").first())
    .toHaveText("Итальянские комедии");

  pass("Correct Italian comedy collection opened");

  const cards=detail.locator(
    '#cl-films [data-act="open"][data-id]'
  );

  const ids=()=>cards.evaluateAll(
    nodes=>nodes.map(node=>Number(node.dataset.id))
  );

  const more=detail.locator(
    '#cl-films [data-act="more"]'
  );

  const pearl=984013;

  const ratingOrder=[
    pearl,
    ...films.slice(0,-1).reverse().map(f=>f.id)
  ];

  await expect.poll(ids).toEqual(
    ratingOrder.slice(0,6)
  );

  pass("Initial list contains pearl and five films");

  expect(requests.some(r=>r.page===1)).toBe(true);
  expect(requests.some(r=>r.page===2)).toBe(true);

  pass("Both discovery pages requested");

  expect(requests.every(r=>
    r.country==="IT" &&
    r.genre==="35" &&
    Number(r.rating)===6.5 &&
    [60,300].includes(Number(r.votes)) &&
    r.sort==="vote_average.desc"
  )).toBe(true);

  pass("Country genre rating and vote filters transmitted");

  expect((await ids())[0]).toBe(pearl);

  pass("Correct collection pearl selected");

  await expect(more).toBeVisible();

  await more.click();

  await expect.poll(ids).toEqual(
    ratingOrder.slice(0,11)
  );

  pass("First expansion adds five films");

  await more.click();

  await expect.poll(ids).toEqual(ratingOrder);

  pass("Second expansion reveals all thirteen films");

  expect(new Set(await ids()).size).toBe(13);

  pass("Cross-page duplicate eliminated");

  await expect(more).toHaveCount(0);

  pass("More button removed at exhaustion");

  expect(requests.every(r=>
    r.page===1||r.page===2
  )).toBe(true);

  pass("No unnecessary third discovery page");

  const sort=mode=>detail.locator(
    `[data-kg-film-sort="${mode}"]`
  );

  const popularityOrder=[
    pearl,
    ...films.slice(0,-1).map(f=>f.id)
  ];

  await sort("pop").click();

  await expect(sort("pop"))
    .toHaveAttribute("aria-pressed","true");

  await expect.poll(ids).toEqual(popularityOrder);

  pass("Exact popularity order verified");

  const dateOrder=[
    pearl,
    ...films.slice(0,-1).sort(
      (a,b)=>b.release_date.localeCompare(a.release_date)
    ).map(f=>f.id)
  ];

  await sort("new").click();

  await expect(sort("new"))
    .toHaveAttribute("aria-pressed","true");

  await expect.poll(ids).toEqual(dateOrder);

  pass("Exact release date order verified");

  await sort("rating").click();

  await expect(sort("rating"))
    .toHaveAttribute("aria-pressed","true");

  await expect.poll(ids).toEqual(ratingOrder);

  pass("Exact rating order restored");

  const layout=mode=>detail.locator(
    `[data-kg-layout="collection"][data-mode="${mode}"]`
  );

  await layout("grid").click();

  await expect(layout("grid"))
    .toHaveAttribute("aria-pressed","true");

  await expect(detail.locator(
    "[data-collection-grid-row]"
  )).toHaveCount(4);

  await expect.poll(ids).toEqual(ratingOrder);

  pass("Grid preserves all film identities and order");

  await layout("list").click();

  await expect(layout("list"))
    .toHaveAttribute("aria-pressed","true");

  await expect.poll(ids).toEqual(ratingOrder);

  pass("List restoration preserves expanded collection");

  await expect(more).toHaveCount(0);

  pass("Layout switching preserves exhausted state");


  const originalIds=await ids();

  expect(originalIds).toEqual(ratingOrder);

  pass("Expanded collection baseline established");

  const watched=id=>page.evaluate(
    value=>Boolean(window.KGIsFilmWatched(value)),
    id
  );

  const setting=(scope,enabled)=>page.evaluate(
    ({scope,enabled})=>
      window.KGViewingPreferences.set(scope,enabled),
    {scope,enabled}
  );

  const mark=async id=>{
    expect(await watched(id)).toBe(false);

    await page.evaluate(film=>{
      window.__ft04016Watch={
        settled:false,value:null,error:null
      };

      Promise.resolve(
        window.KGToggleWatched(film)
      ).then(value=>{
        window.__ft04016Watch={
          settled:true,value,error:null
        };
      },error=>{
        window.__ft04016Watch={
          settled:true,value:null,error:String(error)
        };
      });
    },films.find(f=>f.id===id));

    const sheet=page.locator(
      "#kg-viewing-note[open]"
    );

    await expect(sheet).toBeVisible();

    await sheet.locator(
      '[data-date-preset="today"]'
    ).click();

    await sheet.locator(
      'button[type="submit"]'
    ).click();

    await expect(sheet).toHaveCount(0);

    await expect.poll(()=>page.evaluate(
      ()=>window.__ft04016Watch
    )).toEqual({
      settled:true,value:true,error:null
    });

    await expect.poll(()=>watched(id))
      .toBe(true);
  };


  const failed=[];

  function compare(label,actual,expected){
    console.log("COUNTER:",JSON.stringify({
      label,actual,expected
    }));

    if(JSON.stringify(actual)===JSON.stringify(expected)){
      pass(label);
    }else{
      failed.push({label,actual,expected});
      console.log("FAIL:",label);
    }
  }

  const section=detail.locator(
    "#cl-films h3"
  ).filter({
    hasText:"Отобранные шедевры"
  }).locator("..").locator("span").first();

  async function sectionCount(){
    await expect(section).toBeVisible();

    const text=await section.innerText();

    const match=text.match(
      /(\d+)\s+из\s+(\d+)/
    );

    expect(match,text).not.toBeNull();

    return [Number(match[1]),Number(match[2])];
  }

  function numeric(text){
    const match=text.match(/\d+/);
    expect(match,text).not.toBeNull();
    return Number(match[0]);
  }

  compare(
    "Collection header counts all thirteen films",
    numeric(await detail.locator("#cl-count").innerText()),
    13
  );

  compare(
    "Expanded section excludes pearl from denominator",
    await sectionCount(),
    [12,12]
  );

  await mark(pearl);

  await expect.poll(ids).toEqual(originalIds);

  compare(
    "Watched film does not change disabled-filter counter",
    await sectionCount(),
    [12,12]
  );

  await setting("collections",true);

  await expect.poll(ids)
    .toEqual(originalIds.slice(1));

  compare(
    "Filtered section counts only available non-pearl films",
    await sectionCount(),
    [11,11]
  );

  await setting("collections",false);

  await expect.poll(ids).toEqual(originalIds);

  compare(
    "Restored section counter matches restored films",
    await sectionCount(),
    [12,12]
  );

  await detail.locator(
    'button[data-act="back"]'
  ).click();


  await expect(catalog).toBeVisible();

  const progress=catalog.locator(
    '#cat-grid .collection-card[data-t="itcom"] progress'
  );

  await expect(progress).toHaveCount(1);

  await expect(progress).toHaveAttribute("max", "13");
  await expect(progress).toHaveJSProperty("value", 1);
  const actualProgress=await progress.evaluate(
    node=>({value:node.value,max:node.max})
  );

  compare(
    "Catalog watched progress includes one of thirteen films",
    actualProgress,
    {value:1,max:13}
  );

  compare("No JavaScript errors",errors,[]);

  console.log("FAILED_COUNTERS:",JSON.stringify(failed));
  console.log("TOTAL_CHECKS:",checks.size+failed.length);
  console.log("PASSED_CHECKS:",checks.size);
  console.log("FAILED_CHECKS:",failed.length);

  expect(failed).toEqual([]);
  expect(checks.size).toBe(24);

  console.log("RESULT: FT0401831_WATCHED_COUNTERS_PASS");
});

}
{
"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.01 Movie multicountry counters",
async({page,context})=>{
  test.setTimeout(120000);

  const errors=[];
  const requests=[];
  const checks=[];

  page.on("pageerror",error=>{
    errors.push(error.message);
  });

  function pass(label){
    expect(checks).not.toContain(label);
    checks.push(label);
    console.log("PASS:",label);
  }

  function film(id,countries,genres,changes={}){
    return {
      id,
      title:`Collection fixture ${id}`,
      original_title:`Collection fixture ${id}`,
      overview:"Controlled collection fixture",
      release_date:"1980-05-01",
      original_language:"sv",
      origin_country:countries,
      production_countries:countries.map(
        code=>({iso_3166_1:code,name:code})
      ),
      genre_ids:genres,
      adult:false,
      vote_average:8,
      vote_count:200,
      popularity:50,
      poster_path:null,
      backdrop_path:null,
      ...changes
    };
  }

  const swedish=film(987001,["SE"],[80],{
    vote_average:9
  });

  const danish=film(987002,["DK"],[53],{
    vote_average:8.5
  });

  const joint=film(987003,["SE","DK"],[80,53]);

  const foreign=film(987004,["US"],[80]);

  const wrongGenre=film(987005,["SE"],[35]);

  const lowVotes=film(987006,["SE"],[80],{
    vote_count:59
  });

  const soviet=film(987101,["SU"],[10752],{
    original_language:"ru",
    vote_count:60
  });

  const russian=film(987102,["RU"],[10752],{
    original_language:"ru"
  });

  const original=createCatalogHttpMock();

  const json=data=>({
    status:200,
    headers:{
      "content-type":"application/json",
      "cache-control":"no-store"
    },
    body:JSON.stringify(data)
  });

  const nordicCountries=["SE","DK","NO","FI","IS"];

  const mock={
    async dispatch(input){
      const url=new URL(input.url);
      const p=url.searchParams;

      const cc=p.get("with_origin_country");
      const genre=p.get("with_genres");

      const nordic=
        nordicCountries.includes(cc)&&
        genre==="80|53";

      const historical=
        cc==="SU"&&genre==="10752";

      if(
        url.pathname==="/3/discover/movie" &&
        (nordic||historical)
      ){
        const number=Number(p.get("page")||1);

        requests.push({
          country:cc,
          genre,
          page:number,
          votes:p.get("vote_count.gte"),
          rating:p.get("vote_average.gte")
        });

        let films=[];

        if(nordic&&cc==="SE"){
          films=[swedish,joint,foreign,wrongGenre,lowVotes];
        }

        if(nordic&&cc==="DK"){
          films=[danish,joint];
        }

        if(historical){
          films=[soviet,russian];
        }

        return json({
          page:number,
          total_pages:1,
          total_results:films.length,
          results:number===1?films:[]
        });
      }

      return original.dispatch(input);
    }
  };

  await installHttpMock(context,{mock});

  await context.addInitScript(key=>{
    if(location.origin==="http://127.0.0.1:4173"){
      localStorage.setItem(
        "tmdbKey",JSON.stringify(key)
      );
      localStorage.setItem("watched","[]");
      localStorage.setItem(
        "kgHideWatchedCollections","false"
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

  await page.locator(
    '[data-view="collections"]:visible'
  ).first().click();

  const catalog=page.locator("#view-collections");
  const detail=page.locator("#view-collection");

  const open=async id=>{
    await catalog.locator(
      `.collection-card[data-t="${id}"] .kg-catalog-title button`
    ).click();

    await expect(detail).toBeVisible();

    await expect(detail).toHaveAttribute(
      "data-collection-media","movie"
    );
  };

  const cards=detail.locator(
    '#cl-films [data-act="open"][data-id]'
  );

  const ids=()=>cards.evaluateAll(
    nodes=>nodes.map(node=>Number(node.dataset.id))
  );

  const sortedIds=async()=>
    (await ids()).sort((a,b)=>a-b);


  const failed=[];

  function compare(label,actual,expected){
    console.log("COUNTER:",JSON.stringify({
      label,actual,expected
    }));

    if(JSON.stringify(actual)===JSON.stringify(expected)){
      pass(label);
    }else{
      failed.push({label,actual,expected});
      console.log("FAIL:",label);
    }
  }

  const section=detail.locator(
    "#cl-films h3"
  ).filter({
    hasText:"Отобранные шедевры"
  }).locator("..").locator("span").first();

  async function sectionCount(){
    await expect(section).toBeVisible();

    const text=await section.innerText();

    const match=text.match(
      /(\d+)\s+из\s+(\d+)/
    );

    expect(match,text).not.toBeNull();

    return [Number(match[1]),Number(match[2])];
  }

  function numeric(text){
    const match=text.match(/\d+/);
    expect(match,text).not.toBeNull();
    return Number(match[0]);
  }

  await open("nordic");

  await expect.poll(sortedIds).toEqual([
    987001,987002,987003
  ]);

  pass("Three unique eligible Nordic films established");

  compare(
    "Complete collection total excludes duplicates and rejected films",
    numeric(await detail.locator("#cl-count").innerText()),
    3
  );

  compare(
    "Complete Nordic section count",
    await sectionCount(),
    [2,2]
  );

  const select=cc=>detail.locator(
    `#cl-cc [data-act="cc"][data-cc="${cc}"]`
  ).click();

  await select("SE");

  await expect.poll(sortedIds).toEqual([
    987001,987003
  ]);

  compare(
    "Swedish section count includes eligible coproduction",
    await sectionCount(),
    [1,1]
  );

  await select("DK");

  await expect.poll(sortedIds).toEqual([
    987002,987003
  ]);

  compare(
    "Danish section count includes eligible coproduction",
    await sectionCount(),
    [1,1]
  );

  await detail.locator(
    'button[data-act="back"]'
  ).click();

  await expect(catalog).toBeVisible();

  const count=catalog.locator(
    '#cat-grid .collection-card[data-t="nordic"] .kg-catalog-preview [data-k="cnt"]'
  );

  await expect(count).toBeVisible();

  compare(
    "Catalog total matches complete unique Nordic collection",
    numeric(await count.innerText()),
    3
  );

  compare("No JavaScript errors",errors,[]);

  console.log("FAILED_COUNTERS:",JSON.stringify(failed));
  console.log("TOTAL_CHECKS:",checks.length+failed.length);
  console.log("PASSED_CHECKS:",checks.length);
  console.log("FAILED_CHECKS:",failed.length);

  expect(failed).toEqual([]);
  expect(checks.length).toBe(7);

  console.log("RESULT: FT0401831_MULTI_COUNTERS_PASS");
});

}
