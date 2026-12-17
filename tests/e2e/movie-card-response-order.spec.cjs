"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card out of order API responses",
async ({page, context}) => {

    test.setTimeout(120000);

    const A = 991503;
    const B = 991504;

    const errors = [];
    const detailRequests = [];
    const responseOrder = [];

    let checks = 0;

    function pass(message) {
        checks++;
        console.log("PASS: " + message);
    }

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    const base = createCatalogHttpMock();

    async function readFixture(id) {
        const url = new URL(
            `https://api.themoviedb.org/3/movie/${id}`
        );

        url.search = new URLSearchParams({
            api_key: "moven-test-key",
            language: "ru-RU"
        });

        const response = await base.dispatch({
            url: url.href,
            method: "GET",
            headers: {}
        });

        expect(response.status).toBe(200);

        return typeof response.body === "string"
            ? JSON.parse(response.body)
            : response.body;
    }

    function validFixture(data) {
        return (
            data &&
            !data.adult &&
            Boolean(data.title) &&
            Boolean(data.overview) &&
            /^\d{4}-\d{2}-\d{2}$/.test(
                data.release_date || ""
            ) &&
            data.runtime > 0 &&
            data.vote_average > 0 &&
            data.vote_count > 0 &&
            Array.isArray(data.genres) &&
            data.genres.length > 0 &&
            Array.isArray(data.production_countries) &&
            data.production_countries.length > 0
        );
    }

    const expectedA = await readFixture(910001);

    expect(validFixture(expectedA)).toBe(true);

    let expectedB;

    for (const reference of [
        910006,
        910017,
        910034
    ]) {
        const candidate = await readFixture(reference);

        if (
            validFixture(candidate) &&
            candidate.title !== expectedA.title &&
            candidate.release_date !== expectedA.release_date
        ) {
            expectedB = candidate;
            break;
        }
    }

    expect(
        expectedB,
        "A distinct complete movie fixture is required"
    ).toBeTruthy();

    function makeControl(id, expected, label, year) {
        let resolveGate;

        const gate = new Promise(resolve => {
            resolveGate = resolve;
        });

        return {
            id,
            reference: expected.id,
            expected,
            released: false,
            gate,

            release() {
                this.released = true;
                resolveGate();
            },

            source: {
                ...expected,
                id,
                adult: false,
                title: `Предварительный фильм ${label} FT05`,
                original_title: `Initial movie ${label}`,
                overview: `Предварительное описание ${label}.`,
                release_date: `${year}-01-01`,
                runtime: 60,
                vote_average: 4.1,
                vote_count: 21,
                genre_ids: expected.genres.map(
                    genre => genre.id
                ),
                _cc: expected.production_countries[0]
                    .iso_3166_1
            }
        };
    }

    const first = makeControl(A, expectedA, "A", 1970);
    const second = makeControl(B, expectedB, "B", 1971);

    const controls = [first, second];

    console.log("CONTROL_FIXTURES:", JSON.stringify(
        controls.map(control => ({
            id: control.id,
            reference: control.reference,
            title: control.expected.title,
            release_date: control.expected.release_date
        })),
        null,
        2
    ));

    const mock = {
        async dispatch(input) {
            const url = new URL(input.url);

            const control = controls.find(item => {
                const prefix = `/3/movie/${item.id}`;

                return (
                    url.pathname === prefix ||
                    url.pathname.startsWith(prefix + "/")
                );
            });

            if (!control) {
                return base.dispatch(input);
            }

            const prefix = `/3/movie/${control.id}`;
            const isDetail = url.pathname === prefix;

            let entry;

            if (isDetail) {
                entry = {
                    id: control.id,
                    path: url.pathname,
                    held: !control.released,
                    status: null
                };

                detailRequests.push(entry);

                await control.gate;
            }

            url.pathname =
                `/3/movie/${control.reference}` +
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

            const data = typeof result.body === "string"
                ? JSON.parse(result.body)
                : structuredClone(result.body);

            if (isDetail) {
                expect(data.id).toBe(control.reference);
            }

            if (data.id === control.reference) {
                data.id = control.id;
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

    const dialog = page.locator(
        "dialog.kg-film-dialog[open]"
    );

    const cardFor = id => dialog.locator(
        `.kg-film-detail[data-selected-film="${id}"]`
    );

    function pending(control) {
        return detailRequests.some(request =>
            request.id === control.id &&
            request.held === true &&
            request.status === null
        );
    }

    async function open(control) {
        await page.evaluate(film => {
            void window.KGFilmCard.openDialog(film);
        }, control.source);

        await expect(dialog).toHaveCount(1);

        const card = cardFor(control.id);

        await expect(card).toBeVisible();

        return card;
    }

    async function close() {
        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);
    }

    async function capture(card, key) {
        return card.evaluate((element, key) => {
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

            window[key] = {
                node: element,
                model,
                read
            };

            return read(model);
        }, key);
    }

    async function releaseAndDeliver(control) {
        const responsePromise = page.waitForResponse(
            response => {
                const url = new URL(response.url());

                return (
                    url.origin ===
                        "https://api.themoviedb.org" &&
                    url.pathname ===
                        `/3/movie/${control.id}` &&
                    response.request().method() === "GET"
                );
            },
            {timeout: 15000}
        );

        control.release();

        const response = await responsePromise;

        expect(response.status()).toBe(200);
        expect(await response.finished()).toBeNull();

        const data = await response.json();

        expect(data.id).toBe(control.id);
        expect(data.title).toBe(control.expected.title);

        expect(data.release_date).toBe(
            control.expected.release_date
        );

        responseOrder.push(control.id);
    }

    async function expectHydrated(card, control) {
        await expect.poll(
            () => card.evaluate(element =>
                window.KGFilmCard.modelFor(element)
                    ._detailsLoaded
            ),
            {timeout: 15000}
        ).toBe(true);

        await expect(card.locator(
            "[data-kg-film-title]"
        )).toHaveText(control.expected.title);

        await expect(card.locator(
            "[data-kg-film-description] p"
        )).toContainText(control.expected.overview);

        await expect(card.locator(
            '[data-film-part="summary"]'
        )).toContainText(
            control.expected.release_date.slice(0, 4)
        );

        await expect(card.locator(
            '[data-film-part="summary"]'
        )).toContainText(
            `${control.expected.runtime} мин`
        );

        await expect(card.locator(
            "[data-kg-film-rating]"
        )).toContainText(
            `${new Intl.NumberFormat("ru-RU", {
                minimumFractionDigits: 1, maximumFractionDigits: 1
            }).format(control.expected.vote_average)} TMDB`
        );
    }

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

        const cardA = await open(first);

        await expect(cardA.locator(
            "[data-kg-film-title]"
        )).toHaveText(first.source.title);

        await expect.poll(
            () => pending(first)
        ).toBe(true);

        const initialA = await capture(
            cardA,
            "__ft050143A"
        );

        expect(initialA.id).toBe(A);
        expect(initialA.detailsLoaded).toBe(false);

        pass("Movie A opens with delayed metadata");

        await close();

        expect(pending(first)).toBe(true);
        expect(first.released).toBe(false);

        await expect.poll(() => page.evaluate(() =>
            window.__ft050143A.node.isConnected
        )).toBe(false);

        pass("Movie A closes while its response is pending");

        const cardB = await open(second);

        await expect(cardB.locator(
            "[data-kg-film-title]"
        )).toHaveText(second.source.title);

        await expect.poll(
            () => pending(second)
        ).toBe(true);

        const initialB = await capture(
            cardB,
            "__ft050143B"
        );

        expect(initialB.id).toBe(B);
        expect(initialB.detailsLoaded).toBe(false);

        pass("Movie B opens with independent pending metadata");

        expect(pending(first)).toBe(true);
        expect(pending(second)).toBe(true);

        expect(first.released).toBe(false);
        expect(second.released).toBe(false);

        expect(initialA.id).not.toBe(initialB.id);
        expect(initialA.title).not.toBe(initialB.title);

        expect(await page.evaluate(() =>
            window.__ft050143A.model !==
                window.__ft050143B.model
        )).toBe(true);

        pass("Both requests and card models remain independent");

        await releaseAndDeliver(second);

        expect(responseOrder).toEqual([B]);
        expect(pending(first)).toBe(true);

        pass("Movie B response arrives before movie A response");

        await expectHydrated(cardB, second);

        const hydratedB = await capture(
            cardB,
            "__ft050143BHydrated"
        );

        expect(hydratedB).toEqual({
            id: B,
            title: expectedB.title,
            overview: expectedB.overview,
            release_date: expectedB.release_date,
            runtime: expectedB.runtime,
            average: expectedB.vote_average,
            votes: expectedB.vote_count,
            detailsLoaded: true
        });

        pass("Movie B displays its correct hydrated metadata");

        const beforeLateA = await page.evaluate(() => {
            const a = window.__ft050143A;
            const b = window.__ft050143B;
            const hydrated = window.__ft050143BHydrated;

            return {
                aConnected: a.node.isConnected,
                aModel: a.read(a.model),
                bNodePreserved: b.node === hydrated.node,
                bModelPreserved: b.model === hydrated.model
            };
        });

        expect(beforeLateA).toEqual({
            aConnected: false,
            aModel: initialA,
            bNodePreserved: true,
            bModelPreserved: true
        });

        expect(pending(first)).toBe(true);

        pass("Movie A remains inactive while movie B is hydrated");

        await releaseAndDeliver(first);

        expect(responseOrder).toEqual([B, A]);

        pass("Delayed movie A response arrives after movie B");

        await page.evaluate(() =>
            new Promise(resolve =>
                requestAnimationFrame(() =>
                    requestAnimationFrame(resolve)
                )
            )
        );

        await expect(dialog).toHaveCount(1);
        await expect(cardB).toHaveCount(1);
        await expect(cardB).toBeVisible();
        await expect(cardFor(A)).toHaveCount(0);

        expect(await cardB.evaluate(element => {
            const saved = window.__ft050143BHydrated;

            return (
                saved.node === element &&
                saved.model ===
                    window.KGFilmCard.modelFor(element)
            );
        })).toBe(true);

        pass("Late response preserves the active movie B card");

        await expectHydrated(cardB, second);

        const finalState = await page.evaluate(() => {
            const a = window.__ft050143A;
            const b = window.__ft050143BHydrated;

            return {
                aConnected: a.node.isConnected,
                aModel: a.read(a.model),
                bConnected: b.node.isConnected,
                bModel: b.read(b.model)
            };
        });

        expect(finalState.bConnected).toBe(true);
        expect(finalState.bModel).toEqual(hydratedB);

        pass("Movie B metadata is unchanged by movie A response");

        expect(finalState.aConnected).toBe(false);
        expect(finalState.aModel).toEqual(initialA);

        pass("Closed movie A model remains unchanged");

        console.log("SWITCH_EVIDENCE:", JSON.stringify({
            responseOrder,
            initialA,
            hydratedB,
            finalState
        }));

        await close();

        const reopenedA = await open(first);

        await expectHydrated(reopenedA, first);

        expect(await reopenedA.evaluate(element => {
            const saved = window.__ft050143A;

            return (
                saved.node !== element &&
                saved.model !==
                    window.KGFilmCard.modelFor(element)
            );
        })).toBe(true);

        await close();

        pass("Movie A can reopen with correct independent metadata");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(14);

        console.log(
            "MOVIE_CARD_RESPONSE_ORDER_CHECKS: " + checks
        );

        console.log(
            "RESULT: MOVIE_CARD_RESPONSE_ORDER_PASS"
        );

    } finally {
        first.release();
        second.release();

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
