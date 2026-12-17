"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card late response after close",
async ({page, context}) => {

    test.setTimeout(120000);

    const REFERENCE_ID = 910001;
    const ID = 991502;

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

        await page.evaluate(film => {
            void window.KGFilmCard.openDialog(film);
        }, source);

        await expect(dialog).toHaveCount(1, {
            timeout: 15000
        });

        await expect(card).toBeVisible();

        await expect(card.locator(
            "[data-kg-film-title]"
        )).toHaveText(source.title);

        pass("Movie card opens with preliminary data");

        await expect.poll(
            () => detailRequests.length,
            {timeout: 15000}
        ).toBeGreaterThan(0);

        expect(released).toBe(false);

        expect(detailRequests.every(
            request => request.held &&
                       request.status === null
        )).toBe(true);

        expect(await card.evaluate(element =>
            window.KGFilmCard.modelFor(element)
                ._detailsLoaded
        )).toBe(false);

        pass("Controlled detail response remains pending");

        const initial = await card.evaluate(element => {
            const model =
                window.KGFilmCard.modelFor(element);

            const read = value => ({
                id: value.id,
                title: value.title,
                overview: value.overview,
                release_date: value.release_date,
                runtime: value.runtime,
                average: value.average,
                votes: value.votes,
                detailsLoaded: value._detailsLoaded
            });

            window.__ft050142Closed = {
                node: element,
                model,
                read
            };

            return read(model);
        });

        expect(initial).toEqual({
            id: ID,
            title: source.title,
            overview: source.overview,
            release_date: source.release_date,
            runtime: source.runtime,
            average: source.vote_average,
            votes: source.vote_count,
            detailsLoaded: false
        });

        console.log(
            "INITIAL_MODEL:",
            JSON.stringify(initial)
        );

        pass("Preliminary model captured before close");

        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);

        expect(released).toBe(false);

        expect(detailRequests.every(
            request => request.status === null
        )).toBe(true);

        await expect.poll(() => page.evaluate(() =>
            window.__ft050142Closed.node.isConnected
        )).toBe(false);

        pass("Card closes before delayed response arrives");

        // Observe actual HTTP delivery to the browser.

        const lateResponse = page.waitForResponse(
            response => {
                const url = new URL(response.url());

                return (
                    url.origin ===
                        "https://api.themoviedb.org" &&
                    url.pathname === `/3/movie/${ID}` &&
                    response.request().method() === "GET"
                );
            },
            {timeout: 15000}
        );

        release();

        const delivered = await lateResponse;

        expect(delivered.status()).toBe(200);

        expect(await delivered.finished()).toBeNull();

        const deliveredData = await delivered.json();

        expect(deliveredData.id).toBe(ID);

        expect(deliveredData.title).toBe(expected.title);

        expect(deliveredData.release_date).toBe(
            expected.release_date
        );

        expect(detailRequests.some(
            request => request.held &&
                       request.status === 200
        )).toBe(true);

        pass("Delayed HTTP response delivered after close");

        // Allow browser rendering and queued callbacks
        // to process the delivered response.

        await page.evaluate(() =>
            new Promise(resolve =>
                requestAnimationFrame(() =>
                    requestAnimationFrame(resolve)
                )
            )
        );

        await expect(dialog).toHaveCount(0);

        expect(await page.evaluate(() =>
            window.__ft050142Closed.node.isConnected
        )).toBe(false);

        pass("Late response does not reopen closed card");

        const closedState = await page.evaluate(() => {
            const saved = window.__ft050142Closed;

            return saved.read(saved.model);
        });

        expect(closedState).toEqual(initial);

        console.log(
            "CLOSED_MODEL_AFTER_RESPONSE:",
            JSON.stringify(closedState)
        );

        pass("Closed model is not mutated by late metadata");

        // Positive control: open the same movie again.
        // This verifies that valid metadata remains usable.

        await page.evaluate(film => {
            void window.KGFilmCard.openDialog(film);
        }, source);

        await expect(dialog).toHaveCount(1);

        await expect(card).toBeVisible();

        expect(await card.evaluate(element => {
            const saved = window.__ft050142Closed;

            return (
                element !== saved.node &&
                window.KGFilmCard.modelFor(element)
                    !== saved.model
            );
        })).toBe(true);

        pass("Reopening creates a separate active card model");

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

        await expect(card.locator(
            "[data-kg-film-description] p"
        )).toContainText(expected.overview);

        await expect(card.locator(
            '[data-film-part="summary"]'
        )).toContainText(
            expected.release_date.slice(0, 4)
        );

        await expect(card.locator(
            '[data-film-part="summary"]'
        )).toContainText(`${expected.runtime} мин`);

        await expect(card.locator(
            "[data-kg-film-rating]"
        )).toContainText("8,2 TMDB");

        pass("Reopened card receives correct hydrated data");

        const finalClosedState =
            await page.evaluate(() => {
                const saved = window.__ft050142Closed;

                return {
                    connected: saved.node.isConnected,
                    model: saved.read(saved.model)
                };
            });

        expect(finalClosedState).toEqual({
            connected: false,
            model: initial
        });

        console.log(
            "FINAL_CLOSED_MODEL:",
            JSON.stringify(finalClosedState)
        );

        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);

        pass("Old model remains unchanged after reopening");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(12);

        console.log(
            "MOVIE_CARD_LATE_RESPONSE_CHECKS: " + checks
        );

        console.log(
            "RESULT: MOVIE_CARD_LATE_RESPONSE_PASS"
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
