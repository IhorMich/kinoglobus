"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card direct watched action",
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
            "ft0501522Initialized"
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
            "ft0501522Initialized", "1"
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

        // FT-06.13.4: shared watched button presentation contract.
        const actionLabel = value
            ? "Снять отметку о просмотре"
            : "Отметить как просмотренный";

        await expect(watched).toHaveAttribute(
            "aria-label", actionLabel
        );

        await expect(watched).toHaveAttribute(
            "title", actionLabel
        );

        await expect(watched).toBeEnabled();

        const icon = watched.locator("svg.kg-watched-icon");

        await expect(icon).toHaveCount(1);

        await expect(icon).toHaveAttribute(
            "aria-hidden", "true"
        );

        await expect(icon).toHaveAttribute(
            "viewBox", "0 0 24 24"
        );

        await expect(icon.locator("circle")).toHaveCount(
            value ? 0 : 1
        );

        await expect(icon.locator("path")).toHaveCount(
            value ? 2 : 1
        );

        if (value) {
            await expect(icon.locator("path").first())
                .toHaveAttribute(
                    "d", "M12 2 A10 10 0 1 1 12 22 A10 10 0 1 1 12 2 Z"
                );
        } else {
            await expect(icon.locator("circle"))
                .toHaveAttribute("r", "10");
        }

        await expect(icon.locator("path").last())
            .toHaveAttribute(
                "d",
                value ? "M6.5 12 L10.5 16 L17.5 8.5" : "M6.5 12 L10.5 16 L17.5 8.5"
            );

        console.log(
            "FT06134_STATE_CONTRACT:",
            value ? "WATCHED PASS" : "UNWATCHED PASS"
        );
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

    try {
        const pageResponse = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(pageResponse.status()).toBe(200);

        await waitReady();
        await openCard();

        const before = await state();

        expect(ids(before.watched)).toEqual([OTHER]);
        expect(numbers(before.seen)).toEqual([OTHER]);

        expect(numbers(before.bookmarks))
            .toEqual([ID, OTHER]);

        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        pass("Correct unwatched movie card and initial storage");

        // Real user click on the detailed movie card.

        // FT-06.13.4: observe real handler calls without replacing its behavior.
        await page.evaluate(() => {
            const originalToggle = window.KGToggleWatched;

            const probe = {
                calls: 0,
                original: originalToggle
            };

            probe.wrapper = function (...args) {
                probe.calls++;
                return originalToggle.apply(this, args);
            };

            window.__ft06134WatchedProbe = probe;
            window.KGToggleWatched = probe.wrapper;
        });
        await watched.click();
        await expect(sheet).toBeVisible();

        // Keep the real first click. Exercise duplicate browser
        // events while its viewing confirmation is still pending.
        const originalViewingSheet = await sheet.elementHandle();

        expect(originalViewingSheet).not.toBeNull();

        await watched.evaluate(button => {
            for (let i = 0; i < 2; i++) {
                button.dispatchEvent(new MouseEvent("click", {
                    bubbles: true,
                    cancelable: true,
                    composed: true
                }));
            }
        });

        await expect(sheet).toHaveCount(1);
        await expect(sheet).toBeVisible();

        expect(await sheet.evaluate(
            (node, originalNode) => node === originalNode,
            originalViewingSheet
        )).toBe(true);

        await originalViewingSheet.dispose();

        const duplicateProbe = await page.evaluate(() => {
            const probe = window.__ft06134WatchedProbe;

            const evidence = {
                calls: probe.calls,
                intact: window.KGToggleWatched === probe.wrapper
            };

            if (evidence.intact) {
                window.KGToggleWatched = probe.original;
            }

            delete window.__ft06134WatchedProbe;

            return evidence;
        });

        expect(duplicateProbe).toEqual({
            calls: 1,
            intact: true
        });

        console.log(
            "FT06134_DUPLICATE_EVENT_GUARD: PASS"
        );
        console.log(
            "FT06134_DUPLICATE_HANDLER_CALLS:",
            duplicateProbe.calls
        );

        await expect(sheet).toBeVisible();

        await expect(sheet.locator(
            "#kg-vn-title"
        )).toContainText(expected.title);

        await expect(sheet.locator(
            ".kg-vn-heading p"
        )).toContainText("Просмотр фильма");

        pass("Real watched button opens correct viewing form");

        expect(await state()).toEqual(before);

        await expectWatched(false);

        pass("Opening viewing form creates no premature records");

        await sheet.locator(".kg-vn-close").click();

        await expect(sheet).toHaveCount(0);
        await expect(dialog).toHaveCount(1);
        await expectWatched(false);

        expect(await state()).toEqual(before);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        pass("Cancelling first viewing preserves card and storage");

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

        pass("First viewing confirmed through real form");

        await expect.poll(async () =>
            ids((await state()).watched)
        ).toEqual([ID, OTHER]);

        const completed = await state();

        expect(numbers(completed.seen))
            .toEqual([ID, OTHER]);

        const record = completed.watched.find(
            item => Number(item.id) === ID
        );

        expect(record.title).toBe(expected.title);

        expect(completed.watched.filter(
            item => Number(item.id) === ID
        )).toHaveLength(1);

        pass("Exactly one correct watched record created");

        const note = completed.diary[ID];

        expect(note).toBeTruthy();
        expect(Number(note.film.id)).toBe(ID);
        expect(note.film.title).toBe(expected.title);
        expect(note.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

        pass("Viewing diary stores the correct movie identity");

        expect(completed.bookmarks.map(Number))
            .toEqual([OTHER]);

        expect(completed.details[ID])
            .toBeUndefined();

        await expectUnrelatedPreserved(before);

        pass("Completed viewing removes only its own bookmark");

        await expectWatched(true);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        await expect(watched).toBeEnabled();
        await expect(dialog).toHaveCount(1);

        pass("Watched and bookmark buttons repaint correctly");

        await reloadCard();

        await expectWatched(true);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        expect(await state()).toEqual(completed);

        pass("Confirmed viewing survives actual application reload");

        await watched.click();

        await expect(removal).toBeVisible();

        await expect(removal).toContainText(
            "Снять отметку"
        );

        await expect(removal).toContainText(
            expected.title
        );

        expect(await state()).toEqual(completed);

        pass("Watched button opens correct removal confirmation");

        await removal.locator(
            "[data-removal-cancel]"
        ).click();

        await expect(removal).toHaveCount(0);
        await expectWatched(true);

        expect(await state()).toEqual(completed);

        pass("Cancelling watched removal preserves all records");

        await watched.click();

        await expect(removal).toBeVisible();

        await removal.locator(
            "[data-removal-confirm]"
        ).click();

        await expect(removal).toHaveCount(0);

        await expect.poll(async () =>
            ids((await state()).watched)
        ).toEqual([OTHER]);

        await expectWatched(false);

        const removed = await state();

        expect(numbers(removed.seen))
            .toEqual([OTHER]);

        expect(removed.bookmarks.map(Number))
            .toEqual([OTHER]);

        expect(removed.details[ID])
            .toBeUndefined();

        await expectUnrelatedPreserved(before);

        pass("Confirmed removal affects only selected movie");

        await reloadCard();

        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        expect(await state()).toEqual(removed);

        await expectUnrelatedPreserved(before);

        console.log(
            "WATCHED_ACTION_EVIDENCE:",
            JSON.stringify({
                target: ID,
                unrelated: OTHER,
                initialWatched: ids(before.watched),
                confirmedWatched: ids(completed.watched),
                removedWatched: ids(removed.watched),
                initialBookmarks: numbers(before.bookmarks),
                confirmedBookmarks: numbers(completed.bookmarks),
                removedBookmarks: numbers(removed.bookmarks),
                diaryMovieId: Number(note.film.id)
            })
        );

        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);

        pass("Removed viewing remains removed after reload");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(15);

        console.log(
            "MOVIE_CARD_WATCHED_CHECKS: " + checks
        );

        console.log(
            "RESULT: MOVIE_CARD_WATCHED_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
