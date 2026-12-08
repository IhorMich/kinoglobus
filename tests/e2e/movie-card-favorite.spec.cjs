"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card direct favorite action",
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
            "ft0501541Initialized"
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
            "ft0501541Initialized", "1"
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

    const favorite = card.locator(
        `[data-kg-favorite="${ID}"]`
    );

    const favoriteRecords = () => page.evaluate(() =>
        window.KGFavorites.list()
            .map(record => ({
                ...record,
                id: Number(record.id)
            }))
            .sort((a,b) => a.id - b.id)
    );

    async function favoriteRecord(id) {
        return (await favoriteRecords()).find(
            record => record.id === id
        );
    }

    async function expectFavorite(value) {
        await expect(favorite).toHaveCount(1);
        await expect(favorite).toBeVisible();
        await expect(favorite).toBeEnabled();

        await expect(favorite).toHaveAttribute(
            "aria-pressed", String(value)
        );

        await expect(favorite).toHaveAttribute(
            "aria-label",
            value
                ? "Убрать из любимых"
                : "Добавить в любимые"
        );

        expect(await page.evaluate(
            id => window.KGFavorites.has(id), ID
        )).toBe(value);

        expect(
            (await favoriteRecords()).map(
                record => record.id
            )
        ).toEqual(value ? [ID, OTHER] : [OTHER]);
    }

    async function expectOtherFavorite(reference) {
        expect(await favoriteRecord(OTHER))
            .toEqual(reference);
    }

    async function readFavoriteEvents() {
        return page.evaluate(() =>
            window.__ft0501541FavoriteEvents
        );
    }

    async function clickFavorite(value) {
        const beforeEvents = await readFavoriteEvents();

        await favorite.click();

        await expectFavorite(value);

        await expect.poll(
            readFavoriteEvents
        ).toEqual([
            ...beforeEvents,
            {
                id: ID,
                enabled: value,
                mediaType: "movie"
            }
        ]);
    }

    async function readTargetFavorite() {
        const saved = await favoriteRecord(ID);

        expect(saved).toBeTruthy();
        expect(saved.id).toBe(ID);
        expect(saved.title).toBe(expected.title);

        expect(Number.isFinite(
            Date.parse(saved.favoritedAt)
        )).toBe(true);

        return saved;
    }

    try {
        // Observe production events without replacing
        // any production function or click handler.

        await page.addInitScript(() => {
            window.__ft0501541FavoriteEvents = [];

            document.addEventListener(
                "kg:favorite-change",
                event => {
                    window.__ft0501541FavoriteEvents.push({
                        id: Number(event.detail.id),
                        enabled: event.detail.enabled,
                        mediaType: event.detail.mediaType
                    });
                }
            );
        });

        const pageResponse = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(pageResponse.status()).toBe(200);

        await waitReady();

        await page.waitForFunction(() =>
            typeof window.KGFavorites?.has === "function" &&
            typeof window.KGFavorites?.list === "function" &&
            typeof window.KGFavorites?.toggle === "function"
        );

        // Seed an unrelated favorite as a protected
        // control record. This is setup only.
        // All target movie changes use real buttons.

        expect(await favoriteRecords()).toEqual([]);

        expect(await page.evaluate(
            film => window.KGFavorites.toggle(film),
            other
        )).toBe(true);

        const protectedFavorite =
            await favoriteRecord(OTHER);

        expect(protectedFavorite).toBeTruthy();
        expect(protectedFavorite.id).toBe(OTHER);

        await openCard();

        const initial = await state();

        expect(ids(initial.watched)).toEqual([OTHER]);

        expect(numbers(initial.bookmarks))
            .toEqual([ID, OTHER]);

        await expectWatched(false);
        await expectFavorite(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        pass("Correct initial unwatched and nonfavorite card");

        // Add selected movie through the real heart.

        await clickFavorite(true);

        const firstFavorite =
            await readTargetFavorite();

        pass("Real heart adds correct unique movie and emits event");

        expect(await state()).toEqual(initial);

        await expectOtherFavorite(protectedFavorite);

        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        pass("Adding favorite preserves bookmarks and viewing history");

        await reloadCard();

        await expectFavorite(true);

        expect(await favoriteRecord(ID))
            .toEqual(firstFavorite);

        await expectOtherFavorite(protectedFavorite);

        expect(await state()).toEqual(initial);

        pass("Favorite metadata and button state survive reload");

        // Removal is immediate under the existing
        // production favorites contract.

        await clickFavorite(false);

        await expect(removal).toHaveCount(0);

        expect(await favoriteRecord(ID))
            .toBeUndefined();

        pass("Real heart removes selected favorite and emits event");

        expect(await state()).toEqual(initial);

        await expectOtherFavorite(protectedFavorite);

        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        pass("Removing favorite preserves unrelated records");

        await reloadCard();

        await expectFavorite(false);

        await expectOtherFavorite(protectedFavorite);

        expect(await state()).toEqual(initial);

        pass("Removed favorite remains removed after reload");

        // Favorite status must coexist with first
        // viewing and the bookmark lifecycle.

        await clickFavorite(true);

        const beforeViewingFavorite =
            await readTargetFavorite();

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

        await expectWatched(true);
        await expectFavorite(true);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        const completed = await state();

        expect(ids(completed.watched))
            .toEqual([ID, OTHER]);

        expect(numbers(completed.bookmarks))
            .toEqual([OTHER]);

        expect(completed.details[ID])
            .toBeUndefined();

        expect(completed.diary[ID]).toBeTruthy();

        expect(await favoriteRecord(ID))
            .toEqual(beforeViewingFavorite);

        await expectOtherFavorite(protectedFavorite);

        pass("Confirming viewing preserves favorite but removes bookmark");

        // Remove a watched movie from favorites.

        await clickFavorite(false);

        await expectWatched(true);

        expect(await state()).toEqual(completed);

        await expectOtherFavorite(protectedFavorite);

        pass("Removing watched favorite preserves viewing and diary");

        // Re-add the watched movie to favorites.

        await clickFavorite(true);

        const finalFavorite =
            await readTargetFavorite();

        await expectWatched(true);

        expect(await state()).toEqual(completed);

        await expectOtherFavorite(protectedFavorite);

        pass("Watched movie can be added to favorites again");

        await reloadCard();

        await expectFavorite(true);
        await expectWatched(true);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        expect(await favoriteRecord(ID))
            .toEqual(finalFavorite);

        await expectOtherFavorite(protectedFavorite);

        const finalState = await state();

        expect(finalState).toEqual(completed);

        await expectUnrelatedPreserved(initial);

        console.log(
            "FAVORITE_ACTION_EVIDENCE:",
            JSON.stringify({
                target: ID,
                unrelated: OTHER,
                savedMovieId: finalFavorite.id,
                savedMovieTitle: finalFavorite.title,
                finalFavorites:
                    (await favoriteRecords()).map(
                        record => record.id
                    ),
                finalWatched: ids(finalState.watched),
                finalBookmarks:
                    numbers(finalState.bookmarks),
                diaryPreserved:
                    JSON.stringify(finalState.diary) ===
                    JSON.stringify(completed.diary),
                unrelatedFavoritePreserved:
                    JSON.stringify(
                        await favoriteRecord(OTHER)
                    ) === JSON.stringify(
                        protectedFavorite
                    ),
                favoriteTimestampPreserved:
                    (await favoriteRecord(ID))
                        .favoritedAt ===
                        finalFavorite.favoritedAt
            })
        );

        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);

        pass("Favorite and watched states persist independently after reload");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(12);

        console.log(
            "MOVIE_CARD_FAVORITE_CHECKS: " + checks
        );

        console.log(
            "RESULT: MOVIE_CARD_FAVORITE_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
