const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

test("FT-01.10.5 Catalog film actions", async ({page, context}) => {
    test.setTimeout(180000);

    const errors = [];
    let checks = 0;

    page.on("pageerror", error => errors.push(error.message));

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    const spain = {
        id: 990001,
        adult: false,
        title: "FT01 Spain watched fixture",
        original_title: "FT01 Spain watched fixture",
        cc: "ES",
        countries: ["ES"],
        productionCountries: ["ES"],
        year: 2020,
        release_date: "2020-01-01",
        overview: "Spain fixture",
        score: 7.5,
        watchedAt: "2026-01-02T12:00:00.000Z"
    };

    const france = {
        ...spain,
        id: 990002,
        title: "FT01 France watched fixture",
        original_title: "FT01 France watched fixture",
        cc: "FR",
        countries: ["FR"],
        productionCountries: ["FR"],
        overview: "France fixture",
        watchedAt: "2026-01-01T12:00:00.000Z"
    };

    await installHttpMock(context);

    await page.addInitScript(({origin, spain, france}) => {
        if (location.origin !== origin) return;

        const data = {
            tmdbKey: "moven-test-key",
            watched: [spain, france],
            seen: [spain.id, france.id],
            visited: {ES: 1, FR: 1},
            lastCC: "ES",
            kgBookmarks: [],
            kgBookmarkFilms: {}
        };

        for (const [key, value] of Object.entries(data)) {
            localStorage.setItem(key, JSON.stringify(value));
        }
    }, {origin: LOCAL_ORIGIN, spain, france});

    const read = key => page.evaluate(
        key => JSON.parse(localStorage.getItem(key)),
        key
    );

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

    const journey = page.locator("#journey");
    const root = journey.locator("#kg-country-app");

    await page.locator(
        'body > nav.kg-bottom-nav [data-view="journey"]'
    ).click();

    await expect(journey).toBeVisible();

    await root.locator(
        '[data-open-catalog="all"]:visible'
    ).first().click();

    await expect(root).toHaveAttribute("data-page", "catalog");

    const es = root.locator('[data-catalog-country="ES"]');
    const fr = root.locator('[data-catalog-country="FR"]');

    const preview = es.locator('[data-open-saved="990001"]');
    const bookmark = es.locator('[data-kg-bookmark="990001"]');
    const unwatch = es.locator('[data-catalog-unwatch="990001"]');

    const confirmation = page.locator("dialog.kg-confirm-dialog[open]");

    const planned = root.locator(".kgc-catalog-stats > div")
        .filter({hasText: "В планах"}).locator("b");

    const sessions = root.locator(".kgc-catalog-stats > div")
        .filter({hasText: "Сеансы"}).locator("b");

    const progress = root.locator(".kgc-catalog-progress");

    await expect(preview).toContainText(spain.title);
    await preview.click();

    const filmDialog = page.locator("dialog.kg-film-dialog[open]");

    await expect(filmDialog).toBeVisible();
    await expect(filmDialog.locator(
        '[data-selected-film="990001"]'
    )).toBeVisible();

    pass("Correct film details opened");

    await filmDialog.locator("[data-kg-film-back]").click();
    await expect(filmDialog).toHaveCount(0);
    await expect(root).toHaveAttribute("data-page", "catalog");
    await expect(preview).toBeFocused();

    pass("Film back restores catalog and focus");

    await expect(bookmark).toHaveAttribute("aria-pressed", "false");
    expect(await read("kgBookmarks")).toEqual([]);
    await expect(planned).toHaveText("0");

    pass("Initial bookmark state");

    await bookmark.click();
    await expect(bookmark).toBeEnabled();

    pass("Bookmark action completed");

    await expect.poll(() => read("kgBookmarks"))
        .toEqual([spain.id]);

    pass("Correct bookmark ID persisted");

    const saved = await read("kgBookmarkFilms");

    expect(saved[spain.id]).toMatchObject({
        id: spain.id,
        title: spain.title,
        cc: "ES",
        year: "2020"
    });

    expect(Number.isFinite(Date.parse(saved[spain.id].savedAt)))
        .toBe(true);

    pass("Bookmark metadata persisted");

    await expect(bookmark).toHaveAttribute("aria-pressed", "true");

    pass("Bookmark button state updated");

    // Soft assertion allows remaining actions to run even if
    // the catalog summary contains a confirmed defect.
    await expect.soft(planned).toHaveText("1", {timeout: 3000});

    if ((await planned.textContent()).trim() === "1") {
        pass("Planned counter updated after bookmark");
    } else {
        console.log("FAIL: Planned counter did not update");
    }

    await bookmark.click();
    await expect(confirmation).toBeVisible();
    await expect(confirmation).toContainText("Убрать из закладок?");
    await expect(confirmation).toContainText(spain.title);

    pass("Correct bookmark removal confirmation");

    await confirmation.locator("[data-removal-cancel]").click();
    await expect(confirmation).toHaveCount(0);
    await expect(bookmark).toBeEnabled();
    await expect(bookmark).toHaveAttribute("aria-pressed", "true");

    expect(await read("kgBookmarks")).toEqual([spain.id]);
    expect(await read("kgBookmarkFilms")).toEqual(saved);

    pass("Bookmark removal cancellation preserves data");

    await bookmark.click();
    await confirmation.locator("[data-removal-confirm]").click();
    await expect(confirmation).toHaveCount(0);
    await expect(bookmark).toHaveAttribute("aria-pressed", "false");

    await expect.poll(() => read("kgBookmarks")).toEqual([]);

    pass("Confirmed bookmark removal");

    expect(await read("kgBookmarkFilms")).toEqual({});
    await expect(planned).toHaveText("0");

    pass("Bookmark metadata removed");

    await expect(sessions).toHaveText("2");
    await expect(progress).toHaveAttribute("aria-valuenow", "2");

    const keys = ["watched", "seen", "visited", "lastCC"];

    const before = {};

    for (const key of keys) {
        before[key] = await read(key);
    }

    await unwatch.click();

    await expect(confirmation).toBeVisible();
    await expect(confirmation).toContainText("Снять отметку");
    await expect(confirmation).toContainText(spain.title);

    pass("Correct watched removal confirmation");

    await confirmation.locator("[data-removal-cancel]").click();
    await expect(confirmation).toHaveCount(0);
    await expect(unwatch).toBeEnabled();

    for (const key of keys) {
        expect(await read(key)).toEqual(before[key]);
    }

    await expect(sessions).toHaveText("2");

    pass("Watched removal cancellation preserves data");

    await unwatch.click();
    await confirmation.locator("[data-removal-confirm]").click();

    await expect(confirmation).toHaveCount(0);
    await expect(unwatch).toHaveCount(0);

    pass("Confirmed watched removal");

    await expect.poll(async () =>
        (await read("watched")).map(film => film.id)
    ).toEqual([france.id]);

    pass("Watched storage updated");

    expect(await read("seen")).toEqual([france.id]);

    pass("Seen storage updated");

    expect(await read("visited")).toEqual({FR: 1});

    pass("Visited country storage updated");

    expect(await read("lastCC")).toBe("FR");

    pass("Last country updated");

    await expect(sessions).toHaveText("1");
    await expect(progress).toHaveAttribute("aria-valuenow", "1");
    await expect(es).toContainText("Не исследована");
    await expect(preview).toHaveCount(0);
    await expect(bookmark).toHaveCount(0);

    pass("Catalog statistics and country card recalculated");

    await expect(fr.locator(
        '[data-open-saved="990002"]'
    )).toContainText(france.title);

    expect(await read("watched")).toEqual(
        before.watched.filter(film => film.id === france.id)
    );

    pass("Unrelated film preserved");

    expect(errors).toEqual([]);

    pass("No JavaScript errors");

    console.log("CATALOG_FILM_ACTION_CHECKS:", checks);
    console.log("PAGE_ERRORS:", errors.length);

    expect(checks).toBe(22);

    console.log("FT0110544: PASS");
});
