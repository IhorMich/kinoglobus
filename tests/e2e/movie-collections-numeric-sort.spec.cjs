"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.01 Movie catalog numeric sorting",async({
  page,context
})=>{
  test.setTimeout(120000);

  let checks=0;
  const errors=[];

  const pass=label=>{
    checks++;
    console.log("PASS:",label);
  };

  page.on("pageerror",error=>{
    errors.push(error.message);
  });



  await context.addInitScript(key=>{
    if(location.origin==="http://127.0.0.1:4173"){
      localStorage.setItem(
        "tmdbKey",JSON.stringify(key)
      );
    }
  },API_KEY);


  const values={
    kr:{r:"9.8",n:9},
    jp:{r:"8.9",n:100},
    jhorror:{r:"8.9",n:20},
    nordic:{r:"7.1",n:100},
    itcrime:{r:"",n:0},
    itcom:{}
  };


  const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

  const original=createCatalogHttpMock();

  const rules=[
    {theme:"kr",countries:["KR"],genre:"53",id:988001},
    {theme:"jp",countries:["JP"],genre:"16",id:988002},
    {theme:"jhorror",countries:["JP"],genre:"27",id:988003},
    {
      theme:"nordic",
      countries:["SE","DK","NO","FI","IS"],
      genre:"80|53",
      id:988004
    },
    {theme:"itcrime",countries:["IT"],genre:"80",id:988005},
    {theme:"itcom",countries:["IT"],genre:"35",id:988006}
  ];

  const mock={
    async dispatch(input){
      const url=new URL(input.url);
      const q=url.searchParams;
      const cc=q.get("with_origin_country");
      const genre=q.get("with_genres");

      const rule=rules.find(r=>
        r.countries.includes(cc)&&r.genre===genre
      );

      if(url.pathname==="/3/discover/movie"&&rule){
        const value=values[rule.theme];
        const page=Number(q.get("page")||1);

        const json=(status,data)=>({
          status,
          headers:{
            "content-type":"application/json",
            "cache-control":"no-store"
          },
          body:JSON.stringify(data)
        });

        if(rule.theme==="itcom"){
          return json(503,{
            success:false,
            status_message:"Controlled unavailable metadata"
          });
        }

        const total=cc===rule.countries[0]
          ? value.n : 0;

        const film={
          id:rule.id,
          title:`Numeric sorting ${rule.theme}`,
          original_title:`Numeric sorting ${rule.theme}`,
          overview:"Controlled numeric sorting fixture",
          release_date:"2020-01-01",
          original_language:"en",
          adult:false,
          genre_ids:genre.split("|").map(Number),
          origin_country:[cc],
          production_countries:[
            {iso_3166_1:cc,name:cc}
          ],
          vote_average:Number(value.r),
          vote_count:2000,
          popularity:100,
          poster_path:null,
          backdrop_path:null
        };

        return json(200,{
          page,
          total_pages:1,
          total_results:total,
          results:page===1&&total>0?[film]:[]
        });
      }

      return original.dispatch(input);
    }
  };

  await installHttpMock(context,{mock});

  await context.addInitScript(values=>{
    if(location.origin!=="http://127.0.0.1:4173")
      return;

    const meta={};

    for(const [id,value] of Object.entries(values)){
      meta[id]={
        ...value,
        ts:Date.now(),
        previewLocale:"ru-RU",
        titles:[],
        ids:[]
      };
    }

    localStorage.setItem(
      "kgThemeMeta",JSON.stringify(meta)
    );
  },values);

  const response=await page.goto("/",{
    waitUntil:"domcontentloaded"
  });

  expect(response.status()).toBe(200);

  await expect(
    page.locator("#kg-launch-splash")
  ).toHaveCount(0,{timeout:15000});

  const catalog=page.locator("#view-collections");
  const detail=page.locator("#view-collection");

  await page.locator(
    '[data-view="collections"]:visible'
  ).first().click();

  await expect(catalog).toBeVisible();

  pass("Movie catalog opened through real navigation");

  const cards=catalog.locator(
    "#cat-grid > .collection-card"
  );

  const visible=catalog.locator(
    "#cat-grid > .collection-card:visible"
  );

  const ids=locator=>locator.evaluateAll(
    elements=>elements.map(el=>el.dataset.t)
  );

  const initial=await ids(cards);

  expect(initial.length).toBeGreaterThanOrEqual(44);
  expect(new Set(initial).size).toBe(initial.length);

  pass("Catalog contains unique collection identities");

  for(const id of [
    "kr","jp","jhorror","nordic","itcrime",
    "itcom","uswestern","uadrama","suwar"
  ]){
    expect(initial).toContain(id);
  }

  pass("Representative thematic collections present");

  await expect(visible).toHaveCount(initial.length);

  pass("All collections visible by default");


  const selectedIds=Object.keys(values);

  const selectedOrder=async()=>
    (await ids(cards)).filter(
      id=>selectedIds.includes(id)
    );

  const sort=async mode=>{
    await catalog.locator(
      `[data-catalog-sort="${mode}"]`
    ).click();
  };

  const card=id=>catalog.locator(
    `#cat-grid > .collection-card[data-t="${id}"]`
  );

  await expect(
    card("kr").locator('[data-k="r"]')
  ).toHaveText("★ 9,8");

  await expect(
    card("jp").locator('[data-k="r"]')
  ).toHaveText("★ 8,9");

  pass("Controlled rating metadata rendered");

  const cached=await page.evaluate(()=>
    JSON.parse(localStorage.getItem("kgThemeMeta"))
  );

  for(const [id,value] of Object.entries(values)){
    expect(cached[id].r).toBe(value.r);
    expect(cached[id].n).toBe(value.n);
  }

  pass("Controlled numeric metadata preserved");

  const countText=id=>card(id).locator(
    '[data-k="cnt"]'
  ).first();

  await expect(countText("jp")).toContainText("100");
  await expect(countText("kr")).toContainText("9");

  pass("Controlled count metadata rendered");

  await sort("title");

  const titleOrder=await selectedOrder();

  await sort("rating");

  const expectedRating=[...titleOrder].sort(
    (a,b)=>
      (Number(values[b].r)||0)-
      (Number(values[a].r)||0)
  );

  await expect.poll(selectedOrder)
    .toEqual(expectedRating);

  pass("Exact descending numeric rating order");

  expect((await selectedOrder())[0]).toBe("kr");

  pass("Highest rating appears first");

  expect(
    (await selectedOrder()).filter(
      id=>["jp","jhorror"].includes(id)
    )
  ).toEqual(
    titleOrder.filter(
      id=>["jp","jhorror"].includes(id)
    )
  );

  pass("Equal ratings preserve stable ordering");

  expect(
    new Set((await selectedOrder()).slice(-2))
  ).toEqual(new Set(["itcrime","itcom"]));

  pass("Missing and zero ratings follow positive ratings");

  const beforeCount=await selectedOrder();

  await sort("count");

  const expectedCount=[...beforeCount].sort(
    (a,b)=>
      (Number(values[b].n)||0)-
      (Number(values[a].n)||0)
  );

  await expect.poll(selectedOrder)
    .toEqual(expectedCount);

  pass("Exact descending numeric count order");

  const countOrder=await selectedOrder();

  expect(countOrder.indexOf("jp"))
    .toBeLessThan(countOrder.indexOf("kr"));

  expect(countOrder.indexOf("jhorror"))
    .toBeLessThan(countOrder.indexOf("kr"));

  pass("Numeric counts are not sorted as strings");

  expect(
    countOrder.filter(
      id=>["jp","nordic"].includes(id)
    )
  ).toEqual(
    beforeCount.filter(
      id=>["jp","nordic"].includes(id)
    )
  );

  pass("Equal counts preserve stable ordering");

  expect(
    new Set(countOrder.slice(-2))
  ).toEqual(new Set(["itcrime","itcom"]));

  pass("Missing and zero counts follow positive counts");

  const search=catalog.locator("#cat-search");

  await search.fill("Япония");

  await expect(card("jp")).toBeVisible();
  await expect(card("jhorror")).toBeVisible();

  const filtered=await ids(visible);

  expect(filtered.indexOf("jp"))
    .toBeLessThan(filtered.indexOf("jhorror"));

  pass("Numeric count sorting survives country search");

  await search.fill("");

  await expect(visible).toHaveCount(initial.length);

  pass("Clearing search restores complete catalog");

  await catalog.locator(
    '[data-kg-layout="catalog"][data-mode="grid"]'
  ).click();

  await expect.poll(selectedOrder)
    .toEqual(countOrder);

  pass("Grid layout preserves numeric ordering");

  await catalog.locator(
    '[data-kg-layout="catalog"][data-mode="list"]'
  ).click();

  await expect.poll(selectedOrder)
    .toEqual(countOrder);

  pass("List layout restores identical ordering");

  const finalIds=await ids(cards);

  expect(finalIds.length).toBe(initial.length);

  expect(new Set(finalIds))
    .toEqual(new Set(initial));

  pass("Sorting preserves all unique collection identities");

  expect(errors,errors.join("\n")).toEqual([]);

  pass("No JavaScript errors");

  expect(checks).toBe(21);

  console.log("RATING_ORDER:",JSON.stringify(expectedRating));
  console.log("COUNT_ORDER:",JSON.stringify(countOrder));
  console.log("TOTAL_CHECKS:",checks);
  console.log("PAGE_ERRORS:",errors.length);
  console.log("RESULT: FT040182_NUMERIC_SORT_PASS");
});
