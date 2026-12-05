"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.01 Movie collection country metadata",async({
  page,context
})=>{
  test.setTimeout(120000);

  const errors=[];
  const metadataRequests=[];
  const discoveryRequests=[];
  const checks=new Set();

  let recover=false;

  page.on("pageerror",error=>{
    errors.push(error.message);
  });

  function pass(label){
    expect(checks.has(label)).toBe(false);
    checks.add(label);
    console.log("PASS:",label);
  }

  function film(id,changes={}){
    return {
      id,
      title:`Country metadata ${id}`,
      original_title:`Country metadata ${id}`,
      overview:"Controlled metadata fixture",
      release_date:"2020-05-01",
      original_language:"it",
      genre_ids:[35],
      adult:false,
      vote_average:8,
      vote_count:2000,
      popularity:50,
      poster_path:null,
      backdrop_path:null,
      ...changes
    };
  }

  const films=[
    film(986001,{vote_average:9}),
    film(986002,{vote_average:8.8}),
    film(986003,{vote_average:8.7}),
    film(986004,{vote_average:8.6}),
    film(986005,{vote_average:8.5}),
    film(986006,{
      genre_ids:[18],
      vote_average:9.5
    }),
    film(986007,{
      vote_count:5,
      vote_average:9.9
    })
  ];

  const countries={
    986001:["IT"],
    986002:["IT","FR"],
    986003:["US"],
    986004:[],
    986005:["IT"],
    986006:["IT"],
    986007:["IT"]
  };

  const original=createCatalogHttpMock();

  const json=(status,data)=>({
    status,
    headers:{
      "content-type":"application/json",
      "cache-control":"no-store"
    },
    body:JSON.stringify(data)
  });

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

        discoveryRequests.push(number);

        return json(200,{
          page:number,
          total_pages:2,
          total_results:7,
          results:number===1
            ?films.slice(0,4)
            :number===2
              ?[films[0],...films.slice(4)]
              :[]
        });
      }

      const match=url.pathname.match(
        /^\/3\/movie\/(98600[1-7])$/
      );

      if(match){
        const id=Number(match[1]);

        const metadataOnly=
          !p.has("append_to_response") ||
          p.get("append_to_response")==="keywords";

        if(metadataOnly){
          metadataRequests.push({
            id,
            recovery:recover
          });
        }

        if(id===986005&&!recover){
          return json(503,{
            success:false,
            status_message:"Controlled metadata failure"
          });
        }

        return json(200,{
          ...films.find(f=>f.id===id),
          production_countries:countries[id].map(
            code=>({iso_3166_1:code,name:code})
          ),
          genres:[{id:35,name:"Comedy"}],
          runtime:100,
          belongs_to_collection:null,
          credits:{cast:[],crew:[]},
          translations:{translations:[]},
          images:{posters:[],backdrops:[]},
          videos:{results:[]},
          keywords:{keywords:[]},
          release_dates:{results:[]}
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

  await catalog.locator("#cat-search")
    .fill("Итальянские комедии");

  await catalog.locator(
    '[data-t="itcom"].collection-card .kg-catalog-title button'
  ).click();

  await expect(detail).toBeVisible();

  await expect(detail.locator("h2").first())
    .toHaveText("Итальянские комедии");

  pass("Correct collection opened");

  const cards=detail.locator(
    '#cl-films [data-act="open"][data-id]'
  );

  const ids=()=>cards.evaluateAll(
    nodes=>nodes.map(node=>Number(node.dataset.id))
  );

  await expect.poll(ids).toEqual([
    986001,986002
  ]);

  pass("Missing list countries resolved correctly");

  const initial=metadataRequests.filter(
    r=>!r.recovery
  );

  expect(initial.some(r=>r.id===986001))
    .toBe(true);

  pass("Actual country details request");

  expect(initial.filter(r=>r.id===986001))
    .toHaveLength(1);

  pass("Cross-page country lookup deduplicated");

  expect(await ids()).toContain(986002);

  pass("International coproduction retained");

  expect(await ids()).not.toContain(986003);

  pass("Foreign production excluded");

  expect(await ids()).not.toContain(986004);

  pass("Unconfirmed country excluded");

  expect(await ids()).not.toContain(986005);

  pass("Failed metadata candidate excluded");

  expect(initial.some(r=>r.id===986006))
    .toBe(false);

  expect(initial.some(r=>r.id===986007))
    .toBe(false);

  pass("Wrong genre and low votes require no metadata lookup");

  const retry=detail.locator(
    '#cl-films [data-act="retry"]'
  );

  await expect(retry).toBeVisible();

  await expect(detail.locator(
    '#cl-films [role="status"]'
  )).toContainText("Часть данных недоступна");

  pass("Partial metadata error and retry displayed");

  recover=true;

  await retry.click();

  await expect.poll(ids).toEqual([
    986001,986002,986005
  ]);

  pass("Failed candidate restored after retry");

  expect(metadataRequests.some(r=>
    r.id===986005&&r.recovery
  )).toBe(true);

  pass("Failed metadata requested again");

  expect(metadataRequests.filter(r=>
    r.recovery&&[986001,986002,986003,986004]
      .includes(r.id)
  )).toEqual([]);

  pass("Previously resolved metadata reused");

  await expect(retry).toHaveCount(0);

  pass("Partial error cleared after recovery");

  expect(new Set(await ids()).size).toBe(3);

  pass("Recovered collection has no duplicates");

  expect(errors,errors.join("\n")).toEqual([]);

  pass("No JavaScript errors");

  expect(checks.size).toBe(16);

  console.log("FINAL_IDS:",JSON.stringify(await ids()));
  console.log("METADATA_REQUESTS:",
    JSON.stringify(metadataRequests));
  console.log("DISCOVERY_REQUESTS:",
    JSON.stringify(discoveryRequests));
  console.log("TOTAL_CHECKS:",checks.size);
  console.log("PAGE_ERRORS:",errors.length);
  console.log("RESULT: FT040155_METADATA_PASS");
});
