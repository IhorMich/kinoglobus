"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card direct bookmark action",
async ({page, context}) => {

    test.setTimeout(120000);

    const ID = 910001;
    const OTHER = 990032;

    const errors = [];
    let checks = 0;

    function pass(message) {
        checks++;
        console.log("PASS: " + message);
    }

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    const mock = createCatalogHttpMock();

    const url = new URL(
        `https://api.themoviedb.org/3/movie/${ID}`
    );

    url.search = new URLSearchParams({
        api_key: "moven-test-key",
        language: "ru-RU"
    });

    const response = await mock.dispatch({
        url: url.href,
        method: "GET",
        headers: {}
    });

    expect(response.status).toBe(200);

    const expected = typeof response.body === "string"
        ? JSON.parse(response.body)
        : response.body;

    expect(expected.id).toBe(ID);
    expect(expected.title).toBeTruthy();
    expect(expected.adult).toBe(false);

    expect(
        expected.production_countries.some(
            country => country.iso_3166_1 === "IT"
        )
    ).toBe(true);

    const film = {
        ...expected,
        id: ID,
        cc: "IT",
        _cc: "IT",
        countries: ["IT"],
        origin_country: ["IT"],
        productionCountries: ["IT"],
        year: Number(
            expected.release_date.slice(0, 4)
        ),
        genre_ids: expected.genres.map(
            genre => genre.id
        )
    };

    const other = {
        id: OTHER,
        adult: false,
        title: "FT05 Unrelated watched film",
        original_title: "FT05 Unrelated watched film",
        cc: "ES",
        _cc: "ES",
        countries: ["ES"],
        origin_country: ["ES"],
        productionCountries: ["ES"],
        production_countries: [
            {iso_3166_1: "ES", name: "Spain"}
        ],
        year: 2020,
        release_date: "2020-01-01",
        overview: "Independent existing viewing",
        vote_average: 7.5,
        vote_count: 100,
        watchedAt: "2026-01-01T12:00:00.000Z"
    };

    await installHttpMock(context, {mock});

    await page.addInitScript(
        ({origin, film, other}) => {

        if (location.origin !== origin) return;

        if (localStorage.getItem(
            "ft0501531Initialized"
        )) return;

        const initial = {
            tmdbKey: "moven-test-key",
            watched: [other],
            seen: [other.id],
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
                [other.id]: {
                    date: "2026-01-01",
                    rating: 4,
                    text: "Existing independent viewing",
                    diary: true,
                    film: other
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
            "ft0501531Initialized", "1"
        );

    }, {
        origin: LOCAL_ORIGIN,
        film,
        other
    });

    const dialog = page.locator(
        "dialog.kg-film-dialog[open]"
    );

    const card = dialog.locator(
        `.kg-film-detail[data-selected-film="${ID}"]`
    );

    const watched = card.locator(
        `[data-film-watched="${ID}"]`
    );

    const bookmark = card.locator(
        `[data-kg-bookmark="${ID}"]`
    );

    const sheet = page.locator(
        "dialog[open]:has(#kg-vn-title)"
    );

    const removal = page.locator(
        "dialog.kg-confirm-dialog[open]"
    );

    const state = () => page.evaluate(() => {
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
            diary: read("kgCinemaDiaryNotes", {})
        };
    });

    const ids = records =>
        records.map(record => Number(record.id))
            .sort((a,b) => a-b);

    const numbers = records =>
        records.map(Number).sort((a,b) => a-b);

    async function waitReady() {
        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0, {timeout: 15000});

        await page.waitForFunction(() =>
            typeof window.KGFilmCard?.openDialog
                === "function" &&
            typeof window.KGToggleWatched
                === "function" &&
            typeof window.KGIsFilmWatched
                === "function"
        );
    }

    async function openCard() {
        await page.evaluate(film => {
            void window.KGFilmCard.openDialog(film);
        }, film);

        await expect(dialog).toHaveCount(1);

        await expect(card).toBeVisible();

        await expect.poll(
            () => card.evaluate(element =>
                window.KGFilmCard.modelFor(element)
                    ._detailsLoaded
            ),
            {timeout: 15000}
        ).toBe(true);

        await expect(card.locator(
            "[data-kg-film-title]"
        )).toHaveText(expected.title);

        await expect(watched).toBeVisible();
        await expect(watched).toBeEnabled();
        await expect(bookmark).toBeVisible();
    }

    async function reloadCard() {
        await page.reload({
            waitUntil: "domcontentloaded"
        });

        await waitReady();
        await openCard();
    }

    async function expectWatched(value) {
        await expect(watched).toHaveAttribute(
            "aria-pressed", String(value)
        );

        await expect(watched).toContainText(
            value ? "Просмотрено" : "Посмотрел"
        );

        expect(await page.evaluate(
            id => window.KGIsFilmWatched(id), ID
        )).toBe(value);
    }

    async function expectUnrelatedPreserved(before) {
        const current = await state();

        expect(current.watched.find(
            record => Number(record.id) === OTHER
        )).toEqual(before.watched.find(
            record => Number(record.id) === OTHER
        ));

        expect(current.seen.map(Number))
            .toContain(OTHER);

        expect(current.bookmarks.map(Number))
            .toContain(OTHER);

        expect(current.details[OTHER])
            .toEqual(before.details[OTHER]);

        expect(current.diary[OTHER])
            .toEqual(before.diary[OTHER]);
    }

    async function expectBookmark(value) {
        await expect(bookmark).toHaveAttribute(
            "aria-pressed", String(value)
        );

        await expect(bookmark).toBeEnabled();

        expect(await page.evaluate(
            id => window.kgIsBookmarked(id), ID
        )).toBe(value);

        const current = await state();

        expect(numbers(current.bookmarks))
            .toEqual(value ? [ID, OTHER] : [OTHER]);

        if (value) {
            expect(current.details[ID]).toBeTruthy();
        } else {
            expect(current.details[ID]).toBeUndefined();
        }
    }

    async function expectViewingPreserved(reference) {
        const current = await state();

        for (const key of [
            "watched", "seen", "visited",
            "lastCC", "diary"
        ]) {
            expect(current[key]).toEqual(reference[key]);
        }

        await expectUnrelatedPreserved(reference);
    }

    async function requestRemoval() {
        await bookmark.click();

        await expect(removal).toBeVisible();

        await expect(removal).toContainText(
            expected.title
        );
    }

    async function cancelRemoval() {
        await removal.locator(
            "[data-removal-cancel]"
        ).click();

        await expect(removal).toHaveCount(0);
    }

    async function confirmRemoval() {
        await removal.locator(
            "[data-removal-confirm]"
        ).click();

        await expect(removal).toHaveCount(0);

        await expect.poll(async () =>
            numbers((await state()).bookmarks)
        ).toEqual([OTHER]);

        await expectBookmark(false);
    }

    async function addBookmark() {
        await bookmark.click();

        await expect.poll(async () =>
            numbers((await state()).bookmarks)
        ).toEqual([ID, OTHER]);

        await expectBookmark(true);

        const current = await state();
        const metadata = current.details[ID];

        expect(Number(metadata.id)).toBe(ID);
        expect(metadata.title).toBe(expected.title);

        expect(metadata.release_date).toBe(
            expected.release_date
        );

        expect(metadata.year).toBe(
            expected.release_date.slice(0, 4)
        );

        expect(metadata.runtime).toBe(expected.runtime);

        expect(Number.isFinite(
            Date.parse(metadata.savedAt)
        )).toBe(true);

        return current;
    }

    try {
        const pageResponse = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(pageResponse.status()).toBe(200);

        await waitReady();
        await openCard();

        const initial = await state();

        expect(ids(initial.watched)).toEqual([OTHER]);

        await expectWatched(false);
        await expectBookmark(true);

        pass("Correct initial bookmarked movie card");

        // Cancel removal through the actual confirmation.

        await requestRemoval();

        expect(await state()).toEqual(initial);

        await cancelRemoval();

        await expectBookmark(true);

        expect(await state()).toEqual(initial);

        pass("Cancelled bookmark removal preserves all data");

        // Confirm removal through the same actual button.

        await requestRemoval();
        await confirmRemoval();

        await expectWatched(false);
        await expectViewingPreserved(initial);

        const removed = await state();

        expect(removed.details[OTHER])
            .toEqual(initial.details[OTHER]);

        pass("Confirmed removal affects only selected bookmark");

        const added = await addBookmark();

        await expectWatched(false);
        await expectViewingPreserved(initial);

        expect(added.bookmarks.filter(
            id => Number(id) === ID
        )).toHaveLength(1);

        pass("Real bookmark button saves correct unique movie metadata");

        await reloadCard();

        await expectBookmark(true);
        await expectWatched(false);

        expect(await state()).toEqual(added);

        pass("Added bookmark and metadata survive reload");

        // First viewing is confirmed through the actual
        // watched button and viewing form.

        await watched.click();

        await expect(sheet).toBeVisible();

        await expect(sheet.locator(
            "#kg-vn-title"
        )).toContainText(expected.title);

        await sheet.locator(
            '[data-date-preset="today"]'
        ).click();

        await sheet.locator(
            'button[type="submit"]'
        ).click();

        await expect(sheet).toHaveCount(0);

        await expect.poll(async () =>
            ids((await state()).watched)
        ).toEqual([ID, OTHER]);

        await expectWatched(true);
        await expectBookmark(false);

        const completed = await state();

        expect(completed.diary[ID]).toBeTruthy();

        await expectUnrelatedPreserved(initial);

        pass("Completed viewing removes the selected bookmark");

        // Already watched films may be bookmarked
        // again for future repeat viewing.

        const readded = await addBookmark();

        await expectWatched(true);
        await expectViewingPreserved(completed);

        pass("Watched movie can be bookmarked again through card");

        await reloadCard();

        await expectWatched(true);
        await expectBookmark(true);

        expect(await state()).toEqual(readded);

        pass("Watched and bookmarked states coexist after reload");

        await requestRemoval();

        expect(await state()).toEqual(readded);

        await cancelRemoval();

        await expectWatched(true);
        await expectBookmark(true);

        expect(await state()).toEqual(readded);

        pass("Cancel removal of watched bookmark preserves viewing");

        await requestRemoval();
        await confirmRemoval();

        await expectWatched(true);
        await expectViewingPreserved(completed);

        const final = await state();

        expect(final).toEqual(completed);

        pass("Removing watched bookmark preserves original viewing");

        await reloadCard();

        await expectWatched(true);
        await expectBookmark(false);

        expect(await state()).toEqual(final);

        await expectUnrelatedPreserved(initial);

        console.log(
            "BOOKMARK_ACTION_EVIDENCE:",
            JSON.stringify({
                target: ID,
                unrelated: OTHER,
                initialBookmarks:
                    numbers(initial.bookmarks),
                removedBookmarks:
                    numbers(removed.bookmarks),
                addedBookmarks:
                    numbers(added.bookmarks),
                completedBookmarks:
                    numbers(completed.bookmarks),
                readdedBookmarks:
                    numbers(readded.bookmarks),
                finalBookmarks:
                    numbers(final.bookmarks),
                initialWatched:
                    ids(initial.watched),
                finalWatched:
                    ids(final.watched),
                savedMovieId:
                    Number(added.details[ID].id),
                savedMovieTitle:
                    added.details[ID].title,
                diaryPreserved:
                    JSON.stringify(final.diary) ===
                    JSON.stringify(completed.diary),
                unrelatedMetadataPreserved:
                    JSON.stringify(final.details[OTHER]) ===
                    JSON.stringify(initial.details[OTHER])
            })
        );

        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);

        pass("Final bookmark removal survives reload");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(12);

        console.log(
            "MOVIE_CARD_BOOKMARK_CHECKS: " + checks
        );

        console.log(
            "RESULT: MOVIE_CARD_BOOKMARK_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
