const { test, expect } = require("../helpers/playwright-fixture.cjs");
const { installHttpMock } = require("../helpers/playwright-http-mock.cjs");
const { API_KEY } = require("../helpers/tmdb-http-mock.cjs");

test("PROFILE-01 local profile lifecycle", async ({ page, context }) => {
  test.setTimeout(120000);

  const errors = [];

  page.on("pageerror", error => errors.push(error.message));

  await installHttpMock(context);

  await page.addInitScript(key => {
    if (location.origin === "http://127.0.0.1:4173") {
      localStorage.setItem("tmdbKey", JSON.stringify(key));
    }
  }, API_KEY);

  const response = await page.goto("/", {
    waitUntil: "domcontentloaded"
  });
  await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

  expect(response.status()).toBe(200);

  const accountButton = page.locator("#kg-account-open");

  await expect(accountButton).toBeVisible({
    timeout: 30000
  });

  await accountButton.click();

  const account = page.locator("#kg-account-dialog");

  await expect(account).toBeVisible();

  console.log("PASS Account entry");

  await account.locator("[data-kga-close]").click();

  await expect(account).not.toBeVisible();

  const name = "MOVEN Test Profile";

  await page.evaluate(async name => {
    await window.KGStartDemoSession("", name);
    await window.KGWaitForProfileWrites();
  }, name);

  const profileName = page.locator("[data-profile-name]");

  await expect(profileName).toBeVisible();
  await expect(profileName).toHaveText(name);

  const profile = profileName.locator("xpath=ancestor::dialog");

  await expect(profile).toBeVisible();

  for (const selector of [
    "[data-profile-avatar]",
    "[data-profile-edit]",
    "[data-profile-back]"
  ]) {
    await expect(profile.locator(selector)).toBeVisible();
  }

  console.log("PASS Profile identity and controls");

  const saved = await page.evaluate(async () => {
    const value = await window.KGProfileStorage.readStrict();

    return {
      name: value.name,
      registrationName: value.registrationName,
      joinedAt: value.joinedAt
    };
  });

  expect(saved.name).toBe(name);
  expect(saved.registrationName).toBe(name);
  expect(saved.joinedAt).toBeGreaterThan(0);

  console.log("PASS IndexedDB profile persistence");

  await profile.locator("[data-profile-back]").click();

  await expect(profile).not.toBeVisible();

  const reopened = await page.evaluate(() => {
    return window.KGOpenDemoProfile();
  });

  expect(reopened).toBe(true);

  await expect(profile).toBeVisible();
  await expect(profileName).toHaveText(name);

  console.log("PASS Profile reopening");

  const layout = await profile.evaluate(element => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    profileWidth: element.getBoundingClientRect().width,
    profileScrollWidth: element.scrollWidth,
    profileClientWidth: element.clientWidth
  }));

  console.log("LAYOUT:", JSON.stringify(layout));

  expect(layout.document).toBeLessThanOrEqual(layout.viewport + 2);
  expect(layout.body).toBeLessThanOrEqual(layout.viewport + 2);
  expect(layout.profileWidth).toBeLessThanOrEqual(layout.viewport + 2);
  expect(layout.profileScrollWidth).toBeLessThanOrEqual(
    layout.profileClientWidth + 2
  );

  await profile.locator("[data-profile-back]").click();

  await expect(profile).not.toBeVisible();

  expect(errors, errors.join("\n")).toEqual([]);

  console.log("PAGE_ERRORS:", errors.length);
  console.log("PROFILE-01: PASS");
});
