"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-03.11 viewing preferences UI",async({
  page,context
})=>{
  test.setTimeout(120000);

  const errors=[];
  let checks=0;

  const scopes=[
    "recommendations",
    "collections",
    "roulette"
  ];

  const keys=[
    "kgHideWatchedRecommendations",
    "kgHideWatchedCollections",
    "kgHideWatchedRoulette"
  ];

  function pass(label){
    checks++;
    console.log("PASS:",label);
  }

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

  const read=target=>target.evaluate(
    scopes=>scopes.map(
      scope=>window.KGViewingPreferences.get(scope)
    ),
    scopes
  );

  const stored=target=>target.evaluate(
    keys=>keys.map(
      key=>localStorage.getItem(key)
    ),
    keys
  );

  const defaults=[false,false,false];

  await expect.poll(
    ()=>read(page)
  ).toEqual(defaults);

  pass("All viewing preferences disabled by default");

  async function openSettings(target){
    await target.evaluate(async()=>{
      await window.KGStartDemoSession(
        "","MOVEN Viewing Preferences Test"
      );
      await window.KGWaitForProfileWrites();
    });

    const profile=target.locator(
      "[data-profile-name]"
    ).locator("xpath=ancestor::dialog");

    await expect(profile).toBeVisible();

    await profile.locator(
      "[data-profile-edit]"
    ).click();

    const hub=target.locator(
      "#kg-profile-settings"
    );

    await expect(hub).toBeVisible();

    return hub;
  }

  let hub=await openSettings(page);

  pass("Profile settings opened");

  const button=(hub,scope)=>hub.locator(
    `[data-ps-viewing="${scope}"]`
  );

  async function verify(target,hub,expected){
    await expect.poll(
      ()=>read(target)
    ).toEqual(expected);

    for(let i=0;i<scopes.length;i++){
      await expect(
        button(hub,scopes[i])
      ).toHaveAttribute(
        "aria-checked",String(expected[i])
      );
    }
  }

  await expect(
    hub.locator("[data-ps-viewing]")
  ).toHaveCount(3);

  for(const scope of scopes){
    const toggle=button(hub,scope);

    await expect(toggle).toHaveAttribute(
      "role","switch"
    );

    await expect(toggle).toBeEnabled();

    await expect(toggle).toHaveAttribute(
      "aria-checked","false"
    );
  }

  pass("All three switches accessible and disabled");

  await page.evaluate(()=>{
    window.__ft03117Events=[];

    window.addEventListener(
      "kg:viewing-preferences-changed",
      event=>{
        window.__ft03117Events.push({
          scope:event.detail.scope,
          enabled:event.detail.enabled
        });
      }
    );

    localStorage.setItem(
      "ft03117-unrelated-control","preserve"
    );
  });

  const events=target=>target.evaluate(
    ()=>window.__ft03117Events
  );

  const unrelated=target=>target.evaluate(()=>{
    return {
      personal:window.KGPersonalPreferences.get(),
      watched:localStorage.getItem("watched"),
      tvWatched:localStorage.getItem(
        "kgSeries.watched"
      ),
      sentinel:localStorage.getItem(
        "ft03117-unrelated-control"
      )
    };
  });

  const originalUnrelated=await unrelated(page);

  let expected=[...defaults];

  const combinations=new Set([
    expected.map(Number).join("")
  ]);

  const expectedEvents=[];

  // Gray-code sequence:
  // 000 -> 100 -> 110 -> 010 ->
  // 011 -> 111 -> 101 -> 001 -> 000

  for(const index of [0,1,0,2,0,1,0,2]){
    const scope=scopes[index];

    const before=await stored(page);

    expected[index]=!expected[index];

    expectedEvents.push({
      scope,
      enabled:expected[index]
    });

    const toggle=button(hub,scope);

    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();

    await verify(page,hub,expected);

    const after=await stored(page);

    expect(after[index]).toBe(
      String(expected[index])
    );

    for(let i=0;i<scopes.length;i++){
      if(i!==index){
        expect(after[i]).toBe(before[i]);
      }
    }

    expect(await events(page)).toEqual(
      expectedEvents
    );

    expect(await unrelated(page)).toEqual(
      originalUnrelated
    );

    const combination=
      expected.map(Number).join("");

    combinations.add(combination);

    pass(
      "Independent real switch click "+
      scope+" -> "+expected[index]+
      " state="+combination
    );
  }

  expect([...combinations].sort()).toEqual([
    "000","001","010","011",
    "100","101","110","111"
  ]);

  pass("All eight switch combinations verified");

  expect(await events(page)).toHaveLength(8);

  pass("Exactly one correct event per click");

  // Save a mixed state before reloading.

  await button(hub,"recommendations").click();
  await button(hub,"roulette").click();

  expected=[true,false,true];

  await verify(page,hub,expected);

  expect(await stored(page)).toEqual([
    "true","false","true"
  ]);

  pass("Mixed state saved through real buttons");

  await hub.locator("[data-ps-back]").click();

  await expect(hub).toBeHidden();

  pass("Settings back button works");

  await page.reload({
    waitUntil:"domcontentloaded"
  });

  await expect(
    page.locator("#kg-launch-splash")
  ).toHaveCount(0,{timeout:15000});

  await expect.poll(
    ()=>read(page)
  ).toEqual(expected);

  expect(await stored(page)).toEqual([
    "true","false","true"
  ]);

  pass("Mixed viewing state survives reload");

  hub=await openSettings(page);

  await verify(page,hub,expected);

  pass("Reopened switches restore correct state");

  await button(hub,"collections").click();

  expected=[true,true,true];

  await verify(page,hub,expected);

  pass("Switches remain functional after reload");

  for(const scope of scopes){
    await button(hub,scope).click();
  }

  await verify(page,hub,defaults);

  expect(await stored(page)).toEqual([
    "false","false","false"
  ]);

  pass("All switches can be disabled again");

  expect(await page.evaluate(
    ()=>localStorage.getItem(
      "ft03117-unrelated-control"
    )
  )).toBe("preserve");

  pass("Unrelated storage preserved");

  expect(errors,errors.join("\n")).toEqual([]);

  pass("No JavaScript errors");

  expect(checks).toBe(21);

  console.log("COMBINATIONS:",combinations.size);
  console.log("TOTAL_CHECKS:",checks);
  console.log("PAGE_ERRORS:",errors.length);
  console.log("RESULT: FT031172_UI_PASS");
});
