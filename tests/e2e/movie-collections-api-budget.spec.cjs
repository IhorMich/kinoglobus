"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.01 Movie collection API budget",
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


  const films=Array.from(
    {length:39},
    (_,i)=>{
      const item=film(
        989001+i,
        ["IT"],
        [35],
        {
          vote_average:8,
          vote_count:2000,
          original_language:"it"
        }
      );

      delete item.origin_country;
      delete item.production_countries;

      return item;
    }
  );

  const eligible=films.slice(0,38)
    .map(f=>f.id);

  const firstPage=films.slice(0,20);

  const secondPage=[
    films[19],
    ...films.slice(20)
  ];

  const metadataRequests=[];
  let activeMetadata=0;
  let peakMetadata=0;
  let fullDetails=0;

  const original=createCatalogHttpMock();

  const json=data=>({
    status:200,
    headers:{
      "content-type":"application/json",
      "cache-control":"no-store"
    },
    body:JSON.stringify(data)
  });

  const mock={
    async dispatch(input){
      const url=new URL(input.url);
      const q=url.searchParams;

      if(
        url.pathname==="/3/discover/movie" &&
        q.get("with_origin_country")==="IT" &&
        q.get("with_genres")==="35"
      ){
        const number=Number(q.get("page")||1);

        requests.push(number);

        return json({
          page:number,
          total_pages:5,
          total_results:95,
          results:number===1
            ?firstPage
            :number===2?secondPage:[]
        });
      }

      const match=url.pathname.match(
        /^\/3\/movie\/(\d+)$/
      );

      const item=match
        ?films.find(f=>f.id===Number(match[1]))
        :null;

      if(item){
        const metadataOnly=
          !q.has("append_to_response") ||
          q.get("append_to_response")==="keywords";

        if(metadataOnly){
          metadataRequests.push(item.id);

          activeMetadata++;
          peakMetadata=Math.max(
            peakMetadata,activeMetadata
          );

          try{
            await new Promise(
              resolve=>setTimeout(resolve,45)
            );
          }finally{
            activeMetadata--;
          }
        }else{
          fullDetails++;
        }

        const cc=item.id===989039?"US":"IT";

        return json({
          ...item,
          production_countries:[
            {iso_3166_1:cc,name:cc}
          ],
          origin_country:[cc],
          genres:[{id:35,name:"Comedy"}],
          runtime:100,
          credits:{cast:[],crew:[]},
          translations:{translations:[]},
          release_dates:{results:[]},
          images:{posters:[],backdrops:[]},
          keywords:{keywords:[]},
          videos:{results:[]},
          belongs_to_collection:null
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


  await open("itcom");

  await expect(cards).toHaveCount(6,{
    timeout:20000
  });

  pass("Large collection opened with initial six cards");

  expect(new Set(requests)).toEqual(
    new Set([1,2])
  );

  pass("Only first two discovery pages requested");

  await expect.poll(
    ()=>new Set(metadataRequests).size
  ).toBe(39);

  pass("All thirty-nine unique candidates verified");

  expect(metadataRequests.length).toBe(39);

  pass("Duplicate country metadata requests eliminated");

  expect(peakMetadata).toBeGreaterThan(0);
  expect(peakMetadata).toBeLessThanOrEqual(4);

  pass("Maximum four concurrent metadata requests");

  expect(activeMetadata).toBe(0);

  pass("Metadata requests completed");

  await expect(
    detail.locator("#cl-count")
  ).toHaveText("95 картин");

  pass("Incomplete collection preserves reported API total");

  const more=detail.locator(
    '#cl-films [data-act="more"]'
  );

  for(const count of [11,16,21,26,31,36,38]){
    await expect(more).toBeVisible();
    await more.click();
    await expect(cards).toHaveCount(count);
  }

  await expect.poll(sortedIds).toEqual(eligible);

  pass("Exact thirty-eight eligible films displayed");

  await expect(more).toHaveCount(0);

  pass("Loaded collection exhausted without third API page");

  const section=detail.locator("#cl-films h3")
    .filter({hasText:"Отобранные шедевры"})
    .locator("..").locator("span").first();

  await expect(section).toHaveText("37 из 37");

  pass("Loaded section counter excludes pearl and rejected film");

  const before={
    discover:requests.length,
    metadata:metadataRequests.length
  };

  for(const mode of ["pop","new","rating"]){
    await detail.locator(
      `[data-kg-film-sort="${mode}"]`
    ).click();

    await expect.poll(sortedIds)
      .toEqual(eligible);
  }

  for(const mode of ["grid","list"]){
    await detail.locator(
      `[data-kg-layout="collection"][data-mode="${mode}"]`
    ).click();

    await expect.poll(sortedIds)
      .toEqual(eligible);
  }

  pass("Sorting and layout preserve complete eligible set");

  expect(requests.length).toBe(before.discover);
  expect(metadataRequests.length).toBe(before.metadata);

  pass("Sorting and layout require no new discovery or metadata");

  await detail.locator(
    'button[data-act="back"]'
  ).click();

  await expect(catalog).toBeVisible();

  await open("itcom");
  await expect(cards).toHaveCount(6);

  expect(requests.length).toBe(before.discover);
  expect(metadataRequests.length).toBe(before.metadata);

  pass("Reopened collection reuses cached data");

  expect(errors,errors.join("\n")).toEqual([]);

  pass("No JavaScript errors");

  expect(checks.length).toBe(14);

  console.log("DISCOVER_REQUESTS:",JSON.stringify(requests));
  console.log("UNIQUE_METADATA_IDS:",new Set(metadataRequests).size);
  console.log("METADATA_REQUESTS:",metadataRequests.length);
  console.log("PEAK_METADATA_CONCURRENCY:",peakMetadata);
  console.log("FULL_CARD_DETAIL_REQUESTS:",fullDetails);
  console.log("ELIGIBLE_FILMS:",eligible.length);
  console.log("TOTAL_CHECKS:",checks.length);
  console.log("PAGE_ERRORS:",errors.length);
  console.log("RESULT: FT040191_API_BUDGET_PASS");
});
