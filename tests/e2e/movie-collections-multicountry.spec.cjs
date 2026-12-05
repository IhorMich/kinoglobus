"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.01 Multicountry and historical collections",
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

  await open("nordic");

  pass("Nordic Movie collection opened");

  await expect.poll(sortedIds).toEqual([
    987001,987002,987003
  ]);

  pass("Exact Nordic film identity set");

  expect(new Set(await ids()).size).toBe(3);

  pass("International coproduction deduplicated");

  for(const country of nordicCountries){
    for(const number of [1,2]){
      expect(requests.some(r=>
        r.country===country&&r.page===number
      )).toBe(true);
    }
  }

  pass("All five Nordic countries requested");

  expect(requests.filter(
    r=>nordicCountries.includes(r.country)
  ).every(r=>
    r.genre==="80|53"&&
    r.votes==="60"&&
    r.rating==="6.5"
  )).toBe(true);

  pass("Nordic genre OR and quality thresholds preserved");

  const countryButton=cc=>detail.locator(
    `#cl-cc [data-act="cc"][data-cc="${cc}"]`
  );

  const results=[];

  for(const [country,expected] of [
    ["SE",[987001,987003]],
    ["DK",[987002,987003]]
  ]){
    await countryButton(country).click();

    await expect.poll(async()=>{
      const actual=await sortedIds();
      return actual.length>0;
    }).toBe(true);

    const actual=await sortedIds();

    console.log("COUNTRY_FILTER:",JSON.stringify({
      country,expected,actual
    }));

    const ok=JSON.stringify(actual)===
      JSON.stringify(expected);

    results.push({country,ok});

    if(ok){
      pass("Correct country filter "+country);
    }else{
      console.log("FAIL: Correct country filter "+country);
    }
  }

  await detail.locator(
    'button[data-act="back"]'
  ).click();

  await expect(catalog).toBeVisible();

  await open("suwar");

  pass("Historical Soviet collection opened");

  await expect.poll(sortedIds).toEqual([
    987101
  ]);

  pass("Soviet film retained and Russian-only film excluded");

  const historical=requests.filter(
    r=>r.country==="SU"
  );

  expect(historical.some(r=>r.page===1))
    .toBe(true);

  expect(historical.some(r=>r.page===2))
    .toBe(true);

  expect(historical.every(r=>
    r.genre==="10752"&&
    r.votes==="60"&&
    r.rating==="6.5"
  )).toBe(true);

  pass("Historical country code and vote boundary preserved");

  expect(errors,errors.join("\n")).toEqual([]);

  pass("No JavaScript errors");

  const failed=results.filter(r=>!r.ok);

  console.log("COUNTRY_FILTER_RESULTS:",
    JSON.stringify(results));

  console.log("TOTAL_CHECKS:",checks.length+failed.length);
  console.log("PASSED_CHECKS:",checks.length);
  console.log("FAILED_CHECKS:",failed.length);
  console.log("PAGE_ERRORS:",errors.length);

  expect(failed).toEqual([]);
  expect(checks.length).toBe(11);

  console.log("RESULT: FT040156_MULTICOUNTRY_PASS");
});
