"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie watched cross-section synchronization",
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
            "ft0501621Initialized"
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
            "ft0501621Initialized", "1"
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

    const journey = page.locator("#journey");

    const root = journey.locator(
        "#kg-country-app"
    );

    const italy = root.locator(
        '[data-catalog-country="IT"]'
    );

    const spain = root.locator(
        '[data-catalog-country="ES"]'
    );

    const catalogPreview = italy.locator(
        `[data-open-saved="${ID}"]`
    );

    const catalogUnwatch = italy.locator(
        `[data-catalog-unwatch="${ID}"]`
    );

    const unrelatedPreview = spain.locator(
        `[data-open-saved="${OTHER}"]`
    );

    const sessions = root.locator(
        ".kgc-catalog-stats > div"
    ).filter({
        hasText: "Сеансы"
    }).locator("b");

    const planned = root.locator(
        ".kgc-catalog-stats > div"
    ).filter({
        hasText: "В планах"
    }).locator("b");

    const progress = root.locator(
        ".kgc-catalog-progress"
    );

    const events = () => page.evaluate(() =>
        window.__ft0501621Events
    );

    async function openSearchCard(alreadyOpen = false) {
        if (!alreadyOpen) {
            await page.locator(
                "[data-kg-search-open]:visible"
            ).first().click();
        }

        await expect(search).toBeVisible();

        await input.fill(expected.title);

        await expect(result).toHaveCount(1);
        await expect(result).toBeVisible();

        await result.click();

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

    async function closeSearchCard() {
        const back = dialog.locator(
            "[data-kg-film-back]"
        );

        await back.scrollIntoViewIfNeeded();
        await back.click();

        await expect(dialog).toHaveCount(0);
        await expect(search).toBeVisible();
        await expect(result).toBeFocused();
    }

    async function openCatalog() {
        await page.locator(
            'body > nav.kg-bottom-nav ' +
            '[data-view="journey"]'
        ).click();

        await expect(journey).toBeVisible();

        await root.locator(
            '[data-open-catalog="all"]:visible'
        ).first().click();

        await expect(root).toHaveAttribute(
            "data-page", "catalog"
        );
    }

    try {
        const response = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await waitReady();

        await page.evaluate(id => {
            window.__ft0501621Token =
                "original-document-ft0501621";

            window.__ft0501621Events = [];

            document.addEventListener(
                "kg:watched-change",
                () => {
                    window.__ft0501621Events.push({
                        type: "watched",
                        selectedWatched:
                            window.KGIsFilmWatched(id)
                    });
                }
            );

            document.addEventListener(
                "kg-bookmark-change",
                event => {
                    window.__ft0501621Events.push({
                        type: "bookmark",
                        id: event.detail?.id,
                        enabled: event.detail?.enabled
                    });
                }
            );
        }, ID);

        const initial = await state();

        expect(ids(initial.watched))
            .toEqual([OTHER]);

        expect(numbers(initial.seen))
            .toEqual([OTHER]);

        expect(initial.visited).toEqual({ES:1});

        expect(numbers(initial.bookmarks))
            .toEqual([ID, OTHER]);

        pass("Initial shared viewing state contains only unrelated movie");

        // First section: actual global search.

        await openSearchCard();

        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        await expect(searchBookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        pass("Real global search opens exact unwatched bookmarked movie");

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
        ).toEqual([ID, OTHER]);

        const afterAdd = await state();

        expect(numbers(afterAdd.seen))
            .toEqual([ID, OTHER]);

        expect(afterAdd.visited).toEqual({
            ES: 1,
            IT: 1
        });

        expect(afterAdd.diary[ID].film.id)
            .toBe(ID);

        expect(numbers(afterAdd.bookmarks))
            .toEqual([OTHER]);

        expect(afterAdd.details[ID])
            .toBeUndefined();

        await expectUnrelatedPreserved(initial);

        pass("Real viewing confirmation updates unique shared movie record");

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        await expect(searchBookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        expect((await events()).some(event =>
            event.type === "watched" &&
            event.selectedWatched === true
        )).toBe(true);

        expect((await events()).some(event =>
            event.type === "bookmark" &&
            Number(event.id) === ID &&
            event.enabled === false
        )).toBe(true);

        await closeSearchCard();

        await expect(searchBookmark).toBeVisible();

        await expect(searchBookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        pass("Viewing synchronizes card and originating search bookmark immediately");

        await search.locator(
            "[data-kgs-close]"
        ).click();

        await expect(search).toBeHidden();

        // Second section: actual country catalog.

        await openCatalog();

        await expect(catalogPreview).toBeVisible();

        await expect(catalogPreview).toContainText(
            expected.title
        );

        await expect(catalogUnwatch).toBeVisible();

        await expect(catalogUnwatch).toHaveAttribute(
            "aria-pressed", "true"
        );

        await expect(unrelatedPreview).toBeVisible();

        await expect(unrelatedPreview).toContainText(
            other.title
        );

        pass("Country catalog displays newly watched movie and unrelated movie");

        await expect(sessions).toHaveText("2");
        await expect(planned).toHaveText("1");

        await expect(progress).toHaveAttribute(
            "aria-valuenow", "2"
        );

        const catalogBeforeRemoval = {
            sessions: await sessions.textContent(),
            planned: await planned.textContent(),
            visitedCountries:
                await progress.getAttribute(
                    "aria-valuenow"
                )
        };

        pass("Catalog counters and geographic progress match shared state");

        // Cancel removal in the second section.

        await catalogUnwatch.click();

        await expect(removal).toBeVisible();

        await expect(removal).toContainText(
            expected.title
        );

        await removal.locator(
            "[data-removal-cancel]"
        ).click();

        await expect(removal).toHaveCount(0);

        await expect(catalogUnwatch).toHaveAttribute(
            "aria-pressed", "true"
        );

        expect(await state()).toEqual(afterAdd);

        await expect(sessions).toHaveText("2");

        pass("Cancelled catalog removal preserves viewing and all user records");

        // Confirm removal through the actual catalog
        // button, not through a direct storage call.

        await catalogUnwatch.click();

        await expect(removal).toBeVisible();

        await removal.locator(
            "[data-removal-confirm]"
        ).click();

        await expect(removal).toHaveCount(0);

        await expect.poll(async () =>
            ids((await state()).watched)
        ).toEqual([OTHER]);

        const afterRemove = await state();

        expect(numbers(afterRemove.seen))
            .toEqual([OTHER]);

        expect(afterRemove.visited).toEqual({
            ES: 1
        });

        expect(afterRemove.lastCC).toBe("ES");

        expect(await page.evaluate(
            id => window.KGIsFilmWatched(id), ID
        )).toBe(false);

        expect((await events()).some(event =>
            event.type === "watched" &&
            event.selectedWatched === false
        )).toBe(true);

        pass("Real catalog removal updates shared watched history");

        await expect(catalogPreview).toHaveCount(0);
        await expect(catalogUnwatch).toHaveCount(0);

        await expect(sessions).toHaveText("1");
        await expect(planned).toHaveText("1");

        await expect(progress).toHaveAttribute(
            "aria-valuenow", "1"
        );

        await expect(unrelatedPreview).toBeVisible();

        const catalogAfterRemoval = {
            sessions: await sessions.textContent(),
            planned: await planned.textContent(),
            visitedCountries:
                await progress.getAttribute(
                    "aria-valuenow"
                )
        };

        pass("Catalog counters and country progress update without reload");

        // Return to the original search section.

        await root.locator(
            "[data-catalog-exit]"
        ).click();

        await expect(root).not.toHaveAttribute(
            "data-page", "catalog"
        );

        await expect(journey).toBeVisible();

        await expect(page.locator(
            "#journey[open]"
        )).toHaveCount(1);

        // Use the actual search control in the
        // open modal, not the underlying page.

        const modalSearch = journey.locator(
            "button.kg-header-search:visible"
        );

        await expect(modalSearch).toHaveCount(1);
        await expect(modalSearch).toBeVisible();
        await expect(modalSearch).toBeEnabled();

        await page.evaluate(() => {
            window.__ft0501621ReturnClicks = [];

            document.addEventListener(
                "click",
                event => {
                    const button = event.target
                        ?.closest?.("button.kg-header-search");

                    const parent = button?.closest(
                        "#journey"
                    );

                    if (!parent) return;

                    window.__ft0501621ReturnClicks.push({
                        trusted: event.isTrusted,
                        insideJourney: true,
                        journeyOpen: parent.open,
                        title: button.title
                    });
                },
                {capture: true, passive: true}
            );
        });

        await modalSearch.scrollIntoViewIfNeeded();
        await modalSearch.click();

        await expect(page.locator(
            "#journey[open]"
        )).toHaveCount(0);

        await expect(search).toBeVisible();

        const routeClicks = await page.evaluate(() =>
            window.__ft0501621ReturnClicks
        );

        expect(routeClicks).toHaveLength(1);

        expect(routeClicks[0]).toMatchObject({
            trusted: true,
            insideJourney: true,
            journeyOpen: true
        });

        console.log(
            "RETURN_ROUTE_EVIDENCE:",
            JSON.stringify({
                clicks: routeClicks,
                journeyClosed: await page.locator(
                    "#journey[open]"
                ).count() === 0,
                searchOpened: await search.isVisible()
            })
        );

        await openSearchCard(true);

        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        await expect(searchBookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        pass("Reopened global search card reflects removal from catalog");

        await expectUnrelatedPreserved(initial);

        const finalState = await state();

        expect(finalState.watched)
            .toEqual(initial.watched);

        expect(finalState.visited)
            .toEqual(initial.visited);

        expect(numbers(finalState.bookmarks))
            .toEqual([OTHER]);

        expect(finalState.details[OTHER])
            .toEqual(initial.details[OTHER]);

        const sameDocument = await page.evaluate(
            () => window.__ft0501621Token ===
                "original-document-ft0501621"
        );

        expect(sameDocument).toBe(true);

        await closeSearchCard();

        await search.locator(
            "[data-kgs-close]"
        ).click();

        await expect(search).toBeHidden();

        await expect(dialog).toHaveCount(0);

        console.log(
            "CROSS_SECTION_WATCHED_EVIDENCE:",
            JSON.stringify({
                target: ID,
                unrelated: OTHER,
                initialWatched:
                    ids(initial.watched),
                addedWatched:
                    ids(afterAdd.watched),
                finalWatched:
                    ids(finalState.watched),
                initialVisited: initial.visited,
                addedVisited: afterAdd.visited,
                finalVisited: finalState.visited,
                finalBookmarks:
                    numbers(finalState.bookmarks),
                catalogBeforeRemoval,
                catalogAfterRemoval,
                events: await events(),
                sameDocument,
                unrelatedWatchedPreserved:
                    JSON.stringify(finalState.watched) ===
                    JSON.stringify(initial.watched),
                unrelatedDiaryPreserved:
                    JSON.stringify(
                        finalState.diary[OTHER]
                    ) === JSON.stringify(
                        initial.diary[OTHER]
                    ),
                unrelatedBookmarkPreserved:
                    JSON.stringify(
                        finalState.details[OTHER]
                    ) === JSON.stringify(
                        initial.details[OTHER]
                    )
            })
        );

        pass("Cross-section lifecycle preserves unrelated records in same document");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(12);

        console.log(
            "MOVIE_CARD_CROSS_SECTION_WATCHED_CHECKS: " +
            checks
        );

        console.log(
            "RESULT: MOVIE_CARD_CROSS_SECTION_WATCHED_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
