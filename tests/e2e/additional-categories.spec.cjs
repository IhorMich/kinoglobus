"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.08 All Movie category filters",async({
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

  const expectedCategories=[
    "curated","noir","horror","drama",
    "action","retro","comedy","scifi"
  ];

  const categoryLabels={
    curated:"Необычные подборки",
    noir:"Триллер и Нуар",
    horror:"Ужасы и Мистика",
    drama:"Драма и Авторское",
    action:"Экшен и Фэнтези",
    retro:"Историческое",
    comedy:"Комедия и Романтика",
    scifi:"Фантастика"
  };

  const fs=require("node:fs");
  const vm=require("node:vm");

  const sourceText=fs.readFileSync(
    "collections.js","utf8"
  );

  const tmMatch=sourceText.match(
    /const\s+TM\s*=\s*(\{[\s\S]*?^\s*\})\s*;/m
  );

  expect(tmMatch).not.toBeNull();

  const registry=await page.evaluate(()=>({
    themes:THEMES.map(t=>({id:t.id})),
    curated:window.KGCuratedCollections.map(t=>({
      id:t.id,
      englishName:t.englishName,
      subtitle:t.subtitle,
      description:t.description
    }))
  }));

  const tm=vm.runInNewContext(
    "("+tmMatch[1]+")",
    {curatedThemes:registry.curated},
    {timeout:1000}
  );

  const sourceIds=[
    ...registry.themes,
    ...registry.curated
  ].map(t=>t.id);

  expect(new Set(sourceIds).size).toBe(sourceIds.length);

  const expected=new Map(
    expectedCategories.map(key=>[key,[]])
  );

  for(const id of sourceIds){

    const category=(tm[id]||["noir"])[0];

    expect(expected.has(category)).toBe(true);
    expected.get(category).push(id);
  }

  const extraCards=catalog.locator(
    "#cat-grid > .collection-card"
  );

  const extraVisible=catalog.locator(
    "#cat-grid > .collection-card:visible"
  );

  const extraSearch=catalog.locator("#cat-search");

  const chip=key=>catalog.locator(
    `#cat-chips [data-f="${key}"]`
  );

  const visibleIds=()=>extraVisible.evaluateAll(
    nodes=>nodes.map(node=>node.dataset.t).sort()
  );

  async function exactVisible(wanted){

    await expect(extraVisible).toHaveCount(wanted.length);

    await expect.poll(visibleIds).toEqual(
      [...wanted].sort()
    );
  }

  const actual=await extraCards.evaluateAll(nodes=>
    nodes.map(node=>({
      id:node.dataset.t,
      category:node.dataset.cat
    }))
  );

  expect(actual.map(x=>x.id).sort()).toEqual(
    [...sourceIds].sort()
  );

  for(const row of actual){
    expect(expected.get(row.category)).toContain(row.id);
  }

  const actualChips=await catalog.locator(
    "#cat-chips [data-f]"
  ).evaluateAll(nodes=>nodes.map(n=>n.dataset.f));

  expect(actualChips.sort()).toEqual(
    ["all",...expectedCategories].sort()
  );

  console.log("CATALOG_SOURCE_COUNT:",sourceIds.length);
  console.log("FALLBACK_CATEGORY_IDS:",JSON.stringify(
    sourceIds.filter(id=>!Object.hasOwn(tm,id))
  ));

  pass("Exact source catalogue and all eight categories verified");

  for(const key of expectedCategories){

    const wanted=expected.get(key);

    expect(wanted.length).toBeGreaterThan(0);

    await chip(key).click();
    await exactVisible(wanted);

    const caption=(await chip(key).innerText()).trim();

    expect(caption).toContain(categoryLabels[key]);
    expect(caption.endsWith(`(${wanted.length})`)).toBe(true);

    pass(`${key}: exact membership and category count`);

    await extraSearch.fill("zzqvxxqvzzqvxxqv");

    await expect(extraVisible).toHaveCount(0);
    await expect(catalog.locator("#cat-empty")).toBeVisible();

    await expect(
      catalog.locator('[data-act="random"]')
    ).toBeDisabled();

    pass(`${key}: empty search disables random selection`);

    await catalog.locator("#cat-clear").click();

    await expect(extraSearch).toHaveValue("");
    await expect(extraSearch).toBeFocused();
    await exactVisible(wanted);

    await expect(catalog.locator("#cat-empty")).toBeHidden();

    await expect(
      catalog.locator('[data-act="random"]')
    ).toBeEnabled();

    pass(`${key}: clear preserves selected category`);

    await chip("all").click();
    await exactVisible(sourceIds);

    await chip(key).click();
    await exactVisible(wanted);

    pass(`${key}: repeated selection preserves exact identities`);

    console.log("CATEGORY_STATE:",JSON.stringify({
      category:key,
      count:wanted.length,
      ids:await visibleIds()
    }));
  }

  await chip("all").click();
  await exactVisible(sourceIds);

  pass("All categories restore the complete catalogue");

  expect(errors).toEqual([]);

  pass("No JavaScript errors in category matrix");

  console.log("CHECKS:",checks);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("ADDITIONAL_CATEGORIES: PASS");

  expect(checks).toBe(36);
});
