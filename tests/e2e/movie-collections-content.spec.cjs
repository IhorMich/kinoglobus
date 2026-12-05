"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.01 Movie collection content",async({
  page,context
})=>{
  test.setTimeout(120000);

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

  expect(errors,errors.join("\n")).toEqual([]);

  pass("No JavaScript errors");

  expect(checks.size).toBe(17);

  console.log("UNIQUE_FILMS:",(await ids()).length);
  console.log("DISCOVER_REQUESTS:",JSON.stringify(requests));
  console.log("TOTAL_CHECKS:",checks.size);
  console.log("PAGE_ERRORS:",errors.length);
  console.log("RESULT: FT040151_CONTENT_PASS");
});
