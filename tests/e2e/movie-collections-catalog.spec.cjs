"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-04.01 Movie collections catalog",async({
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

  const search=catalog.locator("#cat-search");

  const target=catalog.locator(
    '#cat-grid > .collection-card[data-t="jhorror"]'
  );

  await search.fill("Японские ужасы");

  await expect(target).toBeVisible();

  expect(await visible.count())
    .toBeLessThan(initial.length);

  pass("Russian title search");

  await expect(catalog.locator("#spot")).toBeHidden();

  pass("Spotlight hidden during search");

  await search.fill("Japanese Horror");

  await expect(target).toBeVisible();

  pass("English title alias search");

  await search.fill("Japanese Horrro");

  await expect(target).toBeVisible();

  pass("Search tolerates a single transposition");

  await search.fill("Италия");

  await expect(catalog.locator(
    '#cat-grid > .collection-card[data-t="itcrime"]'
  )).toBeVisible();

  await expect(catalog.locator(
    '#cat-grid > .collection-card[data-t="itcom"]'
  )).toBeVisible();

  pass("Search by country");

  await search.fill("zzqmovennotfound998877");

  await expect(visible).toHaveCount(0);
  await expect(catalog.locator("#cat-empty"))
    .toBeVisible();

  pass("Empty search result displayed");

  await expect(catalog.locator(
    '[data-act="random"]'
  )).toBeDisabled();

  pass("Random selection disabled with no results");

  await catalog.locator("#cat-clear").click();

  await expect(search).toHaveValue("");
  await expect(visible).toHaveCount(initial.length);
  await expect(catalog.locator("#cat-empty"))
    .toBeHidden();
  await expect(search).toBeFocused();

  pass("Clear restores full catalog and search focus");

  const category=await target.getAttribute("data-cat");

  expect(category).toBeTruthy();

  const categoryIds=await ids(catalog.locator(
    `#cat-grid > .collection-card[data-cat="${category}"]`
  ));

  expect(categoryIds.length).toBeGreaterThan(0);
  expect(categoryIds.length).toBeLessThan(initial.length);

  await catalog.locator(
    `#cat-chips [data-f="${category}"]`
  ).click();

  expect((await ids(visible)).sort())
    .toEqual(categoryIds.sort());

  pass("Category filter shows exact matching identities");

  await search.fill("Japanese Horror");

  await expect(target).toBeVisible();

  const combined=await ids(visible);

  expect(combined.length).toBeGreaterThan(0);

  expect(combined.every(id=>categoryIds.includes(id)))
    .toBe(true);

  pass("Search and category filters combine");

  await search.fill("zzqmovennotfound998877");

  await catalog.locator(
    '#cat-empty [data-act="reset"]'
  ).click();

  await expect(search).toHaveValue("");
  await expect(visible).toHaveCount(initial.length);

  pass("Empty-state reset clears category and search");

  const sort=mode=>catalog.locator(
    `[data-catalog-sort="${mode}"]`
  );

  await sort("title").click();

  await expect(sort("title"))
    .toHaveAttribute("aria-pressed","true");

  const titles=await cards.locator(
    ".kg-catalog-title button"
  ).allTextContents();

  expect(await page.evaluate(titles=>
    titles.every((title,i)=>
      i===0||titles[i-1].localeCompare(title,"ru")<=0
    ),titles
  )).toBe(true);

  pass("Alphabetical catalog sorting");

  for(const mode of ["count","rating"]){
    await sort(mode).click();

    await expect(sort(mode))
      .toHaveAttribute("aria-pressed","true");

    await expect(sort("title"))
      .toHaveAttribute("aria-pressed","false");

    expect((await ids(cards)).sort())
      .toEqual([...initial].sort());

    pass("Catalog sort control "+mode+" preserves identities");
  }

  const layout=mode=>catalog.locator(
    `[data-kg-layout="catalog"][data-mode="${mode}"]`
  );

  await layout("grid").click();

  await expect(catalog.locator("#cat-grid"))
    .toHaveClass("kg-three-columns");

  await expect(layout("grid"))
    .toHaveAttribute("aria-pressed","true");

  expect((await ids(cards)).sort())
    .toEqual([...initial].sort());

  pass("Grid layout preserves collections");

  await layout("list").click();

  await expect(catalog.locator("#cat-grid"))
    .toHaveClass("kg-catalog-list");

  await expect(layout("list"))
    .toHaveAttribute("aria-pressed","true");

  pass("List layout restored");

  await search.fill("Japanese Horror");

  await expect(target).toBeVisible();

  await catalog.locator('[data-act="random"]').click();

  await expect(catalog.locator(
    "#cat-grid > .collection-card.ring-2:visible"
  )).toHaveCount(1);

  pass("Random selection highlights an eligible collection");

  await target.locator(".kg-catalog-title button").click();

  await expect(detail).toBeVisible();

  await expect(detail)
    .toHaveAttribute("data-collection-media","movie");

  await expect(detail.locator("h2").first())
    .toHaveText("Японские ужасы");

  pass("Correct Movie collection opened");

  await detail.locator('button[data-act="back"]').click();

  await expect(catalog).toBeVisible();
  await expect(detail).toBeHidden();

  await expect(search).toHaveValue("Japanese Horror");
  await expect(target).toBeVisible();

  pass("Return preserves catalog search");

  expect(errors,errors.join("\n")).toEqual([]);

  pass("No JavaScript errors");

  expect(checks).toBe(24);

  console.log("CATALOG_COLLECTIONS:",initial.length);
  console.log("TOTAL_CHECKS:",checks);
  console.log("PAGE_ERRORS:",errors.length);
  console.log("RESULT: FT04014_CATALOG_PASS");
});
