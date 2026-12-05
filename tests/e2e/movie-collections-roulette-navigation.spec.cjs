"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.01 Movie roulette navigation and cancellation",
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
      poster_path:"/roulette-test-poster.jpg",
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

  await page.emulateMedia({reducedMotion:"no-preference"});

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


  const key="kgMovieCollectionRecentRecommendations";

  const history=()=>page.evaluate(key=>
    JSON.parse(localStorage.getItem(key)||"{}"),
    key
  );

  const watchedHistory=()=>page.evaluate(()=>({
    watched:JSON.parse(
      localStorage.getItem("watched")||"[]"
    ),
    seen:JSON.parse(
      localStorage.getItem("seen")||"[]"
    )
  }));

  const initialWatched=await watchedHistory();

  const spin=detail.locator("#cl-spin");
  const skip=detail.locator("#cl-skip");
  const reel=detail.locator("#cl-reel");

  const panel=detail.locator(
    "#cl-result [data-kg-inline-film][data-selected-film]"
  );

  const country=cc=>detail.locator(
    `#cl-cc [data-act="cc"][data-cc="${cc}"]`
  );

  const select=async cc=>{
    await country(cc).click();
  };

  const choose=async()=>{
    await expect(spin).toBeEnabled();

    await spin.click();

    if(await spin.isDisabled()){
      await expect(skip).toBeVisible();
      await skip.click();
    }

    await expect(spin).toBeEnabled({
      timeout:20000
    });

    await expect(panel).toBeVisible({
      timeout:15000
    });

    return Number(
      await panel.getAttribute(
        "data-selected-film"
      )
    );
  };

  await open("nordic");

  await expect.poll(sortedIds).toEqual([
    987001,987002,987003
  ]);

  pass("Correct Nordic collection opened");

  await select("SE");

  await expect.poll(sortedIds).toEqual([
    987001,987003
  ]);

  pass("Swedish country filter established");

  const swedishFirst=await choose();

  expect([987001,987003]).toContain(swedishFirst);

  pass("Roulette respects Swedish country selection");

  const swedishSecond=await choose();

  expect([987001,987003]).toContain(swedishSecond);
  expect(swedishSecond).not.toBe(swedishFirst);

  pass("Swedish alternatives exhausted without repetition");

  expect((await history()).nordic).toEqual([
    swedishFirst,swedishSecond
  ]);

  pass("Swedish recommendations recorded exactly once");

  await select("DK");

  await expect.poll(sortedIds).toEqual([
    987002,987003
  ]);

  pass("Danish country filter preserves coproduction");

  const danishWinner=await choose();

  expect(danishWinner).toBe(987002);

  pass("Country change prioritizes fresh Danish candidate");

  expect((await history()).nordic).toEqual([
    swedishFirst,swedishSecond,987002
  ]);

  pass("Country filters share the collection recommendation history");

  const nordicHistory=(await history()).nordic;

  await detail.locator(
    'button[data-act="back"]'
  ).click();

  await expect(catalog).toBeVisible();

  await open("suwar");

  await expect.poll(sortedIds).toEqual([
    987101
  ]);

  pass("Historical collection opened through real navigation");

  const sovietWinner=await choose();

  expect(sovietWinner).toBe(987101);

  pass("Historical roulette respects Soviet eligibility");

  expect(await history()).toEqual({
    nordic:nordicHistory,
    suwar:[987101]
  });

  pass("Real collections maintain independent histories");

  await detail.locator(
    'button[data-act="back"]'
  ).click();

  await expect(catalog).toBeVisible();

  await open("nordic");

  await expect.poll(sortedIds).toEqual([
    987001,987002,987003
  ]);

  expect((await history()).nordic)
    .toEqual(nordicHistory);

  pass("Reopening collection preserves recommendations");

  await select("SE");

  const beforeCancel=await history();

  await spin.click();

  await expect(spin).toBeDisabled();

  await expect(skip).toBeVisible();

  expect(await history()).toEqual(beforeCancel);

  pass("Unfinished animation has not recorded recommendation");

  await select("DK");

  await expect(spin).toBeEnabled();
  await expect(reel).toBeHidden();
  await expect(skip).toBeHidden();
  await expect(panel).toHaveCount(0);

  pass("Country change cancels active roulette and clears result");

  // Wait beyond the original animation deadline
  // to detect delayed writes from a cancelled run.
  const duration=await page.evaluate(()=>
    Number(
      window.KGCinemaReel.SEARCH_REEL_DURATION
    )
  );

  expect(Number.isFinite(duration)).toBe(true);
  expect(duration).toBeGreaterThan(0);

  await page.waitForTimeout(duration+3000);

  expect(await history()).toEqual(beforeCancel);

  await expect(panel).toHaveCount(0);

  pass("Cancelled animation cannot commit a delayed recommendation");

  const recovered=await choose();

  expect([987002,987003]).toContain(recovered);

  expect((await history()).nordic).toEqual([
    ...beforeCancel.nordic,recovered
  ]);

  pass("Roulette works correctly after cancellation");

  expect((await history()).suwar).toEqual([
    987101
  ]);

  expect(await watchedHistory()).toEqual(
    initialWatched
  );

  pass("Navigation and cancellation preserve unrelated histories");

  expect(errors,errors.join("\n")).toEqual([]);

  pass("No JavaScript errors");

  expect(checks.length).toBe(18);

  console.log("TOTAL_CHECKS:",checks.length);
  console.log("PAGE_ERRORS:",errors.length);
  console.log("RESULT: FT0401746_NAVIGATION_PASS");
});
