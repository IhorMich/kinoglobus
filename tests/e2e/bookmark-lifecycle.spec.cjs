const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {
    installHttpMock,
    LOCAL_ORIGIN
} = require("../helpers/playwright-http-mock.cjs");

test("FT-01.10.5 Bookmark lifecycle", async ({page, context}) => {
    test.setTimeout(180000);

    const errors = [];
    let checks = 0;

    page.on("pageerror", error => errors.push(error.message));

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    const film = {
        id: 990011,
        adult: false,
        title: "FT Bookmark Spain",
        original_title: "FT Bookmark Spain",
        cc: "ES",
        _cc: "ES",
        countries: ["ES"],
        origin_country: ["ES"],
        productionCountries: ["ES"],
        production_countries: [{iso_3166_1: "ES"}],
        release_date: "2020-01-01",
        year: 2020,
        overview: "Bookmark lifecycle fixture",
        vote_average: 7.5,
        vote_count: 100
    };

    const other = {
        ...film,
        id: 990012,
        title: "FT Bookmark France",
        original_title: "FT Bookmark France",
        cc: "FR",
        _cc: "FR",
        countries: ["FR"],
        origin_country: ["FR"],
        productionCountries: ["FR"],
        production_countries: [{iso_3166_1: "FR"}]
    };

    await installHttpMock(context);

    await page.addInitScript(({origin, film, other}) => {
        if (location.origin !== origin) return;

        if (localStorage.getItem("ftBookmarkInitialized")) return;

        const data = {
            tmdbKey: "moven-test-key",
            watched: [],
            seen: [],
            visited: {},
            lastCC: "",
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
            kgCinemaDiaryNotes: {},
            kgCinemaDiaryDrafts: {}
        };

        for (const [key, value] of Object.entries(data)) {
            localStorage.setItem(key, JSON.stringify(value));
        }

        localStorage.setItem("ftBookmarkInitialized", "1");

    }, {origin: LOCAL_ORIGIN, film, other});

    const read = key => page.evaluate(
        key => JSON.parse(localStorage.getItem(key)),
        key
    );

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

    await page.waitForFunction(() =>
        typeof window.KGToggleWatched === "function" &&
        typeof window.KGOpenCinemaDiaryNote === "function" &&
        typeof window.KGViewingNote?.open === "function"
    );

    const sheet = page.locator(
        'dialog[open]:has(#kg-vn-title)'
    );

    const openWatch = async () => {
        await page.evaluate(film => {
            window.KGToggleWatched(film);
        }, film);

        await expect(sheet).toBeVisible();
    };

    const closeSheet = async () => {
        await sheet.locator(".kg-vn-close").click();
        await expect(sheet).toHaveCount(0);
        await expect(page.locator("#kg-viewing-note")).toHaveCount(0);
    };

    const confirmSheet = async () => {
        await sheet.locator(
            '[data-date-preset="today"]'
        ).click();

        await sheet.locator(
            'button[type="submit"]'
        ).click();

        await expect(sheet).toHaveCount(0);
        await expect(page.locator("#kg-viewing-note")).toHaveCount(0);
    };

    const bookmarkIds = [film.id, other.id];

    expect(await read("kgBookmarks")).toEqual(bookmarkIds);
    expect(await read("watched")).toEqual([]);

    const originalBookmarks = await read("kgBookmarkFilms");

    pass("Initial bookmark state");

    await openWatch();

    await expect(
        sheet.locator("#kg-vn-title")
    ).toContainText(film.title);

    await expect(
        sheet.locator(".kg-vn-heading p")
    ).toContainText("Просмотр фильма");

    pass("First watch confirmation opened");

    expect(await read("watched")).toEqual([]);
    expect(await read("kgBookmarks")).toEqual(bookmarkIds);

    pass("No premature watched mark or bookmark removal");

    await closeSheet();

    expect(await read("watched")).toEqual([]);
    expect(await read("kgBookmarks")).toEqual(bookmarkIds);
    expect(await read("kgBookmarkFilms")).toEqual(
        originalBookmarks
    );

    pass("Cancelled watch preserves bookmark");

    await openWatch();

    await sheet.locator(".kg-vn-extra summary").click();

    await sheet.locator("[data-draft]").click();

    await expect(
        sheet.locator("[data-note-status]")
    ).toContainText("Черновик сохранён");

    expect(
        (await read("kgCinemaDiaryDrafts"))[film.id]
    ).toBeTruthy();

    pass("Watch draft persisted");

    expect(await read("kgBookmarks")).toEqual(bookmarkIds);
    expect(await read("watched")).toEqual([]);

    await closeSheet();

    pass("Draft preserves bookmark and watched state");

    await openWatch();
    await confirmSheet();

    pass("First watch confirmed");

    await expect.poll(async () =>
        (await read("watched")).map(item => Number(item.id))
    ).toContain(film.id);

    expect(await read("seen")).toContain(film.id);

    pass("Film marked watched");

    await expect.poll(
        () => read("kgBookmarks")
    ).toEqual([other.id]);

    pass("Completed watch automatically removes bookmark");

    const details = await read("kgBookmarkFilms");

    expect(details[film.id]).toBeUndefined();

    pass("Completed bookmark metadata removed");

    expect(details[other.id]).toEqual(
        originalBookmarks[other.id]
    );

    pass("Unrelated bookmark preserved");

    // Re-add using the actual application bookmark mechanism.
    await page.evaluate(async film => {
        await kgToggleBookmark(film.id, film);
    }, film);

    expect(await read("kgBookmarks")).toContain(film.id);

    pass("Watched film can be bookmarked again");

    const watchedBeforeEdit = await read("watched");

    await page.evaluate(film => {
        window.KGOpenCinemaDiaryNote(film);
    }, film);

    await expect(sheet).toBeVisible();

    await expect(
        sheet.locator(".kg-vn-heading p")
    ).toContainText("Заметка к фильму");

    await sheet.locator('[data-star="8"]').click();
    await confirmSheet();

    expect(await read("kgBookmarks")).toContain(film.id);
    expect(await read("watched")).toEqual(watchedBeforeEdit);

    pass("Ordinary diary edit preserves bookmark");

    const notesBeforeFailure = await read("kgCinemaDiaryNotes");
    const bookmarksBeforeFailure = await read("kgBookmarks");
    const detailsBeforeFailure = await read("kgBookmarkFilms");

    // Inject a failed commit through the existing public contract.
    await page.evaluate(film => {
        window.KGOpenCinemaDiaryNote(film, {
            watchAction: true,
            commit: async () => false
        });
    }, film);

    await expect(sheet).toBeVisible();

    await sheet.locator('[data-star="6"]').click();

    await sheet.locator(
        'button[type="submit"]'
    ).click();

    await expect(
        sheet.locator("[data-note-status]")
    ).toContainText("Не удалось сохранить запись");

    expect(await read("kgBookmarks")).toEqual(
        bookmarksBeforeFailure
    );

    expect(await read("kgBookmarkFilms")).toEqual(
        detailsBeforeFailure
    );

    pass("Failed watch commit preserves bookmarks");

    expect(await read("kgCinemaDiaryNotes")).toEqual(
        notesBeforeFailure
    );

    expect(await read("watched")).toEqual(watchedBeforeEdit);

    pass("Failed watch commit restores previous diary record");

    await closeSheet();

    await page.reload({waitUntil: "domcontentloaded"});

    await page.waitForFunction(() =>
        typeof window.KGToggleWatched === "function"
    );

    expect(await read("kgBookmarks")).toEqual(
        bookmarksBeforeFailure
    );

    expect(await read("kgBookmarkFilms")).toEqual(
        detailsBeforeFailure
    );

    expect(await read("watched")).toEqual(watchedBeforeEdit);

    expect(await read("kgCinemaDiaryNotes")).toEqual(
        notesBeforeFailure
    );

    pass("Bookmark and diary state survives reload");

    expect(errors).toEqual([]);

    pass("No JavaScript errors");

    console.log("BOOKMARK_LIFECYCLE_CHECKS:", checks);
    console.log("PAGE_ERRORS:", errors.length);

    expect(checks).toBe(17);

    console.log("FT01105412: PASS");
});
