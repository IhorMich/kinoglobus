"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie bookmark cross-section synchronization",
async ({page, context}) => {

    test.setTimeout(120000);
    await page.emulateMedia({reducedMotion: "reduce"});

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
        localStorage.setItem("kgGlobeQuality", "economy");

        if (localStorage.getItem(
            "ft0501631Initialized"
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
            "ft0501631Initialized", "1"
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


    const profile = page.locator("#kg-profile[open]");

    const profileCount = profile.locator(
        '[data-profile-count="bookmarks"]'
    );

    const savedPage = page.locator(
        "#kg-bookmarks-page[open]"
    );

    const savedRows = savedPage.locator(
        "[data-bp-open]"
    );

    const targetRow = savedPage.locator(
        `[data-bp-open="${ID}"]`
    );

    const otherRow = savedPage.locator(
        `[data-bp-open="${OTHER}"]`
    );

    const savedButton = savedPage.locator(
        `[data-kg-bookmark="${ID}"]`
    );

    const savedQuery = savedPage.locator(
        'input[type="search"]'
    );

    const filmTab = savedPage.locator(
        '[data-bp-tab="film"]'
    );

    const allTab = savedPage.locator(
        '[data-bp-tab="all"]'
    );

    const queueCount = savedPage.locator(
        "[data-bp-queue]"
    );

    const search = page.locator("#kg-global-search");

    const searchInput = search.locator(
        'input[type="search"]'
    );

    const searchResult = search.locator(
        "[data-kgs-item]"
    ).and(search.getByRole("button", {
        name: "Открыть фильм " + expected.title,
        exact: true
    }));

    const searchBookmark = search.locator(
        `[data-kg-bookmark="${ID}"]`
    );

    const savedIds = () => savedRows.evaluateAll(
        nodes => nodes.map(node =>
            Number(node.dataset.bpOpen)
        ).sort((a,b) => a-b)
    );

    const events = () => page.evaluate(() =>
        window.__ft0501631Events
    );

    async function realClick(locator) {
        await expect(locator).toHaveCount(1);
        await expect(locator).toBeVisible();
        await expect(locator).toBeEnabled();

        await locator.scrollIntoViewIfNeeded();
        await locator.click();
    }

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

    async function verifyBookmarks(records) {
        await expect.poll(async () =>
            numbers((await state()).bookmarks)
        ).toEqual(records);
    }

    async function verifySavedPage(records) {
        await expect(savedPage).toHaveCount(1);

        await expect.poll(savedIds)
            .toEqual(records);

        await expect(allTab.locator("small"))
            .toHaveText(String(records.length));

        await expect(queueCount)
            .toHaveText(String(records.length));

        await expect(profileCount)
            .toHaveText(String(records.length));
    }

    async function openSavedPage() {
        await realClick(profile.locator(
            '[data-profile-action="bookmarks"]'
        ));

        await expect(savedPage).toBeVisible();

        await expect(savedPage.locator(
            "#kg-bookmarks-title"
        )).toHaveText("Закладки");

        await expect(profile).toHaveCount(1);
    }

    async function closeSavedPage() {
        await realClick(savedPage.locator(
            "[data-bp-back]"
        ));

        await expect(savedPage).toHaveCount(0);
        await expect(profile).toBeVisible();
    }

    async function searchFromProfile() {
        await expect(profile).toBeVisible();

        // The mobile profile search control is hidden.
        // Return through the real bottom navigation.

        const home = profile.locator(
            '.kg-dialog-bottom-nav [data-view="home"]'
        );

        await page.evaluate(() => {
            window.__ft0501631RouteClicks = [];

            if (window.__ft0501631RouteInstalled) return;

            window.__ft0501631RouteInstalled = true;

            document.addEventListener(
                "click",
                event => {
                    const control = event.target.closest?.(
                        "[data-view], [data-kg-search-open]"
                    );

                    if (!control || !event.isTrusted) return;

                    if (
                        control.dataset.view === "home" &&
                        control.closest("#kg-profile")
                    ) {
                        window.__ft0501631RouteClicks.push({
                            action: "home",
                            trusted: true,
                            profileOpen: !!document.querySelector(
                                "#kg-profile[open]"
                            )
                        });
                    }

                    if (
                        control.hasAttribute(
                            "data-kg-search-open"
                        )
                    ) {
                        window.__ft0501631RouteClicks.push({
                            action: "search",
                            trusted: true,
                            profileOpen: !!document.querySelector(
                                "#kg-profile[open]"
                            )
                        });
                    }
                },
                {
                    capture: true,
                    passive: true
                }
            );
        });

        await realClick(home);

        await expect(profile).toHaveCount(0);

        await expect(page.locator(
            "#kg-bookmarks-page[open]"
        )).toHaveCount(0);

        const opener = page.locator(
            "body > .kg-main-header " +
            "[data-kg-search-open]:visible"
        );

        await realClick(opener);

        await expect(search).toBeVisible();

        const clicks = await page.evaluate(() =>
            window.__ft0501631RouteClicks
        );

        expect(clicks).toEqual([
            {
                action: "home",
                trusted: true,
                profileOpen: true
            },
            {
                action: "search",
                trusted: true,
                profileOpen: false
            }
        ]);

        console.log(
            "PROFILE_RETURN_ROUTE_EVIDENCE:",
            JSON.stringify(clicks)
        );

        await searchInput.fill(expected.title);

        await expect(searchResult).toHaveCount(1);
        await expect(searchResult).toBeVisible();
    }

    async function closeSearch() {
        await realClick(search.locator(
            "[data-kgs-close]"
        ));

        await expect(search).toBeHidden();
    }

    async function closeCard() {
        await realClick(dialog.locator(
            "[data-kg-film-back]"
        ));

        await expect(dialog).toHaveCount(0);
    }

    async function reopenProfile() {
        // Use the real header account control.
        await realClick(page.locator(
            "#kg-account-open"
        ));

        await expect(profile).toBeVisible();

        await expect(profile.locator(
            "[data-profile-name]"
        )).toHaveText("MOVEN FT05");
    }

    try {
        const response = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await waitReady();

        await page.waitForFunction(() =>
            typeof window.KGStartDemoSession
                === "function" &&
            typeof window.KGOpenBookmarks
                === "function"
        );

        await page.evaluate(id => {
            window.__ft0501631Document =
                "original-bookmark-document";

            window.__ft0501631Events = [];

            document.addEventListener(
                "kg-bookmark-change",
                event => {
                    if (Number(event.detail?.id) !== id) {
                        return;
                    }

                    window.__ft0501631Events.push({
                        type: "bookmark",
                        id,
                        enabled: event.detail.enabled,
                        savedPageOpen:
                            !!document.querySelector(
                                "#kg-bookmarks-page[open]"
                            ),
                        profileOpen:
                            !!document.querySelector(
                                "#kg-profile[open]"
                            )
                    });
                }
            );
        }, ID);

        // Only the local test profile is initialized
        // through its public production controller.

        await page.evaluate(() =>
            window.KGStartDemoSession("", "MOVEN FT05")
        );

        await expect(profile).toBeVisible();

        await expect(profile.locator(
            "[data-profile-name]"
        )).toHaveText("MOVEN FT05");

        const initial = await state();

        const initialFavorites = await page.evaluate(() =>
            window.KGFavorites.list()
        );

        expect(ids(initial.watched))
            .toEqual([OTHER]);

        expect(numbers(initial.bookmarks))
            .toEqual([ID,OTHER]);

        await expect(profileCount).toHaveText("2");

        pass("Initial profile counter matches two independent saved movies");

        // Verify the actual personal section route.

        await openSavedPage();

        await verifySavedPage([ID,OTHER]);

        await expect(targetRow).toBeVisible();
        await expect(otherRow).toBeVisible();

        await expect(targetRow).toHaveAttribute(
            "aria-label", expected.title
        );

        await expect(otherRow).toHaveAttribute(
            "aria-label", other.title
        );

        pass("Real profile bookmark control opens exact saved movie list");

        // Cancellation must not alter any record.

        await realClick(savedButton);

        await expect(removal).toBeVisible();
        await expect(removal).toContainText(
            expected.title
        );

        await realClick(removal.locator(
            "[data-removal-cancel]"
        ));

        await expect(removal).toHaveCount(0);

        await verifySavedPage([ID,OTHER]);

        expect(await state()).toEqual(initial);

        pass("Cancelled bookmark removal preserves list and all shared records");

        // Actual removal from the personal list.

        await realClick(savedButton);

        await expect(removal).toBeVisible();

        await realClick(removal.locator(
            "[data-removal-confirm]"
        ));

        await expect(removal).toHaveCount(0);

        await verifyBookmarks([OTHER]);
        await verifySavedPage([OTHER]);

        await expect(targetRow).toHaveCount(0);

        const afterRemoval = await state();

        expect(afterRemoval.details[ID])
            .toBeUndefined();

        expect(afterRemoval.watched)
            .toEqual(initial.watched);

        await expectUnrelatedPreserved(initial);

        pass("Confirmed removal updates open bookmark page and profile counter");

        await closeSavedPage();

        // Real profile search navigation closes
        // the profile before opening global search.

        await searchFromProfile();

        await expect(searchBookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        await realClick(searchResult);
        await verifyCard();

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        await expectWatched(false);

        pass("Global search and movie card reflect bookmark removal");

        // Add the same movie again through its card.

        await realClick(bookmark);

        await verifyBookmarks([ID,OTHER]);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        await expect(searchBookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        const afterAdd = await state();

        expect(Number(afterAdd.details[ID].id))
            .toBe(ID);

        expect(afterAdd.details[ID].title)
            .toBe(expected.title);

        expect(afterAdd.watched)
            .toEqual(initial.watched);

        await expectUnrelatedPreserved(initial);

        pass("Movie card restores one bookmark and synchronizes search immediately");

        await closeCard();
        await expect(search).toBeVisible();

        await expect(searchBookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        await closeSearch();

        await reopenProfile();

        await expect(profileCount).toHaveText("2");

        await openSavedPage();
        await verifySavedPage([ID,OTHER]);

        pass("Reopened profile and bookmark list reflect added movie without reload");

        // Filters affect the visible list, not the
        // global bookmark collection or profile total.

        await realClick(filmTab);

        await expect(filmTab).toHaveAttribute(
            "aria-pressed", "true"
        );

        await savedQuery.fill(expected.title);

        await expect.poll(savedIds).toEqual([ID]);

        await expect(queueCount).toHaveText("1");

        await expect(filmTab.locator("small"))
            .toHaveText("2");

        await expect(profileCount).toHaveText("2");

        await verifyBookmarks([ID,OTHER]);

        pass("Bookmark search and media filter preserve global saved count");

        await realClick(targetRow);
        await verifyCard();

        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        await expect(savedPage).toHaveCount(1);
        await expect(profile).toHaveCount(1);

        pass("Actual saved movie row opens correct card with active bookmark");

        // Real viewing confirmation automatically
        // removes the movie from the bookmark list.

        await realClick(watched);

        await expect(sheet).toBeVisible();

        await expect(sheet.locator(
            "#kg-vn-title"
        )).toContainText(expected.title);

        expect(await state()).toEqual(afterAdd);

        await realClick(sheet.locator(
            '[data-date-preset="today"]'
        ));

        await realClick(sheet.locator(
            'button[type="submit"]'
        ));

        await expect(sheet).toHaveCount(0);

        await expectWatched(true);

        await verifyBookmarks([OTHER]);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        await expect(targetRow).toHaveCount(0);

        await expect(profileCount).toHaveText("1");

        await expect(filmTab.locator("small"))
            .toHaveText("1");

        const afterWatch = await state();

        expect(ids(afterWatch.watched))
            .toEqual([ID,OTHER]);

        expect(afterWatch.details[ID])
            .toBeUndefined();

        expect(afterWatch.diary[ID].film.id)
            .toBe(ID);

        pass("Confirmed viewing removes bookmark and refreshes both open personal sections");

        await closeCard();

        await expect(savedPage).toBeVisible();

        await expect(savedQuery).toHaveValue(
            expected.title
        );

        await expect(filmTab).toHaveAttribute(
            "aria-pressed", "true"
        );

        await expect(savedRows).toHaveCount(0);

        await expect(savedPage.locator(
            ".kg-bp-empty"
        )).toHaveText("Ничего не найдено");

        await savedQuery.fill("");

        await verifySavedPage([OTHER]);

        await expect(otherRow).toBeVisible();

        pass("Return preserves bookmark filters and exact unrelated saved movie");

        await closeSavedPage();
        await searchFromProfile();

        await expect(searchBookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        await realClick(searchResult);
        await verifyCard();

        await expectWatched(true);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        await expectUnrelatedPreserved(initial);

        const finalState = await state();

        expect(numbers(finalState.bookmarks))
            .toEqual([OTHER]);

        expect(ids(finalState.watched))
            .toEqual([ID,OTHER]);

        expect(await page.evaluate(() =>
            window.KGFavorites.list()
        )).toEqual(initialFavorites);

        const eventLog = await events();

        expect(eventLog.map(event =>
            event.enabled
        )).toEqual([false,true,false]);

        expect(eventLog[0].savedPageOpen)
            .toBe(true);

        expect(eventLog[2].savedPageOpen)
            .toBe(true);

        expect(eventLog[2].profileOpen)
            .toBe(true);

        const sameDocument = await page.evaluate(() =>
            window.__ft0501631Document ===
                "original-bookmark-document"
        );

        expect(sameDocument).toBe(true);
        expect(errors).toEqual([]);

        await closeCard();
        await closeSearch();

        await expect(profile).toHaveCount(0);
        await expect(savedPage).toHaveCount(0);
        await expect(dialog).toHaveCount(0);

        console.log(
            "CROSS_SECTION_BOOKMARK_EVIDENCE:",
            JSON.stringify({
                target: ID,
                unrelated: OTHER,
                initialBookmarks:
                    numbers(initial.bookmarks),
                removedBookmarks:
                    numbers(afterRemoval.bookmarks),
                restoredBookmarks:
                    numbers(afterAdd.bookmarks),
                finalBookmarks:
                    numbers(finalState.bookmarks),
                finalWatched:
                    ids(finalState.watched),
                profileCounterSequence: [2,1,2,1],
                events: eventLog,
                sameDocument,
                unrelatedBookmarkPreserved:
                    JSON.stringify(finalState.details[OTHER]) ===
                    JSON.stringify(initial.details[OTHER]),
                unrelatedDiaryPreserved:
                    JSON.stringify(finalState.diary[OTHER]) ===
                    JSON.stringify(initial.diary[OTHER]),
                favoritesPreserved:
                    JSON.stringify(await page.evaluate(() =>
                        window.KGFavorites.list()
                    )) === JSON.stringify(initialFavorites)
            })
        );

        pass("Final search reflects automatic removal and independent records remain intact");

        expect(checks).toBe(12);

        console.log(
            "MOVIE_CARD_CROSS_SECTION_BOOKMARK_CHECKS: " +
            checks
        );

        console.log(
            "RESULT: MOVIE_CARD_CROSS_SECTION_BOOKMARK_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
