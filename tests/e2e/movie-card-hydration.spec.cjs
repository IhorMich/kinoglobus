"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card asynchronous hydration",
async ({page, context}) => {

    test.setTimeout(120000);

    const REFERENCE_ID = 910001;
    const ID = 991501;

    const errors = [];
    const detailRequests = [];

    let checks = 0;
    let released = false;
    let releaseDetails;

    const detailGate = new Promise(resolve => {
        releaseDetails = resolve;
    });

    function release() {
        released = true;
        releaseDetails();
    }

    function pass(message) {
        checks++;
        console.log("PASS: " + message);
    }

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    const base = createCatalogHttpMock();

    const fixtureURL = new URL(
        `https://api.themoviedb.org/3/movie/${REFERENCE_ID}`
    );

    fixtureURL.search = new URLSearchParams({
        api_key: "moven-test-key",
        language: "ru-RU"
    });

    const fixtureResponse = await base.dispatch({
        url: fixtureURL.href,
        method: "GET",
        headers: {}
    });

    expect(fixtureResponse.status).toBe(200);

    const expected =
        typeof fixtureResponse.body === "string"
        ? JSON.parse(fixtureResponse.body)
        : fixtureResponse.body;

    expect(expected.id).toBe(REFERENCE_ID);
    expect(expected.title).toBe("Итальянский фронтир");
    expect(expected.runtime).toBe(110);
    expect(expected.vote_average).toBe(8.2);
    expect(expected.vote_count).toBe(1200);

    // Independent identity prevents earlier background
    // requests from warming the details cache.

    const source = {
        ...expected,
        id: ID,
        adult: false,
        title: "Предварительное название FT05",
        original_title: "Initial Movie FT05",
        overview: "Предварительное описание FT05.",
        release_date: "1970-01-01",
        runtime: 60,
        vote_average: 4.1,
        vote_count: 21,
        genre_ids: expected.genres.map(genre => genre.id),
        _cc: "IT"
    };

    const mock = {
        async dispatch(input) {
            const url = new URL(input.url);

            const prefix = `/3/movie/${ID}`;

            const controlled =
                url.pathname === prefix ||
                url.pathname.startsWith(prefix + "/");

            if (!controlled) {
                return base.dispatch(input);
            }

            const isDetail = url.pathname === prefix;

            let entry;

            if (isDetail) {
                entry = {
                    path: url.pathname,
                    language: url.searchParams.get("language"),
                    held: !released,
                    status: null
                };

                detailRequests.push(entry);

                await detailGate;
            }

            url.pathname =
                `/3/movie/${REFERENCE_ID}` +
                url.pathname.slice(prefix.length);

            const result = await base.dispatch({
                ...input,
                url: url.href
            });

            if (entry) {
                entry.status = result.status;
            }

            if (result.status !== 200) {
                return result;
            }

            const data =
                typeof result.body === "string"
                ? JSON.parse(result.body)
                : structuredClone(result.body);

            if (isDetail) {
                expect(data.id).toBe(REFERENCE_ID);
            }

            if (data.id === REFERENCE_ID) {
                data.id = ID;
            }

            const headers = {...result.headers};

            for (const key of Object.keys(headers)) {
                if (key.toLowerCase() === "content-length") {
                    delete headers[key];
                }
            }

            return {
                ...result,
                headers,
                body: JSON.stringify(data)
            };
        }
    };

    await installHttpMock(context, {mock});

    await page.addInitScript(origin => {
        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );
    }, LOCAL_ORIGIN);

    try {
        const response = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0, {timeout: 15000});

        await expect.poll(() => page.evaluate(() =>
            typeof window.KGFilmCard?.openDialog
        )).toBe("function");

        pass("Application ready with real card controller");

        const dialog = page.locator(
            "dialog.kg-film-dialog[open]"
        );

        const card = dialog.locator(
            `.kg-film-detail[data-selected-film="${ID}"]`
        );

        // Invoke the existing production controller.
        // No production functions are replaced.

        await page.evaluate(film => {
            void window.KGFilmCard.openDialog(film);
        }, source);

        await expect(dialog).toHaveCount(1, {
            timeout: 15000
        });

        await expect(card).toBeVisible();

        expect(released).toBe(false);

        pass("Movie card opens before API response");

        await expect.poll(
            () => detailRequests.length,
            {timeout: 15000}
        ).toBeGreaterThan(0);

        expect(detailRequests.every(
            request => request.held &&
                       request.status === null
        )).toBe(true);

        expect(await card.evaluate(element =>
            window.KGFilmCard.modelFor(element)
                ._detailsLoaded
        )).toBe(false);

        pass("Details request held and model pending");

        const title = card.locator(
            "[data-kg-film-title]"
        );

        const description = card.locator(
            "[data-kg-film-description] p"
        );

        const summary = card.locator(
            '[data-film-part="summary"]'
        );

        const rating = card.locator(
            "[data-kg-film-rating]"
        );

        await expect(title).toHaveText(source.title);

        await expect(description).toContainText(
            source.overview
        );

        await expect(summary).toContainText("1970");
        await expect(summary).toContainText("60 мин");
        await expect(rating).toContainText("4,1 TMDB");

        pass("Initial movie data displayed while loading");

        const watched = card.locator(
            `[data-film-watched="${ID}"]`
        );

        const bookmark = card.locator(
            `[data-kg-bookmark="${ID}"]`
        );

        await expect(watched).toBeEnabled();
        await expect(bookmark).toBeEnabled();

        await watched.focus();

        await expect(watched).toBeFocused();

        const initialNodes = await card.evaluate(element => {
            const providers = element.querySelector(
                '[data-film-part="providers"]'
            );

            const related = element.querySelector(
                '[data-film-part="related"]'
            );

            window.__ft050141Nodes = {
                card: element,
                providers,
                related
            };

            return {
                card: element.isConnected,
                providers: Boolean(providers),
                related: Boolean(related)
            };
        });

        expect(initialNodes).toEqual({
            card: true,
            providers: true,
            related: true
        });

        pass("Initial controls and protected sections available");

        // Explicitly release the controlled HTTP response.
        release();

        await expect.poll(
            () => detailRequests.some(
                request => request.held &&
                           request.status === 200
            ),
            {timeout: 15000}
        ).toBe(true);

        await expect.poll(
            () => card.evaluate(element =>
                window.KGFilmCard.modelFor(element)
                    ._detailsLoaded
            ),
            {timeout: 15000}
        ).toBe(true);

        pass("Released API response hydrates the movie model");

        await expect(title).toHaveText(expected.title);

        await expect(description).toContainText(
            expected.overview
        );

        await expect(title).not.toHaveText(source.title);

        pass("Hydration replaces preliminary title and description");

        await expect(summary).toContainText(
            expected.release_date.slice(0, 4)
        );

        await expect(summary).toContainText(
            expected.original_title
        );

        await expect(summary).toContainText(
            `${expected.runtime} мин`
        );

        await expect(rating).toContainText("8,2 TMDB");
        await expect(rating).toContainText("(1,2 тыс.)");

        await expect(summary).not.toContainText("60 мин");

        pass("Year original title runtime and rating updated");

        const preserved = await card.evaluate(element => {
            const saved = window.__ft050141Nodes;

            return {
                card: saved.card === element,
                providers: saved.providers ===
                    element.querySelector(
                        '[data-film-part="providers"]'
                    ),
                related: saved.related ===
                    element.querySelector(
                        '[data-film-part="related"]'
                    )
            };
        });

        console.log(
            "PRESERVED_NODES:",
            JSON.stringify(preserved)
        );

        expect(preserved).toEqual({
            card: true,
            providers: true,
            related: true
        });

        pass("Card provider and related section nodes preserved");

        await expect(watched).toBeEnabled();
        await expect(bookmark).toBeEnabled();
        await expect(watched).toBeFocused();

        pass("Action availability and keyboard focus preserved");

        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);

        pass("Hydrated movie card closes normally");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(12);

        console.log(
            "MOVIE_CARD_HYDRATION_CHECKS: " + checks
        );

        console.log(
            "RESULT: MOVIE_CARD_HYDRATION_PASS"
        );

    } finally {
        release();

        console.log(
            "DETAIL_REQUESTS:",
            JSON.stringify(detailRequests, null, 2)
        );

        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
