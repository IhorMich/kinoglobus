"use strict";

const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-03.10 personal preferences UI", async ({
  page, context
}) => {
  test.setTimeout(120000);

  const errors = [];
  let checks = 0;

  page.on("pageerror",error=>{
    errors.push(error.message);
  });

  function pass(name) {
    checks++;
    console.log("PASS:",name);
  }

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

  const defaults={
    enabled:false,
    genres:[],
    countries:[],
    decades:[]
  };

  const read=()=>page.evaluate(
    ()=>window.KGPersonalPreferences.get()
  );

  async function state(expected) {
    await expect.poll(read).toEqual(expected);
  }

  await state(defaults);

  pass("Default preferences");

  await page.evaluate(async ()=>{
    await window.KGStartDemoSession(
      "","MOVEN Preferences Test"
    );
    await window.KGWaitForProfileWrites();
  });

  const profile=page.locator(
    "[data-profile-name]"
  ).locator("xpath=ancestor::dialog");

  await expect(profile).toBeVisible();

  await profile.locator("[data-profile-edit]").click();

  const hub=page.locator("#kg-profile-settings");

  await expect(hub).toBeVisible();

  pass("Preferences settings opened");

  const toggle=hub.locator(
    "[data-ps-personal-toggle]"
  );

  const reset=hub.locator(
    "[data-ps-personal-reset]"
  );

  const picker=field=>page.locator(
    `[data-profile-settings-page="personal-${field}"]`
  );

  const summary=field=>hub.locator(
    `[data-ps-personal-summary="${field}"]`
  );

  async function open(field) {
    await hub.locator(
      `[data-ps-personal="${field}"]`
    ).click();

    const dialog=picker(field);

    await expect(dialog).toBeVisible();

    return dialog;
  }

  async function save(dialog) {
    await dialog.locator("[data-pp-save]").click();
    await expect(dialog).toHaveCount(0);
  }

  async function cancel(dialog) {
    await dialog.locator("header button").click();
    await expect(dialog).toHaveCount(0);
  }

  await expect(toggle).toHaveAttribute(
    "aria-checked","false"
  );

  await expect(reset).toBeDisabled();

  pass("Initial toggle and reset state");

  await toggle.click();

  await state({...defaults,enabled:true});

  await expect(toggle).toHaveAttribute(
    "aria-checked","true"
  );

  pass("Enable personalization");

  let dialog=await open("genres");

  const genreOptions=dialog.locator("[data-pp-option]");

  expect(await genreOptions.count()).toBeGreaterThan(2);

  const selectedGenres=[];

  for(const name of ["Вестерн","Драма"]){
    const option=genreOptions.filter({
      has:page.getByText(name,{exact:true})
    });

    await expect(option).toHaveCount(1);

    await option.click();

    await expect(option).toHaveAttribute(
      "aria-pressed","true"
    );

    selectedGenres.push(name);
  }

  await expect(
    dialog.locator("[data-pp-count]")
  ).toHaveText(/2\s*\/\s*\d+/);

  pass("Multiple genres selected");

  await state({...defaults,enabled:true});

  pass("Unsaved genres do not change storage");

  await save(dialog);

  let expected=await read();

  expect(expected.genres.slice().sort((a,b)=>a-b))
    .toEqual([18,37]);

  for(const name of selectedGenres){
    await expect(summary("genres")).toContainText(name);
  }

  pass("Genres saved and summary updated");

  dialog=await open("genres");

  await expect(
    dialog.locator('[aria-pressed="true"]')
  ).toHaveCount(2);

  await dialog.locator("[data-pp-reset]").click();

  await expect(
    dialog.locator('[aria-pressed="true"]')
  ).toHaveCount(0);

  await cancel(dialog);

  await state(expected);

  pass("Cancelled genre reset preserves data");

  dialog=await open("countries");

  const search=dialog.locator("[data-pp-search]");

  for(const [query,name] of [
    ["Италия","Италия"],
    ["FR","Франция"]
  ]){
    await search.fill(query);

    const option=dialog.locator("[data-pp-option]")
      .filter({
        has:page.getByText(name,{exact:true})
      });

    await expect(option).toBeVisible();
    await option.click();

    await expect(option).toHaveAttribute(
      "aria-pressed","true"
    );
  }

  await search.fill("");

  await expect(
    dialog.locator('[aria-pressed="true"]')
  ).toHaveCount(2);

  pass("Country search and multiple selection");

  await search.fill("zzzz-no-country");

  await expect(
    dialog.locator("[data-pp-option]:visible")
  ).toHaveCount(0);

  await search.fill("");

  await expect(
    dialog.locator('[aria-pressed="true"]')
  ).toHaveCount(2);

  pass("Empty search preserves selections");

  await save(dialog);

  expected=await read();

  expect(expected.countries.slice().sort())
    .toEqual(["FR","IT"]);

  await expect(summary("countries"))
    .toContainText("Италия");

  await expect(summary("countries"))
    .toContainText("Франция");

  pass("Countries saved and summary updated");

  dialog=await open("decades");

  await expect(
    dialog.locator("[data-pp-option]")
  ).toHaveCount(9);

  for(const name of ["До 1950","1960-е"]){
    const option=dialog.locator("[data-pp-option]")
      .filter({
        has:page.getByText(name,{exact:true})
      });

    await expect(option).toHaveCount(1);
    await option.click();
  }

  await save(dialog);

  expected=await read();

  expect(expected.decades).toEqual([0,1960]);

  expect(expected.genres.slice().sort((a,b)=>a-b))
    .toEqual([18,37]);

  expect(expected.countries.slice().sort())
    .toEqual(["FR","IT"]);

  pass("Combined genre country decade preferences");

  await toggle.click();

  await state({...expected,enabled:false});

  pass("Disable preserves all selections");

  await toggle.click();

  await state(expected);

  pass("Re-enable preserves all selections");

  dialog=await open("countries");

  await expect(
    dialog.locator('[aria-pressed="true"]')
  ).toHaveCount(2);

  await dialog.locator("[data-pp-reset]").click();

  await save(dialog);

  expected={...expected,countries:[]};

  await state(expected);

  await expect(summary("countries"))
    .toHaveText("Не выбраны");

  pass("Category reset preserves other categories");

  await reset.click();

  dialog=picker("reset");

  await expect(dialog).toBeVisible();

  await dialog.locator(
    "[data-personal-cancel]"
  ).click();

  await expect(dialog).toHaveCount(0);

  await state(expected);

  pass("Cancel full reset");

  const restored=await context.newPage();

  restored.on("pageerror",error=>{
    errors.push(error.message);
  });

  const restoredResponse=await restored.goto("/",{
    waitUntil:"domcontentloaded"
  });

  expect(restoredResponse.status()).toBe(200);

  await expect(
    restored.locator("#kg-launch-splash")
  ).toHaveCount(0,{timeout:15000});

  await expect.poll(()=>restored.evaluate(
    ()=>window.KGPersonalPreferences.get()
  )).toEqual(expected);

  pass("Preferences survive fresh page");

  await restored.close();

  await page.evaluate(()=>{
    localStorage.setItem(
      "ft0310-unrelated-control","preserve"
    );
  });

  await reset.click();

  dialog=picker("reset");

  await dialog.locator(
    "[data-personal-confirm]"
  ).click();

  await expect(dialog).toHaveCount(0);

  await state(defaults);

  await expect(toggle).toHaveAttribute(
    "aria-checked","false"
  );

  await expect(reset).toBeDisabled();

  for(const field of [
    "genres","countries","decades"
  ]){
    await expect(summary(field))
      .toHaveText("Не выбраны");
  }

  pass("Confirmed full reset");

  expect(await page.evaluate(
    ()=>localStorage.getItem(
      "ft0310-unrelated-control"
    )
  )).toBe("preserve");

  pass("Unrelated storage preserved");

  expect(errors,errors.join("\n")).toEqual([]);

  pass("No JavaScript errors");

  console.log("PAGE_ERRORS:",errors.length);
  console.log("TOTAL_CHECKS:",checks);
  console.log("RESULT: FT03104_UI_PASS");
});
