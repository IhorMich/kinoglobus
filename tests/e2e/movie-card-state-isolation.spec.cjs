"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card cross-movie state isolation",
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
            "ft0501671Initialized"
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
            "ft0501671Initialized", "1"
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


    const SECOND = 910006;

    const secondUrl = new URL(
        `https://api.themoviedb.org/3/movie/${SECOND}`
    );

    secondUrl.search = new URLSearchParams({
        api_key: "moven-test-key",
        language: "ru-RU"
    });

    const secondResponse = await mock.dispatch({
        url: secondUrl.href,
        method: "GET",
        headers: {}
    });

    expect(secondResponse.status).toBe(200);

    const secondExpected =
        typeof secondResponse.body === "string"
            ? JSON.parse(secondResponse.body)
            : secondResponse.body;

    expect(secondExpected.id).toBe(SECOND);
    expect(secondExpected.adult).toBe(false);
    expect(secondExpected.title).toBeTruthy();
    expect(secondExpected.title).not.toBe(expected.title);

    expect(
        secondExpected.production_countries.some(
            country => country.iso_3166_1 === "FR"
        )
    ).toBe(true);

    const secondFilm = {
        ...secondExpected,
        id: SECOND,
        cc: "FR",
        _cc: "FR",
        countries: ["FR"],
        origin_country: ["FR"],
        productionCountries: ["FR"],
        year: Number(
            secondExpected.release_date.slice(0,4)
        ),
        genre_ids: secondExpected.genres.map(
            genre => genre.id
        )
    };

    const trace = [];

    function activeCard(id) {
        return dialog.locator(
            `.kg-film-detail[data-selected-film="${id}"]`
        );
    }

    function controls(id) {
        const current = activeCard(id);

        return {
            watched: current.locator(
                `[data-film-watched="${id}"]`
            ),
            bookmark: current.locator(
                `[data-kg-bookmark="${id}"]`
            ),
            favorite: current.locator(
                `[data-kg-favorite="${id}"]`
            )
        };
    }

    async function clickControl(locator) {
        await expect(locator).toHaveCount(1);
        await expect(locator).toBeVisible();
        await expect(locator).toBeEnabled();

        await locator.scrollIntoViewIfNeeded();
        await locator.click();
    }

    async function openControlledMovie(item) {
        expect(await dialog.count()).toBe(0);

        await page.evaluate(movie => {
            void window.KGFilmCard.openDialog(movie);
        }, item);

        await expect(dialog).toHaveCount(1);

        const current = activeCard(item.id);

        await expect(current).toBeVisible();

        await expect.poll(() =>
            current.evaluate(element =>
                window.KGFilmCard.modelFor(element)
                    ._detailsLoaded
            ), {timeout:15000}
        ).toBe(true);

        await expect(current.locator(
            "[data-kg-film-title]"
        )).toHaveText(item.title);

        expect(await current.evaluate(element =>
            Number(
                window.KGFilmCard.modelFor(element).id
            )
        )).toBe(item.id);

        await expect(dialog.locator(
            ".kg-film-detail"
        ).filter({
            has: page.locator("[data-kg-film-title]")
        })).toHaveCount(1);
    }

    async function closeControlledMovie() {
        await clickControl(dialog.locator(
            "[data-kg-film-back]"
        ));

        await expect(dialog).toHaveCount(0);
    }

    const favoriteRecords = () => page.evaluate(() =>
        window.KGFavorites.list()
    );

    const otherStores = () => page.evaluate(() => ({
        reviews: JSON.parse(
            localStorage.getItem("kgReviews.v1") ||
            "null"
        ),
        follows: JSON.parse(
            localStorage.getItem("kg.releaseFollows.v1") ||
            "null"
        ),
        rewatch: [
            ...Array.from(
                {length:localStorage.length},
                (_,i) => localStorage.key(i)
            )
        ].filter(key =>
            /rewatch/i.test(key)
        ).sort().map(key => [
            key, localStorage.getItem(key)
        ])
    }));

    async function movieState(id) {
        const shared = await state();

        const favorites = (
            await favoriteRecords()
        ).filter(record =>
            Number(record.id) === id
        );

        return {
            watchedRecords:
                shared.watched.filter(record =>
                    Number(record.id) === id
                ),
            seen:
                shared.seen.map(Number).includes(id),
            bookmarked:
                shared.bookmarks.map(Number).includes(id),
            bookmarkRecord:
                shared.details[id] ?? null,
            viewingNote:
                shared.diary[id] ?? null,
            favorites
        };
    }

    async function flags(id) {
        const current = await movieState(id);

        expect(current.watchedRecords.length)
            .toBeLessThanOrEqual(1);

        expect(current.favorites.length)
            .toBeLessThanOrEqual(1);

        return [
            current.watchedRecords.length === 1,
            current.bookmarked,
            current.favorites.length === 1
        ];
    }

    async function verifyFlags(id, wanted) {
        const actions = controls(id);

        await expect(actions.watched).toHaveAttribute(
            "aria-pressed", String(wanted[0])
        );

        await expect(actions.bookmark).toHaveAttribute(
            "aria-pressed", String(wanted[1])
        );

        await expect(actions.favorite).toHaveAttribute(
            "aria-pressed", String(wanted[2])
        );

        await expect.poll(() => flags(id))
            .toEqual(wanted);

        expect(await page.evaluate(id => ({
            watched: window.KGIsFilmWatched(id),
            favorite: window.KGFavorites.has(id)
        }),id)).toEqual({
            watched: wanted[0],
            favorite: wanted[2]
        });
    }

    async function capture(step) {
        trace.push({
            step,
            a: await flags(ID),
            b: await flags(SECOND),
            c: await flags(OTHER)
        });
    }

    async function confirmViewing(item) {
        await clickControl(
            controls(item.id).watched
        );

        await expect(sheet).toBeVisible();

        await expect(sheet.locator(
            "#kg-vn-title"
        )).toContainText(item.title);

        await clickControl(sheet.locator(
            '[data-date-preset="today"]'
        ));

        await clickControl(sheet.locator(
            'button[type="submit"]'
        ));

        await expect(sheet).toHaveCount(0);

        await expect.poll(async () =>
            (await movieState(item.id))
                .watchedRecords.length
        ).toBe(1);

        const saved = await movieState(item.id);

        expect(saved.seen).toBe(true);

        expect(Number(saved.viewingNote.film.id))
            .toBe(item.id);

        expect(saved.bookmarked).toBe(false);
        expect(saved.bookmarkRecord).toBeNull();
    }

    try {
        const pageResponse = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(pageResponse.status()).toBe(200);

        await waitReady();

        await page.waitForFunction(() =>
            typeof window.KGFavorites?.list
                === "function"
        );

        // Independent favorite fixture.
        // No subsequent state changes use controllers.

        expect(await favoriteRecords()).toEqual([]);

        await page.evaluate(item => {
            window.KGFavorites.toggle(item);
        }, other);

        await page.evaluate(() => {
            window.__ft0501671Document =
                "original-state-isolation-document";
        });

        const initial = await state();

        const independent = await movieState(OTHER);

        const initialOtherStores = await otherStores();

        expect(ids(initial.watched)).toEqual([OTHER]);
        expect(initial.visited).toEqual({ES:1});

        expect(await flags(ID)).toEqual(
            [false,true,false]
        );

        expect(await flags(SECOND)).toEqual(
            [false,false,false]
        );

        expect(await flags(OTHER)).toEqual(
            [true,true,true]
        );

        await openControlledMovie(film);

        await verifyFlags(
            ID,[false,true,false]
        );

        await closeControlledMovie();

        await openControlledMovie(secondFilm);

        await verifyFlags(
            SECOND,[false,false,false]
        );

        await closeControlledMovie();

        await capture("initial");

        pass("Distinct movie identities expose independent initial controls");

        // A: add to favorites.

        const initialSecond =
            await movieState(SECOND);

        await openControlledMovie(film);

        await clickControl(
            controls(ID).favorite
        );

        await verifyFlags(
            ID,[false,true,true]
        );

        expect(await movieState(SECOND))
            .toEqual(initialSecond);

        expect(await movieState(OTHER))
            .toEqual(independent);

        await capture("favorite-a");

        pass("Adding favorite to movie A does not alter movie B or C");

        const aFavorite = await movieState(ID);

        await closeControlledMovie();

        // B: add bookmark.

        await openControlledMovie(secondFilm);

        await clickControl(
            controls(SECOND).bookmark
        );

        await verifyFlags(
            SECOND,[false,true,false]
        );

        expect(await movieState(ID))
            .toEqual(aFavorite);

        expect(await movieState(OTHER))
            .toEqual(independent);

        await capture("bookmark-b");

        pass("Bookmarking movie B preserves exact movie A records");

        // B: add favorite.

        await clickControl(
            controls(SECOND).favorite
        );

        await verifyFlags(
            SECOND,[false,true,true]
        );

        expect(await movieState(ID))
            .toEqual(aFavorite);

        expect(await movieState(OTHER))
            .toEqual(independent);

        await capture("favorite-b");

        pass("Both favorite records coexist without identity collision");

        const bBeforeViewing =
            await movieState(SECOND);

        await closeControlledMovie();

        // A: confirm viewing.

        await openControlledMovie(film);

        await verifyFlags(
            ID,[false,true,true]
        );

        await confirmViewing(film);

        await verifyFlags(
            ID,[true,false,true]
        );

        expect(await movieState(SECOND))
            .toEqual(bBeforeViewing);

        expect(await movieState(OTHER))
            .toEqual(independent);

        expect((await state()).visited)
            .toEqual({ES:1,IT:1});

        await capture("watch-a");

        pass("Viewing movie A removes only its own bookmark");

        const aViewed = await movieState(ID);

        await closeControlledMovie();

        // B must still be unwatched and saved.

        await openControlledMovie(secondFilm);

        await verifyFlags(
            SECOND,[false,true,true]
        );

        expect(await movieState(SECOND))
            .toEqual(bBeforeViewing);

        expect(await movieState(ID))
            .toEqual(aViewed);

        await capture("reopen-b");

        pass("Switching to movie B preserves its distinct watched state");

        // B: confirm independent viewing.

        await confirmViewing(secondFilm);

        await verifyFlags(
            SECOND,[true,false,true]
        );

        expect(await movieState(ID))
            .toEqual(aViewed);

        expect(await movieState(OTHER))
            .toEqual(independent);

        expect(ids((await state()).watched))
            .toEqual([ID,SECOND,OTHER]);

        expect((await state()).visited)
            .toEqual({ES:1,IT:1,FR:1});

        await capture("watch-b");

        pass("Viewing movie B creates distinct history and geographic record");

        // A watched film may be bookmarked
        // for a future repeat viewing.

        await clickControl(
            controls(SECOND).bookmark
        );

        await verifyFlags(
            SECOND,[true,true,true]
        );

        expect(await movieState(ID))
            .toEqual(aViewed);

        expect(await movieState(OTHER))
            .toEqual(independent);

        await capture("rewatch-bookmark-b");

        pass("Repeat viewing bookmark belongs only to movie B");

        // B: remove favorite, preserving A.

        await clickControl(
            controls(SECOND).favorite
        );

        await verifyFlags(
            SECOND,[true,true,false]
        );

        expect(await movieState(ID))
            .toEqual(aViewed);

        expect(await movieState(OTHER))
            .toEqual(independent);

        await capture("unfavorite-b");

        pass("Removing favorite from movie B preserves movie A favorite and viewing");

        // Cancellation must preserve every record.

        const beforeCancel = await state();

        const favoritesBeforeCancel =
            await favoriteRecords();

        await clickControl(
            controls(SECOND).watched
        );

        await expect(removal).toBeVisible();

        await expect(removal).toContainText(
            secondExpected.title
        );

        await clickControl(removal.locator(
            "[data-removal-cancel]"
        ));

        await expect(removal).toHaveCount(0);

        await verifyFlags(
            SECOND,[true,true,false]
        );

        expect(await state()).toEqual(beforeCancel);

        expect(await favoriteRecords())
            .toEqual(favoritesBeforeCancel);

        await capture("cancel-unwatch-b");

        pass("Cancelled removal of movie B preserves all movie records");

        // B: confirm removal of watched status.

        await clickControl(
            controls(SECOND).watched
        );

        await expect(removal).toBeVisible();

        await expect(removal).toContainText(
            secondExpected.title
        );

        await clickControl(removal.locator(
            "[data-removal-confirm]"
        ));

        await expect(removal).toHaveCount(0);

        await verifyFlags(
            SECOND,[false,true,false]
        );

        expect(await movieState(ID))
            .toEqual(aViewed);

        expect(await movieState(OTHER))
            .toEqual(independent);

        expect(ids((await state()).watched))
            .toEqual([ID,OTHER]);

        expect((await state()).visited)
            .toEqual({ES:1,IT:1});

        expect(await page.evaluate(id =>
            window.KGIsFilmWatched(id),SECOND
        )).toBe(false);

        await capture("unwatch-b");

        pass("Removing movie B viewing preserves movie A history and movie B bookmark");

        const bFinal = await movieState(SECOND);

        await closeControlledMovie();

        // Reopen both cards in the same document.

        await openControlledMovie(film);

        await verifyFlags(
            ID,[true,false,true]
        );

        expect(await movieState(ID))
            .toEqual(aViewed);

        await closeControlledMovie();

        await openControlledMovie(secondFilm);

        await verifyFlags(
            SECOND,[false,true,false]
        );

        expect(await movieState(SECOND))
            .toEqual(bFinal);

        await closeControlledMovie();

        const finalState = await state();

        await expectUnrelatedPreserved(initial);

        expect(await movieState(OTHER))
            .toEqual(independent);

        expect(await otherStores())
            .toEqual(initialOtherStores);

        expect(ids(finalState.watched))
            .toEqual([ID,OTHER]);

        expect(numbers(finalState.seen))
            .toEqual([ID,OTHER]);

        expect(numbers(finalState.bookmarks))
            .toEqual([SECOND,OTHER]);

        const finalFavoriteIds = (
            await favoriteRecords()
        ).map(item => Number(item.id))
            .sort((a,b) => a-b);

        expect(finalFavoriteIds)
            .toEqual([ID,OTHER]);

        const sameDocument = await page.evaluate(() =>
            window.__ft0501671Document ===
                "original-state-isolation-document"
        );

        expect(sameDocument).toBe(true);

        expect(errors).toEqual([]);

        await capture("final");

        console.log(
            "MOVIE_STATE_ISOLATION_EVIDENCE:",
            JSON.stringify({
                movieA: ID,
                movieB: SECOND,
                movieC: OTHER,
                trace,
                finalWatched:
                    ids(finalState.watched),
                finalBookmarks:
                    numbers(finalState.bookmarks),
                finalFavorites:
                    finalFavoriteIds,
                finalVisited:
                    finalState.visited,
                sameDocument,
                independentMoviePreserved:
                    JSON.stringify(await movieState(OTHER)) ===
                    JSON.stringify(independent),
                movieAViewedRecordPreserved:
                    JSON.stringify(await movieState(ID)) ===
                    JSON.stringify(aViewed),
                independentStoresPreserved:
                    JSON.stringify(await otherStores()) ===
                    JSON.stringify(initialOtherStores),
                finalOpenMovieDialogs:
                    await dialog.count()
            })
        );

        pass("Reopened movie cards retain independent states without reload or JavaScript errors");

        expect(checks).toBe(12);

        console.log(
            "MOVIE_CARD_STATE_ISOLATION_CHECKS: " +
            checks
        );

        console.log(
            "RESULT: MOVIE_CARD_STATE_ISOLATION_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
