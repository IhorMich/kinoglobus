"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card HTTP 503 recovery",
async ({page, context}) => {

    test.setTimeout(120000);

    const ID = 991510;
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


    const REFERENCE_ID = 910001;

    let failureMode = false;

    const requests = [];
    const deliveredResponses = [];

    const baseMock = createCatalogHttpMock();

    const mock = {
        ...baseMock,

        async dispatch(request) {
            const url = new URL(request.url);

            const path = `/3/movie/${ID}`;

            if (
                url.pathname !== path &&
                !url.pathname.startsWith(path + "/")
            ) {
                return baseMock.dispatch(request);
            }

            const isDetails = url.pathname === path;

            if (isDetails && failureMode) {
                requests.push({
                    phase: "unavailable",
                    status: 503,
                    id: ID
                });

                return {
                    status: 503,
                    headers: {
                        "content-type": "application/json"
                    },
                    body: JSON.stringify({
                        success: false,
                        status_message:
                            "Controlled temporary service failure"
                    })
                };
            }

            url.pathname = url.pathname.replace(
                path,
                `/3/movie/${REFERENCE_ID}`
            );

            const response = await baseMock.dispatch({
                ...request,
                url: url.href
            });

            if (!isDetails || response.status !== 200) {
                return response;
            }

            const body =
                typeof response.body === "string"
                    ? JSON.parse(response.body)
                    : response.body;

            if (Number(body.id) !== REFERENCE_ID) {
                throw new Error(
                    "Incorrect reference movie"
                );
            }

            const headers = {...response.headers};

            for (const key of Object.keys(headers)) {
                if (key.toLowerCase() === "content-length") {
                    delete headers[key];
                }
            }

            requests.push({
                phase: "available",
                status: 200,
                id: ID
            });

            return {
                ...response,
                headers,
                body: typeof response.body === "string"
                    ? JSON.stringify({...body,id:ID})
                    : {...body,id:ID}
            };
        }
    };

    page.on("response", response => {
        const url = new URL(response.url());

        if (
            url.hostname === "api.themoviedb.org" &&
            url.pathname === `/3/movie/${ID}`
        ) {
            deliveredResponses.push(
                response.status()
            );
        }
    });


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
            "ft050171Initialized"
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
            "ft050171Initialized", "1"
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


    const preliminary = {
        ...film,
        title: "Предварительное название FT05 Recovery",
        overview: "",
        release_date: "1970-01-01",
        year: 1970,
        runtime: 60,
        vote_average: 4.1,
        vote_count: 21
    };

    const description = card.locator(
        "[data-kg-film-description]"
    );

    const title = card.locator(
        "[data-kg-film-title]"
    );

    const model = () => card.evaluate(element => {
        const current =
            window.KGFilmCard.modelFor(element);

        return {
            id: Number(current.id),
            title: current.title,
            overview: current.overview,
            release_date: current.release_date,
            runtime: current.runtime,
            average: current.average,
            votes: current.votes,
            loaded: current._detailsLoaded,
            trailerStatus: current._trailerStatus
        };
    });

    async function openPreliminary() {
        await expect(dialog).toHaveCount(0);

        await page.evaluate(item => {
            void window.KGFilmCard.openDialog(item);
        }, preliminary);

        await expect(dialog).toHaveCount(1);
        await expect(card).toBeVisible();

        expect((await model()).id).toBe(ID);
    }

    async function closeMovie() {
        const back = dialog.locator(
            "[data-kg-film-back]"
        );

        await expect(back).toHaveCount(1);
        await expect(back).toBeEnabled();

        await back.scrollIntoViewIfNeeded();
        await back.click();

        await expect(dialog).toHaveCount(0);
    }

    async function settled() {
        await expect.poll(async () => {
            const current = await model();

            return current.loaded === true &&
                current.trailerStatus !== "loading";
        }, {timeout:15000}).toBe(true);
    }

    try {
        const pageResponse = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(pageResponse.status()).toBe(200);

        await waitReady();

        const initial = await state();

        const initialFavorites = await page.evaluate(
            () => window.KGFavorites.list()
        );

        await page.evaluate(() => {
            window.__ft050171Document =
                "original-recovery-document";
        });

        // Exclude the fixture-building dispatch.
        requests.length = 0;

        failureMode = true;

        await openPreliminary();

        pass("Movie card opens with preliminary identity during API outage");

        await expect.poll(() =>
            deliveredResponses.includes(503)
        ).toBe(true);

        expect(requests.some(item =>
            item.id === ID &&
            item.phase === "unavailable" &&
            item.status === 503
        )).toBe(true);

        pass("Actual browser metadata request receives controlled HTTP 503");

        await settled();

        await expect(description.getByText(
            "Не удалось загрузить описание.",
            {exact:true}
        )).toBeVisible();

        const failed = await model();

        expect(failed.loaded).toBe(true);
        expect(failed.trailerStatus).toBe("missing");

        pass("Failed metadata loading settles with explicit fallback description");

        await expect(title).toHaveText(
            preliminary.title
        );

        expect(failed.id).toBe(ID);
        expect(failed.release_date).toBe("1970-01-01");
        expect(failed.runtime).toBe(60);
        expect(failed.average).toBe(4.1);
        expect(failed.votes).toBe(21);

        pass("HTTP failure preserves all available preliminary movie metadata");

        await expect(watched).toBeVisible();
        await expect(watched).toBeEnabled();

        await expect(bookmark).toBeVisible();
        await expect(bookmark).toBeEnabled();

        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed","true"
        );

        expect(await state()).toEqual(initial);

        pass("Failed card keeps available user controls and preserves shared state");

        await page.evaluate(id => {
            const element = document.querySelector(
                `.kg-film-detail[data-selected-film="${id}"]`
            );

            window.__ft050171FailedNode = element;

            window.__ft050171FailedModel =
                window.KGFilmCard.modelFor(element);
        },ID);

        await closeMovie();

        await expect.poll(() => page.evaluate(() =>
            window.__ft050171FailedNode.isConnected
        )).toBe(false);

        pass("Failed movie card closes normally without leaving an active dialog");

        const failureRequests = requests.filter(
            item => item.phase === "unavailable"
        ).length;

        expect(failureRequests).toBeGreaterThan(0);

        // Restore only the controlled API response.
        // Do not reload or clear application caches.

        failureMode = false;

        await openPreliminary();

        await expect.poll(() =>
            deliveredResponses.includes(200),
            {timeout:15000}
        ).toBe(true);

        expect(requests.some(item =>
            item.phase === "available" &&
            item.status === 200 &&
            item.id === ID
        )).toBe(true);

        await settled();

        pass("Reopening after API recovery sends a new successful metadata request");

        const recovered = await model();

        await expect(title).toHaveText(
            expected.title
        );

        await expect(description.getByText(
            expected.overview,
            {exact:true}
        )).toBeVisible();

        expect(recovered.id).toBe(ID);

        expect(recovered.release_date)
            .toBe(expected.release_date);

        expect(recovered.runtime)
            .toBe(expected.runtime);

        expect(recovered.average)
            .toBe(expected.vote_average);

        expect(recovered.votes)
            .toBe(expected.vote_count);

        pass("Recovered movie card displays exact API metadata");

        const oldModelPreserved =
            await page.evaluate(() => {
                const previous =
                    window.__ft050171FailedModel;

                const current = document.querySelector(
                    `[data-selected-film="${previous.id}"]`
                );

                return {
                    oldDisconnected:
                        !window.__ft050171FailedNode
                            .isConnected,
                    distinctModel:
                        window.KGFilmCard.modelFor(current)
                            !== previous,
                    oldTitle: previous.title,
                    oldDate: previous.release_date,
                    oldDescription: previous.overview
                };
            });

        expect(oldModelPreserved).toEqual({
            oldDisconnected: true,
            distinctModel: true,
            oldTitle: preliminary.title,
            oldDate: "1970-01-01",
            oldDescription:
                "Не удалось загрузить описание."
        });

        pass("Recovery creates independent model and preserves closed failed model");

        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed","true"
        );

        await closeMovie();

        expect(await state()).toEqual(initial);

        await expectUnrelatedPreserved(initial);

        expect(await page.evaluate(
            () => window.KGFavorites.list()
        )).toEqual(initialFavorites);

        const sameDocument = await page.evaluate(() =>
            window.__ft050171Document ===
                "original-recovery-document"
        );

        expect(sameDocument).toBe(true);
        expect(errors).toEqual([]);

        console.log(
            "HTTP_RECOVERY_EVIDENCE:",
            JSON.stringify({
                target: ID,
                failureRequests,
                requests,
                deliveredResponses,
                failed,
                recovered,
                oldModelPreserved,
                sameDocument,
                userStatePreserved:
                    JSON.stringify(await state()) ===
                    JSON.stringify(initial),
                finalOpenDialogs:
                    await dialog.count()
            })
        );

        pass("HTTP recovery preserves independent user data without reload or JavaScript errors");

        expect(checks).toBe(10);

        console.log(
            "MOVIE_CARD_API_RECOVERY_CHECKS: " +
            checks
        );

        console.log(
            "RESULT: MOVIE_CARD_API_RECOVERY_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
