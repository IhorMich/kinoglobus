"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie favorites cross-section synchronization",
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
            "ft0501641Initialized"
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
            "ft0501641Initialized", "1"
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
        window.__ft0501641Events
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
            window.__ft0501641RouteClicks = [];

            if (window.__ft0501641RouteInstalled) return;

            window.__ft0501641RouteInstalled = true;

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
                        window.__ft0501641RouteClicks.push({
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
                        window.__ft0501641RouteClicks.push({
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
            window.__ft0501641RouteClicks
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


    const favoritesPage = page.locator(
        "dialog[open]"
    ).filter({
        has: page.locator(".kg-favorites-list")
    });

    const favoriteCount = profile.locator(
        '[data-profile-count="favorites"]'
    );

    const movieCount = favoritesPage.locator(
        "[data-favorites-movies]"
    );

    const favoriteRows = favoritesPage.locator(
        ".kg-favorites-list [data-favorite-open]"
    );

    const targetFavoriteRow = favoritesPage.locator(
        `.kg-favorites-list [data-favorite-open="${ID}"]:visible`
    );

    const otherFavoriteRow = favoritesPage.locator(
        `.kg-favorites-list [data-favorite-open="${OTHER}"]:visible`
    );

    const heart = card.locator(
        `[data-kg-favorite="${ID}"]`
    );

    const favoriteRecords = () => page.evaluate(() =>
        window.KGFavorites.list()
            .map(record => ({
                ...record,
                id: Number(record.id)
            }))
            .sort((a,b) => a.id-b.id)
    );

    const favoriteIds = async () =>
        (await favoriteRecords()).map(record => record.id);

    const renderedIds = () => favoriteRows.evaluateAll(
        nodes => [...new Set(
            nodes.map(node =>
                Number(node.dataset.favoriteOpen)
            )
        )].sort((a,b) => a-b)
    );

    const counterSequence = [];

    async function expectFavorite(enabled) {
        await expect(heart).toHaveCount(1);
        await expect(heart).toBeVisible();

        await expect(heart).toHaveAttribute(
            "aria-pressed", String(enabled)
        );

        await expect(heart).toHaveAttribute(
            "aria-label",
            enabled
                ? "Убрать из любимых"
                : "Добавить в любимые"
        );

        expect(await page.evaluate(
            id => window.KGFavorites.has(id), ID
        )).toBe(enabled);
    }

    async function verifyFavoriteIds(records) {
        await expect.poll(favoriteIds)
            .toEqual(records);
    }

    async function verifyProfileCount(count) {
        await expect(favoriteCount).toHaveText(
            String(count)
        );

        counterSequence.push(
            Number(await favoriteCount.textContent())
        );
    }

    async function openFavorites() {
        await realClick(profile.locator(
            '[data-profile-action="favorites"]'
        ));

        await expect(favoritesPage).toHaveCount(1);
        await expect(favoritesPage).toBeVisible();
        await expect(profile).toHaveCount(1);
    }

    async function verifyFavoritesPage(records) {
        await expect(favoritesPage).toHaveCount(1);

        await expect.poll(renderedIds)
            .toEqual(records);

        await expect(movieCount).toHaveText(
            String(records.length)
        );
    }

    async function closeFavorites() {
        // Real browser keyboard dismissal.
        // No direct invocation of dialog.close().
        await page.keyboard.press("Escape");

        await expect(favoritesPage).toHaveCount(0);
        await expect(profile).toBeVisible();
    }

    async function verifyIndependent(
        initialState, independentFavorite
    ) {
        expect(await state()).toEqual(initialState);

        const independent = (
            await favoriteRecords()
        ).find(record => record.id === OTHER);

        expect(independent).toEqual(
            independentFavorite
        );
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
            typeof window.KGFavorites?.list
                === "function"
        );

        // Fixture setup only. The actual scenario
        // changes favorites exclusively via UI.

        expect(await favoriteIds()).toEqual([]);

        await page.evaluate(film => {
            window.KGFavorites.toggle(film);
        }, other);

        await verifyFavoriteIds([OTHER]);

        await page.evaluate(() =>
            window.KGStartDemoSession("", "MOVEN FT05")
        );

        await expect(profile).toBeVisible();

        await expect(profile.locator(
            "[data-profile-name]"
        )).toHaveText("MOVEN FT05");

        const initial = await state();

        const independentFavorite = (
            await favoriteRecords()
        )[0];

        expect(independentFavorite.id).toBe(OTHER);

        await page.evaluate(id => {
            window.__ft0501641Document =
                "original-favorites-document";

            window.__ft0501641FavoriteEvents = [];

            document.addEventListener(
                "kg:favorite-change",
                event => {
                    if (
                        Number(event.detail?.id) !== id
                    ) return;

                    window.__ft0501641FavoriteEvents.push({
                        id,
                        enabled: event.detail.enabled,
                        mediaType: event.detail.mediaType,
                        favoritesOpen: [
                            ...document.querySelectorAll(
                                "dialog[open]"
                            )
                        ].some(node =>
                            node.querySelector(
                                ".kg-favorites-list"
                            )
                        ),
                        profileOpen:
                            !!document.querySelector(
                                "#kg-profile[open]"
                            )
                    });
                }
            );
        }, ID);

        await verifyProfileCount(1);

        pass("Initial profile favorite count matches independent record");

        // First real entry: global search.

        await searchFromProfile();

        await realClick(searchResult);
        await verifyCard();

        await expectFavorite(false);
        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        pass("Global search opens exact nonfavorite movie");

        await realClick(heart);

        await expectFavorite(true);

        await verifyFavoriteIds([ID,OTHER]);

        const added = (
            await favoriteRecords()
        ).find(record => record.id === ID);

        expect(added.title).toBe(expected.title);

        expect(
            Number.isFinite(
                Date.parse(added.favoritedAt)
            )
        ).toBe(true);

        pass("Real heart adds exactly one movie to shared favorites");

        await verifyIndependent(
            initial, independentFavorite
        );

        pass("Adding favorite preserves bookmarks viewing history and diary");

        await closeCard();
        await closeSearch();

        await reopenProfile();
        await verifyProfileCount(2);

        await openFavorites();

        await verifyFavoritesPage([ID,OTHER]);

        await expect(
            targetFavoriteRow.first()
        ).toBeVisible();

        await expect(
            otherFavoriteRow.first()
        ).toBeVisible();

        await expect(
            favoritesPage.locator(
                ".kg-favorites-list"
            )
        ).toContainText(expected.title);

        pass("Real profile favorite control opens both exact movie records");

        // Second real entry: personal favorites.

        await realClick(
            targetFavoriteRow.first()
        );

        await verifyCard();
        await expectFavorite(true);

        await expect(favoritesPage).toHaveCount(1);
        await expect(profile).toHaveCount(1);

        pass("Favorite collection opens correct card with active heart");

        // Remove through the actual movie card
        // while the personal collection stays open.

        await realClick(heart);

        await expectFavorite(false);

        await verifyFavoriteIds([OTHER]);

        await expect(
            targetFavoriteRow
        ).toHaveCount(0);

        await verifyFavoritesPage([OTHER]);

        pass("Removing favorite updates already open personal collection");

        await verifyProfileCount(1);

        await verifyIndependent(
            initial, independentFavorite
        );

        const removedEvents = await page.evaluate(() =>
            window.__ft0501641FavoriteEvents
        );

        expect(removedEvents).toEqual([
            {
                id: ID,
                enabled: true,
                mediaType: "movie",
                favoritesOpen: false,
                profileOpen: false
            },
            {
                id: ID,
                enabled: false,
                mediaType: "movie",
                favoritesOpen: true,
                profileOpen: true
            }
        ]);

        await closeCard();

        await expect(favoritesPage).toBeVisible();

        await expect(
            otherFavoriteRow.first()
        ).toBeVisible();

        pass("Open profile counter and independent favorite update correctly");

        await closeFavorites();

        // Reuse accepted mobile route:
        // profile -> home -> global search.

        await searchFromProfile();

        await realClick(searchResult);
        await verifyCard();

        await expectFavorite(false);
        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        pass("Global search card reflects removal from personal favorites");

        await realClick(heart);

        await expectFavorite(true);

        await verifyFavoriteIds([ID,OTHER]);

        await verifyIndependent(
            initial, independentFavorite
        );

        pass("Readding movie creates one favorite without duplicate records");

        await closeCard();
        await closeSearch();

        await reopenProfile();
        await verifyProfileCount(2);

        await openFavorites();
        await verifyFavoritesPage([ID,OTHER]);

        await expect(
            targetFavoriteRow.first()
        ).toBeVisible();

        await expect(
            otherFavoriteRow.first()
        ).toBeVisible();

        pass("Reopened personal collection reflects restored favorite without reload");

        await verifyIndependent(
            initial, independentFavorite
        );

        expect(counterSequence).toEqual([
            1,2,1,2
        ]);

        const eventLog = await page.evaluate(() =>
            window.__ft0501641FavoriteEvents
        );

        expect(eventLog).toEqual([
            {
                id: ID,
                enabled: true,
                mediaType: "movie",
                favoritesOpen: false,
                profileOpen: false
            },
            {
                id: ID,
                enabled: false,
                mediaType: "movie",
                favoritesOpen: true,
                profileOpen: true
            },
            {
                id: ID,
                enabled: true,
                mediaType: "movie",
                favoritesOpen: false,
                profileOpen: false
            }
        ]);

        const sameDocument = await page.evaluate(() =>
            window.__ft0501641Document ===
                "original-favorites-document"
        );

        expect(sameDocument).toBe(true);

        const finalState = await state();

        const finalFavorites =
            await favoriteRecords();

        await closeFavorites();

        await expect(dialog).toHaveCount(0);

        expect(errors).toEqual([]);

        console.log(
            "CROSS_SECTION_FAVORITES_EVIDENCE:",
            JSON.stringify({
                target: ID,
                unrelated: OTHER,
                initialFavorites: [
                    independentFavorite.id
                ],
                finalFavorites:
                    finalFavorites.map(record =>
                        record.id
                    ),
                profileCounterSequence:
                    counterSequence,
                events: eventLog,
                sameDocument,
                unrelatedFavoritePreserved:
                    JSON.stringify(
                        finalFavorites.find(
                            record => record.id === OTHER
                        )
                    ) === JSON.stringify(
                        independentFavorite
                    ),
                userStatePreserved:
                    JSON.stringify(finalState) ===
                    JSON.stringify(initial),
                finalBookmarks:
                    numbers(finalState.bookmarks),
                finalWatched:
                    ids(finalState.watched)
            })
        );

        pass("Favorite lifecycle preserves independent data without reload or JavaScript errors");

        expect(checks).toBe(12);

        console.log(
            "MOVIE_CARD_CROSS_SECTION_FAVORITES_CHECKS: " +
            checks
        );

        console.log(
            "RESULT: MOVIE_CARD_CROSS_SECTION_FAVORITES_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
