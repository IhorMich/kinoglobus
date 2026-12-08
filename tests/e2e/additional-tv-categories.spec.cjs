"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.08 All TV category searches",async({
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

  await installHttpMock(context);

  await context.addInitScript(key=>{
    if(location.origin==="http://127.0.0.1:4173"){
      localStorage.setItem(
        "tmdbKey",JSON.stringify(key)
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

  const catalog=page.locator("#view-collections");
  const detail=page.locator("#view-collection");

  await page.locator(
    '[data-view="collections"]:visible'
  ).first().click();

  await expect(catalog).toBeVisible();

  pass("Movie catalog opened through real navigation");

  await page.locator('[data-view="home"]:visible').first().click();

  await page.locator(
    '[data-media-view="series"]:visible'
  ).first().click();

  await expect(page.locator("#kg-series-hub")).toBeVisible();

  await page.locator(
    '[data-view="collections"]:visible'
  ).first().click();

  const tvCatalog=page.locator("#view-series-collections");

  await expect(tvCatalog).toBeVisible();

  pass("TV catalogue opened through real navigation");

  const fs=require("node:fs");
  const vm=require("node:vm");

  const text=fs.readFileSync("collections.js","utf8");

  const catMatch=text.match(
    /const\s+CAT\s*=\s*(\{[^\n]+\})\s*;/
  );

  const tmMatch=text.match(
    /const\s+TM\s*=\s*(\{[\s\S]*?^\s*\})\s*;/m
  );

  const tvMatch=text.match(
    /const\s+tvThemes\s*=\s*(\[[\s\S]*?\])\s*\.map\s*\(/
  );

  expect(catMatch).not.toBeNull();
  expect(tmMatch).not.toBeNull();
  expect(tvMatch).not.toBeNull();

  const registry=await page.evaluate(()=>({
    themes:THEMES,
    curated:window.KGCuratedCollections.map(t=>({
      id:t.id,
      englishName:t.englishName,
      subtitle:t.subtitle,
      description:t.description
    }))
  }));

  const cats=vm.runInNewContext(
    "("+catMatch[1]+")",{}, {timeout:1000}
  );

  const tm=vm.runInNewContext(
    "("+tmMatch[1]+")",
    {curatedThemes:registry.curated},
    {timeout:1000}
  );

  const rows=vm.runInNewContext(
    "("+tvMatch[1]+")",{}, {timeout:1000}
  );

  expect(rows.length).toBe(31);

  const groups=new Map();
  const expectedRows=[];

  for(const [sourceId,name,g,category,options] of rows){

    expect(
      registry.themes.some(t=>t.id===sourceId)
    ).toBe(true);

    const key=category||tm[sourceId]?.[0];

    expect(cats[key]).toBeDefined();

    const label=options?.category||cats[key][0];
    const id=options?.id||`tv-${sourceId}`;

    expectedRows.push({id,category:label});

    if(!groups.has(label))groups.set(label,[]);
    groups.get(label).push(id);
  }

  const allIds=expectedRows.map(r=>r.id).sort();

  expect(new Set(allIds).size).toBe(31);

  const tvCards=tvCatalog.locator(
    "[data-tv-grid] .collection-card"
  );

  const tvVisible=tvCatalog.locator(
    "[data-tv-grid] .collection-card:visible"
  );

  const tvSearch=tvCatalog.locator("[data-tv-query]");

  async function exactVisible(wanted){

    await expect(tvVisible).toHaveCount(wanted.length);

    await expect.poll(
      ()=>tvVisible.evaluateAll(
        nodes=>nodes.map(n=>n.dataset.t).sort()
      )
    ).toEqual([...wanted].sort());
  }

  await expect(tvCards).toHaveCount(31);

  const actual=await tvCards.evaluateAll(nodes=>
    nodes.map(n=>({
      id:n.dataset.t,
      category:n.dataset.cat
    }))
  );

  const order=(a,b)=>a.id.localeCompare(b.id);

  expect(actual.sort(order)).toEqual(
    expectedRows.sort(order)
  );

  const contract=[...groups].map(([category,ids])=>({
    category,
    ids:[...ids].sort()
  }));

  console.log("TV_SOURCE_CONTRACT:",JSON.stringify(contract));

  pass("All 31 TV identities match the source category registry");


  // Category membership is not the same as text search.
  // TV genre 10765 is Science Fiction & Fantasy.
  const genreMatches=rows.filter(row=>{
    const [sourceId,name,g,category,options]=row;
    return String(options?.g??g)
      .split(/[|,]/).includes("10765");
  }).map(([sourceId,name,g,category,options])=>({
    id:options?.id||`tv-${sourceId}`,
    name:options?.name||name,
    genres:options?.g??g
  }));

  const searchContract=[...groups].map(([label,members])=>{
    const additional=label==="Фантастика"
      ?genreMatches.filter(row=>!members.includes(row.id))
      :[];

    return {
      category:label,
      categoryIds:[...members].sort(),
      ids:[...new Set([
        ...members,...additional.map(row=>row.id)
      ])].sort(),
      additional
    };
  });

  console.log("TV_SEARCH_CONTRACT:",JSON.stringify(
    searchContract
  ));

  const scienceFiction=searchContract.find(
    row=>row.category==="Фантастика"
  );

  expect(scienceFiction).toBeDefined();
  expect(scienceFiction.additional.length)
    .toBeGreaterThan(0);

  for(const {category:label,ids:wanted} of searchContract){


    await tvSearch.fill(label);
    await exactVisible(wanted);

    pass(`${label}: exact category search`);

    await tvSearch.fill(`  ${label.toUpperCase()}  `);
    await exactVisible(wanted);

    pass(`${label}: case and whitespace normalization`);

    await tvSearch.fill("zzqvxxqvzzqvxxqv");

    await expect(tvVisible).toHaveCount(0);
    await expect(tvCatalog.locator("[data-tv-spot]")).toBeHidden();

    pass(`${label}: empty search removes all results`);

    await tvSearch.press("Escape");

    await expect(tvSearch).toHaveValue("");
    await expect(tvSearch).toBeFocused();
    await exactVisible(allIds);

    await tvSearch.fill(label);
    await exactVisible(wanted);

    pass(`${label}: reset and repeat preserve identities`);

    console.log("TV_CATEGORY_STATE:",JSON.stringify({
      category:label,
      count:wanted.length,
      ids:await tvVisible.evaluateAll(
        nodes=>nodes.map(n=>n.dataset.t).sort()
      )
    }));
  }

  await tvSearch.press("Escape");
  await exactVisible(allIds);

  pass("Complete TV catalogue restored");

  expect(errors).toEqual([]);

  pass("No JavaScript errors in TV category matrix");

  expect(checks).toBe(5+groups.size*4);

  console.log("CATEGORIES:",groups.size);
  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("ADDITIONAL_TV_CATEGORIES: PASS");
});
