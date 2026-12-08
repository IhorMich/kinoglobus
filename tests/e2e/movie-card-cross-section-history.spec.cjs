"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie personal history cross-section synchronization",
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
            "ft05016222Initialized"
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
            "ft05016222Initialized", "1"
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


    const search = page.locator("#kg-global-search");

    const input = search.locator(
        'input[type="search"]'
    );

    const result = search.locator(
        "[data-kgs-item]"
    ).and(search.getByRole("button", {
        name: "Открыть фильм " + expected.title,
        exact: true
    }));

    const searchBookmark = search.locator(
        `[data-kg-bookmark="${ID}"]`
    );

    const history = page.locator(
        "#kg-viewing-history[open]"
    );

    const timeline = history.locator(
        "[data-vh-timeline]"
    );

    const historyRows = timeline.locator(
        "[data-vh-open]"
    );

    const targetRow = timeline.locator(
        `[data-vh-open="${ID}"]`
    );

    const otherRow = timeline.locator(
        `[data-vh-open="${OTHER}"]`
    );

    const historyTotal = history.locator(
        "[data-vh-total]"
    );

    const historyRuntime = history.locator(
        "[data-vh-runtime]"
    );

    const historySearch = history.locator(
        'input[type="search"]'
    );

    const filmFilter = history.locator(
        '[data-vh-filter="film"]'
    );

    const allFilter = history.locator(
        '[data-vh-filter="all"]'
    );

    const seriesFilter = history.locator(
        '[data-vh-filter="series"]'
    );

    const historyIds = () => historyRows.evaluateAll(
        nodes => nodes.map(node =>
            Number(node.dataset.vhOpen)
        ).sort((a,b) => a-b)
    );

    const historyCount = () => page.evaluate(() =>
        window.KGViewingHistory.count()
    );

    async function verifyCard() {
        await expect(dialog).toHaveCount(1);

        await expect(card).toBeVisible();

        await expect.poll(() =>
            card.evaluate(element =>
                window.KGFilmCard.modelFor(element)
                    ._detailsLoaded
            )
        ).toBe(true);

        await expect(card.locator(
            "[data-kg-film-title]"
        )).toHaveText(expected.title);

        expect(await card.evaluate(element =>
            window.KGFilmCard.modelFor(element).id
        )).toBe(ID);
    }

    async function openSearchCard() {
        await page.locator(
            "[data-kg-search-open]:visible"
        ).first().click();

        await expect(search).toBeVisible();

        await input.fill(expected.title);

        await expect(result).toHaveCount(1);
        await expect(result).toBeVisible();

        await result.click();

        await verifyCard();
    }

    async function closeCard() {
        const back = dialog.locator(
            "[data-kg-film-back]"
        );

        await back.scrollIntoViewIfNeeded();
        await back.click();

        await expect(dialog).toHaveCount(0);
    }

    async function closeSearch() {
        await search.locator(
            "[data-kgs-close]"
        ).click();

        await expect(search).toBeHidden();
    }

    async function openHistory() {
        // Use the documented production page entry point.
        // No storage or application state is overridden.
        await page.evaluate(() =>
            window.KGViewingHistory.open()
        );

        await expect(history).toBeVisible();

        await expect(history.locator(
            "#kg-vh-title"
        )).toHaveText("История просмотров");
    }

    async function closeHistory() {
        await history.locator(
            "[data-vh-close]"
        ).click();

        await expect(history).toHaveCount(0);
    }

    async function verifyHistory(records) {
        await expect(historyTotal).toHaveText(
            String(records.length)
        );

        await expect.poll(historyIds)
            .toEqual(records);

        expect(await historyCount())
            .toBe(records.length);
    }

    try {
        const response = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await waitReady();

        await page.waitForFunction(() =>
            typeof window.KGViewingHistory?.open
                === "function" &&
            typeof window.KGViewingHistory?.count
                === "function"
        );

        await page.evaluate(id => {
            window.__ft05016222Document =
                "original-history-document";

            window.__ft05016222Events = [];

            document.addEventListener(
                "kg:watched-change",
                () => {
                    window.__ft05016222Events.push({
                        type: "watched",
                        selectedWatched:
                            window.KGIsFilmWatched(id),
                        historyOpen: !!document.querySelector(
                            "#kg-viewing-history[open]"
                        )
                    });
                }
            );
        }, ID);

        const initial = await state();

        expect(ids(initial.watched))
            .toEqual([OTHER]);

        // Initial personal viewing history.

        await openHistory();

        await verifyHistory([OTHER]);

        await expect(targetRow).toHaveCount(0);

        await expect(otherRow).toBeVisible();

        await expect(otherRow).toContainText(
            other.title
        );

        const originalRuntime =
            await historyRuntime.textContent();

        const originalOtherText =
            await otherRow.textContent();

        await expect(allFilter).toHaveAttribute(
            "aria-pressed", "true"
        );

        pass("Initial personal history contains exact independent record");

        await closeHistory();

        // Real viewing confirmation through global search.

        await openSearchCard();

        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        await watched.click();

        await expect(sheet).toBeVisible();

        await expect(sheet.locator(
            "#kg-vn-title"
        )).toContainText(expected.title);

        expect(await state()).toEqual(initial);

        await sheet.locator(
            '[data-date-preset="today"]'
        ).click();

        await sheet.locator(
            'button[type="submit"]'
        ).click();

        await expect(sheet).toHaveCount(0);

        await expectWatched(true);

        await expect.poll(async () =>
            ids((await state()).watched)
        ).toEqual([ID,OTHER]);

        const afterAdd = await state();

        expect(afterAdd.diary[ID].film.id)
            .toBe(ID);

        expect(numbers(afterAdd.bookmarks))
            .toEqual([OTHER]);

        await expectUnrelatedPreserved(initial);

        pass("Real search viewing creates exactly one shared history record");

        await closeCard();
        await closeSearch();

        await openHistory();

        await verifyHistory([ID,OTHER]);

        await expect(targetRow).toBeVisible();
        await expect(targetRow).toContainText(
            expected.title
        );

        await expect(otherRow).toBeVisible();

        expect(await otherRow.textContent())
            .toBe(originalOtherText);

        pass("Personal chronology displays both exact movie identities");

        const addedRuntime =
            await historyRuntime.textContent();

        // The original independent fixture has no
        // known runtime; the new movie has 110 minutes.

        expect(expected.runtime).toBe(110);

        await expect(historyRuntime).toHaveText(
            "1 ч 50 мин"
        );

        expect(addedRuntime)
            .not.toBe(originalRuntime);

        await expect(filmFilter.locator("small"))
            .toHaveText("2");

        await expect(seriesFilter.locator("small"))
            .toHaveText("0");

        pass("History counters and known runtime synchronize after viewing");

        // Filtering must not change global totals.

        await filmFilter.click();

        await expect(filmFilter).toHaveAttribute(
            "aria-pressed", "true"
        );

        await verifyHistory([ID,OTHER]);

        await historySearch.fill(expected.title);

        await expect.poll(historyIds)
            .toEqual([ID]);

        await expect(historyTotal).toHaveText("2");

        await expect(historyRuntime).toHaveText(
            "1 ч 50 мин"
        );

        expect(await historyCount()).toBe(2);

        pass("History search and film filter preserve overall statistics");

        await targetRow.click();

        await verifyCard();

        await expectWatched(true);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        await expect(history).toHaveCount(1);

        pass("Real history row opens correct watched movie card");

        // Cancel removal in the nested card.

        await watched.click();

        await expect(removal).toBeVisible();

        await expect(removal).toContainText(
            expected.title
        );

        await removal.locator(
            "[data-removal-cancel]"
        ).click();

        await expect(removal).toHaveCount(0);

        await expectWatched(true);

        expect(await state()).toEqual(afterAdd);

        await expect(historyTotal).toHaveText("2");

        await expect(targetRow).toHaveCount(1);

        pass("Cancelled removal preserves history row and shared records");

        // Confirm removal while the history remains open.

        await watched.click();

        await expect(removal).toBeVisible();

        await removal.locator(
            "[data-removal-confirm]"
        ).click();

        await expect(removal).toHaveCount(0);

        await expectWatched(false);

        await expect.poll(async () =>
            ids((await state()).watched)
        ).toEqual([OTHER]);

        await expect(history).toHaveCount(1);

        await expect(targetRow).toHaveCount(0);

        await expect(historyTotal).toHaveText("1");

        const events = await page.evaluate(() =>
            window.__ft05016222Events
        );

        expect(events.some(event =>
            event.type === "watched" &&
            event.selectedWatched === false &&
            event.historyOpen === true
        )).toBe(true);

        pass("Confirmed removal updates already open personal history");

        await closeCard();

        await expect(history).toBeVisible();

        await expect(historySearch).toHaveValue(
            expected.title
        );

        await expect(filmFilter).toHaveAttribute(
            "aria-pressed", "true"
        );

        await expect(historyRows).toHaveCount(0);

        await expect(history.locator(
            ".kg-vh-empty"
        )).toHaveText("Ничего не найдено");

        await historySearch.fill("");

        await verifyHistory([OTHER]);

        await expect(historyRuntime).toHaveText(
            originalRuntime
        );

        await expect(filmFilter.locator("small"))
            .toHaveText("1");

        expect(await otherRow.textContent())
            .toBe(originalOtherText);

        pass("History return preserves filters and recalculates totals");

        await closeHistory();

        // Reverse synchronization to global search.

        await openSearchCard();

        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        await expect(searchBookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        pass("Global search reflects removal originating from personal history");

        const finalState = await state();

        expect(finalState.watched)
            .toEqual(initial.watched);

        expect(numbers(finalState.seen))
            .toEqual([OTHER]);

        expect(finalState.visited)
            .toEqual(initial.visited);

        expect(numbers(finalState.bookmarks))
            .toEqual([OTHER]);

        await expectUnrelatedPreserved(initial);

        const sameDocument = await page.evaluate(() =>
            window.__ft05016222Document ===
                "original-history-document"
        );

        expect(sameDocument).toBe(true);

        await closeCard();
        await closeSearch();

        await expect(history).toHaveCount(0);

        console.log(
            "CROSS_SECTION_HISTORY_EVIDENCE:",
            JSON.stringify({
                target: ID,
                unrelated: OTHER,
                initialWatched:
                    ids(initial.watched),
                addedWatched:
                    ids(afterAdd.watched),
                finalWatched:
                    ids(finalState.watched),
                historyTotals: [1,2,1],
                originalRuntime,
                addedRuntime,
                finalBookmarks:
                    numbers(finalState.bookmarks),
                events,
                sameDocument,
                unrelatedWatchedPreserved:
                    JSON.stringify(finalState.watched) ===
                    JSON.stringify(initial.watched),
                unrelatedDiaryPreserved:
                    JSON.stringify(finalState.diary[OTHER]) ===
                    JSON.stringify(initial.diary[OTHER]),
                unrelatedBookmarkPreserved:
                    JSON.stringify(finalState.details[OTHER]) ===
                    JSON.stringify(initial.details[OTHER])
            })
        );

        pass("Personal history lifecycle preserves independent records without reload");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(12);

        console.log(
            "MOVIE_CARD_CROSS_SECTION_HISTORY_CHECKS: " +
            checks
        );

        console.log(
            "RESULT: MOVIE_CARD_CROSS_SECTION_HISTORY_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
