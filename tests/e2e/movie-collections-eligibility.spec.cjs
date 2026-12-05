"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.01 Movie collection eligibility",async({
  page,context
})=>{
  test.setTimeout(120000);

  const errors=[];
  const requests=[];

  page.on("pageerror",error=>{
    errors.push(error.message);
  });

  function film(id,changes={}){
    return {
      id,
      title:`Eligibility fixture ${id}`,
      original_title:`Eligibility fixture ${id}`,
      overview:"Controlled collection eligibility",
      release_date:"2020-05-01",
      original_language:"it",
      origin_country:["IT"],
      production_countries:[
        {iso_3166_1:"IT",name:"Italy"}
      ],
      genre_ids:[35],
      adult:false,
      vote_average:8,
      vote_count:2000,
      popularity:100,
      poster_path:null,
      backdrop_path:null,
      ...changes
    };
  }

  const films=[
    film(985001,{
      vote_average:8.5
    }),

    film(985002,{
      origin_country:["IT","FR"],
      production_countries:[
        {iso_3166_1:"IT",name:"Italy"},
        {iso_3166_1:"FR",name:"France"}
      ],
      genre_ids:[35,18],
      vote_average:7.8
    }),

    film(985003,{
      origin_country:["US"],
      production_countries:[
        {iso_3166_1:"US",name:"USA"}
      ],
      original_language:"en",
      vote_average:9.5
    }),

    film(985004,{
      genre_ids:[18],
      vote_average:9.4
    }),

    film(985005,{
      vote_average:5.9
    }),

    film(985006,{
      vote_average:9.9,
      vote_count:10
    })
  ];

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
          rating:p.get("vote_average.gte")
        });

        const results=number===1
          ?films.slice(0,3)
          :number===2
            ?films.slice(3)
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
            total_results:6,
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

  console.log("PASS: Correct collection opened");

  await expect.poll(()=>requests.some(
    r=>r.page===2
  )).toBe(true);

  expect(requests.some(r=>r.page===1))
    .toBe(true);

  console.log("PASS: Both controlled pages requested");

  expect(requests.every(r=>
    r.country==="IT" &&
    r.genre==="35" &&
    r.votes==="300" &&
    r.rating==="6.5"
  )).toBe(true);

  console.log("PASS: Exact collection query contract");

  const cards=detail.locator(
    '#cl-films [data-act="open"][data-id]'
  );

  await expect(cards.first()).toBeVisible();

  const actual=await cards.evaluateAll(
    nodes=>nodes.map(node=>Number(node.dataset.id))
  );

  const conditions=[
    {
      name:"Valid Italian comedy retained",
      ok:actual.includes(985001)
    },
    {
      name:"Valid international coproduction retained",
      ok:actual.includes(985002)
    },
    {
      name:"US-only film excluded",
      ok:!actual.includes(985003)
    },
    {
      name:"Wrong genre excluded",
      ok:!actual.includes(985004)
    },
    {
      name:"Low rating excluded",
      ok:!actual.includes(985005)
    },
    {
      name:"Insufficient vote count excluded",
      ok:!actual.includes(985006)
    },
    {
      name:"Exact eligible identity set",
      ok:JSON.stringify([...actual].sort())===
        JSON.stringify([985001,985002])
    },
    {
      name:"Correct collection pearl",
      ok:actual[0]===985001
    },
    {
      name:"No JavaScript errors",
      ok:errors.length===0
    }
  ];

  console.log("EXPECTED_IDS:",JSON.stringify([
    985001,985002
  ]));

  console.log("ACTUAL_IDS:",JSON.stringify(actual));

  for(const item of conditions){
    console.log(
      item.ok?"PASS:":"FAIL:",
      item.name
    );
  }

  const failed=conditions.filter(x=>!x.ok);

  console.log("TOTAL_CHECKS:",conditions.length+3);
  console.log("PASSED_CHECKS:",
    conditions.length+3-failed.length
  );
  console.log("FAILED_CHECKS:",failed.length);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));

  console.log("RESULT:",failed.length
    ?"FT040152_ELIGIBILITY_FAILED"
    :"FT040152_ELIGIBILITY_PASS"
  );

  expect(failed.map(x=>x.name)).toEqual([]);
});
