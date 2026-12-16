const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
  require("../helpers/playwright-http-mock.cjs");

test("FT-01.10.5 Real repeat viewing drafts", async ({
  page, context
}) => {
  test.setTimeout(90000);

  const errors = [];
  let checks = 0;

  page.on("pageerror", error => {
    errors.push(error.message);
  });

  function pass(message) {
    checks++;
    console.log("PASS:", message);
  }

  await installHttpMock(context);

  const film = {
    id: 990031,
    adult: false,
    title: "Repeat viewing fixture",
    original_title: "Repeat viewing fixture",
    year: 2020,
    release_date: "2020-01-01",
    cc: "ES",
    _cc: "ES",
    countries: ["ES"],
    origin_country: ["ES"],
    productionCountries: ["ES"],
    production_countries: [
      {iso_3166_1: "ES", name: "Spain"}
    ],
    overview: "Repeat viewing test",
    vote_average: 8,
    vote_count: 1000,
    watchedAt: "2024-01-01T12:00:00.000Z"
  };

  const other = {
    ...film,
    id: 990032,
    title: "Unrelated bookmark"
  };

  await page.addInitScript(
    ({origin, film, other}) => {
      if (location.origin !== origin) return;

      if (localStorage.getItem(
        "ftRealRewatchDraftInitialized"
      )) return;

      const initial = {
        tmdbKey: "moven-test-key",
        watched: [film],
        seen: [film.id],
        visited: {ES: 1},
        lastCC: "ES",

        kgBookmarks: [film.id, other.id],

        kgBookmarkFilms: {
          [film.id]: {
            ...film,
            savedAt: "2026-01-01T12:00:00.000Z"
          },
          [other.id]: {
            ...other,
            savedAt: "2026-01-01T12:00:00.000Z"
          }
        },

        kgCinemaDiaryNotes: {
          [film.id]: {
            date: "2024-01-01",
            rating: 4,
            text: "Original viewing",
            diary: true,
            film
          }
        },

        kgCinemaDiaryDrafts: {}
      };

      for (const [key, value] of
        Object.entries(initial)) {
        localStorage.setItem(
          key, JSON.stringify(value)
        );
      }

      localStorage.setItem(
        "ftRealRewatchDraftInitialized", "1"
      );

    }, {origin: LOCAL_ORIGIN, film, other}
  );

  await page.goto("/", {
    waitUntil: "domcontentloaded"
  });
  await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

  await page.waitForFunction(() =>
    typeof window.KGConfirmFilmRewatch === "function" &&
    typeof window.KGRewatchStorage?.list === "function" &&
    typeof window.KGViewingNote?.open === "function"
  );

  pass("Real confirmation handler available");

  const state = () => page.evaluate(id => {
    const read = (key, fallback) =>
      JSON.parse(
        localStorage.getItem(key) ??
        JSON.stringify(fallback)
      );

    return {
      watched: read("watched", []),
      seen: read("seen", []),
      visited: read("visited", {}),
      lastCC: read("lastCC", ""),
      bookmarks: read("kgBookmarks", []),
      details: read("kgBookmarkFilms", {}),
      diary: read("kgCinemaDiaryNotes", {}),
      sessions: window.KGRewatchStorage.list(id)
    };
  }, film.id);

  const sheet = page.locator(
    "dialog[open]:has(#kg-vn-title)"
  );

  const open = () => page.evaluate(
    film => window.KGConfirmFilmRewatch(film),
    film
  );


  const draftState = () => page.evaluate(
    id => window.KGRewatchStorage.getDraft(id),
    film.id
  );

  const originalDrafts = () => page.evaluate(() =>
    localStorage.getItem("kgCinemaDiaryDrafts")
  );

  const before = await state();
  const originalDraftsBefore = await originalDrafts();

  expect(await draftState()).toBeNull();
  expect(before.sessions).toEqual([]);

  pass("Initial repeat draft is empty");

  expect(await open()).toBe(true);
  await expect(sheet).toBeVisible();

  await expect(
    sheet.locator("[data-draft]")
  ).toHaveCount(1);

  pass("Real form exposes draft action");

  await sheet.locator(
    '[data-date-preset="today"]'
  ).click();

  await sheet.locator(
    ".kg-vn-extra summary"
  ).click();

  await sheet.locator("[data-draft]").click();

  await expect.poll(draftState).not.toBeNull();

  const saved = await draftState();

  expect(saved.rewatch).toBe(true);

  pass("Real draft saved to independent storage");

  expect(await state()).toEqual(before);

  pass("Saving draft does not complete viewing");

  expect(await originalDrafts())
    .toBe(originalDraftsBefore);

  pass("Original diary drafts unchanged");

  if (await sheet.count()) {
    await sheet.locator(".kg-vn-close").click();
  }

  await expect(sheet).toHaveCount(0);

  expect(await draftState()).toEqual(saved);

  pass("Closing form preserves draft");

  expect(await open()).toBe(true);
  await expect(sheet).toBeVisible();

  expect(await draftState()).toEqual(saved);

  pass("Reopening preserves saved draft");

  await sheet.locator(".kg-vn-close").click();

  await expect(sheet).toHaveCount(0);

  await page.reload({
    waitUntil: "domcontentloaded"
  });
  await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

  await page.waitForFunction(() =>
    typeof window.KGConfirmFilmRewatch === "function" &&
    typeof window.KGRewatchStorage?.getDraft === "function"
  );

  expect(await draftState()).toEqual(saved);

  pass("Draft survives application reload");

  expect(await state()).toEqual(before);

  pass("Reload preserves original watch and bookmark state");

  expect(await open()).toBe(true);

  await expect(sheet).toBeVisible();

  await sheet.locator(
    '[data-date-preset="today"]'
  ).click();

  await sheet.locator(
    'button[type="submit"]'
  ).click();

  await expect(sheet).toHaveCount(0);

  const completed = await state();

  expect(completed.sessions).toHaveLength(1);
  expect(completed.sessions[0].note.rewatch)
    .toBe(true);

  pass("Confirmed repeat creates exactly one session");

  expect(await draftState()).toBeNull();

  pass("Completed repeat removes its draft");

  expect(completed.bookmarks.map(Number))
    .not.toContain(film.id);

  expect(completed.details[String(film.id)])
    .toBeUndefined();

  pass("Completed repeat removes its bookmark");

  expect(completed.bookmarks.map(Number))
    .toContain(other.id);

  expect(completed.details[String(other.id)])
    .toEqual(before.details[String(other.id)]);

  pass("Unrelated bookmark preserved");

  for (const key of [
    "watched", "seen", "visited", "lastCC", "diary"
  ]) {
    expect(completed[key]).toEqual(before[key]);
  }

  expect(await originalDrafts())
    .toBe(originalDraftsBefore);

  pass("Original viewing records remain unchanged");

  await page.reload({
    waitUntil: "domcontentloaded"
  });
  await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

  await page.waitForFunction(() =>
    typeof window.KGRewatchStorage?.getDraft === "function"
  );

  expect(await draftState()).toBeNull();
  expect(await state()).toEqual(completed);

  pass("Completed state survives reload");

  expect(errors).toEqual([]);

  pass("No JavaScript errors");

  console.log("REAL_REWATCH_DRAFT_CHECKS:", checks);
  console.log("PAGE_ERRORS:", errors.length);

  expect(checks).toBe(17);

  console.log("FT011054184: PASS");
});
