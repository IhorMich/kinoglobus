"use strict";

const {
  test,
  expect
} = require("../helpers/playwright-fixture.cjs");

const {
  installHttpMock
} = require("../helpers/playwright-http-mock.cjs");

const {
  API_KEY
} = require("../helpers/tmdb-http-mock.cjs");

test("SETTINGS-01 settings page and persistent preferences", async ({
  page,
  context
}) => {
  test.setTimeout(120000);

  const errors = [];

  page.on("pageerror", error => {
    errors.push(error.message);
  });

  await installHttpMock(context);

  await context.addInitScript(key => {
    if (location.origin === "http://127.0.0.1:4173") {
      localStorage.setItem("tmdbKey", JSON.stringify(key));
    }
  }, API_KEY);

  const response = await page.goto("/", {
    waitUntil: "domcontentloaded"
  });

  expect(response).not.toBeNull();
  expect(response.status()).toBe(200);

  await expect(
    page.locator("#kg-launch-splash")
  ).toHaveCount(0, { timeout: 15000 });

  const opener = page.locator(
    '[data-path="nastrojki"]'
  ).filter({ visible: true });

  const dialog = page.locator("#settings");
  const close = dialog.locator("[data-kgs-close]");

  await expect(dialog).not.toBeVisible();
  await expect(opener).toBeVisible();
  await opener.click();

  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute(
    "open", ""
  );

  await expect(
    dialog.locator("#kgs-title")
  ).toBeVisible();

  console.log("PASS Settings opening");

  const controls = [
    "#kgs-language",
    "#kgs-film-language",
    "#kgs-watch-region",
    "#kgs-trailer-subtitles",
    "#kgs-token",
    "#kgs-volume",
    "[data-kgs-save]",
    "[data-kgs-check]"
  ];

  for (const selector of controls) {
    const control = dialog.locator(selector);

    await expect(control).toHaveCount(1);
    await expect(control).toBeVisible();
    await expect(control).toBeEnabled();

    console.log("PASS Control:", selector);
  }

  const themes = [
    "midnight",
    "steel",
    "cinematic",
    "oled",
    "golden-age",
    "cinema-amber"
  ];

  const themeButtons = dialog.locator(
    "[data-kgs-theme]"
  );

  await expect(themeButtons).toHaveCount(6);

  const initialTheme = await page.evaluate(
    () => document.documentElement.dataset.kgTheme
  );

  expect(themes).toContain(initialTheme);

  for (const theme of themes) {
    const button = dialog.locator(
      `[data-kgs-theme="${theme}"]`
    );

    await expect(button).toBeVisible();
    await button.click();

    await expect(
      page.locator("html")
    ).toHaveAttribute("data-kg-theme", theme);

    await expect(button).toHaveAttribute(
      "aria-pressed", "true"
    );

    await expect(
      dialog.locator(
        '[data-kgs-theme][aria-pressed="true"]'
      )
    ).toHaveCount(1);

    await expect(
      button.locator("[data-kgs-theme-current]")
    ).toBeVisible();

    console.log("PASS Theme:", theme);
  }

  const subtitles = dialog.locator(
    "#kgs-trailer-subtitles"
  );

  const initialSubtitles = await subtitles.inputValue();

  const selectedSubtitles =
    initialSubtitles === "en" ? "ru" : "en";

  await subtitles.selectOption(selectedSubtitles);

  await expect(subtitles).toHaveValue(
    selectedSubtitles
  );

  await expect.poll(async () => {
    return page.evaluate(() => {
      return JSON.parse(
        localStorage.getItem("kgTrailerSubtitles") || "null"
      );
    });
  }).toBe(selectedSubtitles);

  console.log("PASS Subtitles preference saved");

  const geometry = await dialog.evaluate(node => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    dialogWidth: node.clientWidth,
    dialogScrollWidth: node.scrollWidth,
    scrollAreas: Array.from(
      node.querySelectorAll(".kgs-scroll"),
      area => ({
        width: area.clientWidth,
        scrollWidth: area.scrollWidth
      })
    )
  }));

  console.log("GEOMETRY:", JSON.stringify(geometry));

  expect(geometry.document).toBeLessThanOrEqual(
    geometry.viewport + 2
  );

  expect(geometry.body).toBeLessThanOrEqual(
    geometry.viewport + 2
  );

  expect(geometry.dialogScrollWidth).toBeLessThanOrEqual(
    geometry.dialogWidth + 2
  );

  for (const area of geometry.scrollAreas) {
    expect(area.scrollWidth).toBeLessThanOrEqual(
      area.width + 2
    );
  }

  await close.click();
  await expect(dialog).not.toBeVisible();

  await opener.click();
  await expect(dialog).toBeVisible();

  await expect(
    dialog.locator('[data-kgs-theme="cinema-amber"]')
  ).toHaveAttribute("aria-pressed", "true");

  await expect(subtitles).toHaveValue(
    selectedSubtitles
  );

  console.log("PASS Settings reopening");

  await close.click();

  // A fresh page verifies persisted settings without
  // interrupting active requests in the existing page.
  const restored = await context.newPage();

  restored.on("pageerror", error => {
    errors.push(error.message);
  });

  const restoredResponse = await restored.goto("/", {
    waitUntil: "domcontentloaded"
  });

  expect(restoredResponse).not.toBeNull();
  expect(restoredResponse.status()).toBe(200);

  await expect(
    restored.locator("#kg-launch-splash")
  ).toHaveCount(0, { timeout: 15000 });

  await expect(
    restored.locator("html")
  ).toHaveAttribute("data-kg-theme", "cinema-amber");

  await restored.locator(
    '[data-path="nastrojki"]'
  ).filter({ visible: true }).click();

  const restoredDialog = restored.locator("#settings");

  await expect(restoredDialog).toBeVisible();

  await expect(
    restoredDialog.locator(
      '[data-kgs-theme="cinema-amber"]'
    )
  ).toHaveAttribute("aria-pressed", "true");

  await expect(
    restoredDialog.locator("#kgs-trailer-subtitles")
  ).toHaveValue(selectedSubtitles);

  console.log("PASS Preferences restored on fresh page");

  await restoredDialog.locator(
    `[data-kgs-theme="${initialTheme}"]`
  ).click();

  await restoredDialog.locator(
    "#kgs-trailer-subtitles"
  ).selectOption(initialSubtitles);

  await restoredDialog.locator(
    "[data-kgs-close]"
  ).click();

  await expect(restoredDialog).not.toBeVisible();

  expect(errors, errors.join("\n")).toEqual([]);

  console.log("PAGE_ERRORS:", errors.length);
  console.log("THEMES_CHECKED: 6/6");
  console.log("CONTROLS_CHECKED: 8/8");
  console.log("SETTINGS-01: PASS");
});
