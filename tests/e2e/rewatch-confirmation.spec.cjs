const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
  require("../helpers/playwright-http-mock.cjs");

test("FT-01.10.5 Real repeat viewing", async ({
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
        "ftRealRewatchInitialized"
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
        "ftRealRewatchInitialized", "1"
      );

    }, {origin: LOCAL_ORIGIN, film, other}
  );

  await page.goto("/", {
    waitUntil: "domcontentloaded"
  });

  await page.waitForFunction(() =>
    typeof window.KGConfirmFilmRewatch === "function" &&
    typeof window.KGRewatchStorage?.list === "function" &&
    typeof window.KGViewingNote?.open === "function"
  );

  // FT-06.13.5.2: application UI readiness before opening a dialog.
  await expect(page.locator("#kg-launch-splash"))
    .toHaveCount(0, {timeout: 15000});

  await expect(page.locator("html"))
    .not.toHaveClass(
      /(?:^|\s)kg-launch-pending(?:\s|$)/,
      {timeout: 15000}
    );

  console.log("FT061352_LAUNCH_READY: PASS");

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

  const before = await state();

  expect(before.bookmarks.map(Number))
    .toContain(film.id);

  expect(before.sessions).toEqual([]);

  expect(await page.evaluate(
    id => window.KGIsFilmWatched(id),
    film.id
  )).toBe(true);

  pass("Previously watched film is bookmarked");

  expect(await open()).toBe(true);

  await expect(sheet).toBeVisible();

  pass("Real repeat viewing form opened");

  expect(await state()).toEqual(before);

  pass("Opening form does not modify storage");

  expect(await open()).toBe(false);

  await expect(sheet).toHaveCount(1);

  pass("Duplicate form opening prevented");

  await sheet.locator(".kg-vn-close").click();

  await expect(sheet).toHaveCount(0);

  expect(await state()).toEqual(before);

  pass("Cancellation preserves all existing data");

  expect(await open()).toBe(true);

  await expect(sheet).toBeVisible();

  await sheet.locator(
    '[data-date-preset="today"]'
  ).click();

  await sheet.locator(
    'button[type="submit"]'
  ).click();

  await expect(sheet).toHaveCount(0);

  const first = await state();

  expect(first.sessions).toHaveLength(1);

  expect(first.sessions[0].filmId)
    .toBe(film.id);

  expect(first.sessions[0].note.rewatch)
    .toBe(true);

  pass("Confirmed repeat creates independent session");

  expect(first.bookmarks.map(Number))
    .not.toContain(film.id);

  pass("Completed repeat removes bookmark");

  expect(first.details[String(film.id)])
    .toBeUndefined();

  pass("Completed bookmark metadata removed");

  expect(first.bookmarks.map(Number))
    .toContain(other.id);

  expect(first.details[String(other.id)])
    .toEqual(before.details[String(other.id)]);

  pass("Unrelated bookmark preserved");

  expect(first.diary).toEqual(before.diary);

  pass("Original diary record preserved");

  for (const key of [
    "watched", "seen", "visited", "lastCC"
  ]) {
    expect(first[key]).toEqual(before[key]);
  }

  pass("Unique film and country statistics unchanged");

  await page.evaluate(async film => {
    await kgToggleBookmark(film.id, film);
  }, film);

  expect((await state()).bookmarks.map(Number))
    .toContain(film.id);

  pass("Film can be bookmarked for another repeat");

  expect(await open()).toBe(true);

  await expect(sheet).toBeVisible();

  await sheet.locator(
    '[data-date-preset="today"]'
  ).click();

  await sheet.locator(
    'button[type="submit"]'
  ).click();

  await expect(sheet).toHaveCount(0);

  const second = await state();

  expect(second.sessions).toHaveLength(2);

  expect(second.sessions[0])
    .toEqual(first.sessions[0]);

  expect(second.sessions[1].sessionId)
    .not.toBe(first.sessions[0].sessionId);

  pass("Another repeat preserves previous session");

  expect(second.bookmarks.map(Number))
    .not.toContain(film.id);

  expect(second.diary).toEqual(before.diary);

  for (const key of [
    "watched", "seen", "visited", "lastCC"
  ]) {
    expect(second[key]).toEqual(before[key]);
  }

  pass("Second repeat preserves original watch state");

  await page.reload({
    waitUntil: "domcontentloaded"
  });

  await page.waitForFunction(() =>
    typeof window.KGRewatchStorage?.list === "function"
  );

  expect(await state()).toEqual(second);

  pass("Repeat sessions survive application reload");

  expect(errors).toEqual([]);

  pass("No JavaScript errors");

  console.log("REAL_REWATCH_CHECKS:", checks);
  console.log("PAGE_ERRORS:", errors.length);

  expect(checks).toBe(17);

  console.log("FT01105417: PASS");
});
