"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card related inline navigation",
async ({page, context}) => {

    test.setTimeout(120000);

    const A = 991505;
    const B = 991506;

    const errors = [];
    const detailRequests = [];
    const responseOrder = [];
    const relatedRequests = [];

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

            const relatedMode =
                url.pathname === prefix + "/recommendations"
                    ? "recommendations"
                    : url.pathname === prefix + "/similar"
                        ? "similar"
                        : null;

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

            // Only the HTTP fixture is controlled.
            // Production list rendering and click handlers
            // remain entirely untouched.

            if (relatedMode) {
                const results =
                    control.id === A &&
                    relatedMode === "recommendations"
                        ? [{...second.source}]
                        : [];

                data.results = results;
                data.page = 1;
                data.total_pages = 1;
                data.total_results = results.length;

                relatedRequests.push({
                    id: control.id,
                    mode: relatedMode,
                    status: result.status,
                    resultIds: results.map(film => film.id)
                });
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
            `${Number(control.expected.vote_average)
                .toLocaleString("ru-RU", {minimumFractionDigits:1, maximumFractionDigits:1})} TMDB`
        );
    }

    async function readSaved(key) {
        return page.evaluate(key => {
            const saved = window[key];

            return {
                connected: saved.node.isConnected,
                model: saved.read(saved.model)
            };
        }, key);
    }

    async function parentPreserved(card, expectedState) {
        const identity = await card.evaluate(element => {
            const saved = window.__ft05014422Parent;

            return {
                sameNode: element === saved.node,
                sameModel:
                    window.KGFilmCard.modelFor(element)
                    === saved.model,
                sameDialog:
                    element.closest("dialog")
                    === window.__ft05014422Dialog
            };
        });

        expect(identity).toEqual({
            sameNode: true,
            sameModel: true,
            sameDialog: true
        });

        expect(await readSaved(
            "__ft05014422Parent"
        )).toEqual({
            connected: true,
            model: expectedState
        });

        await expect(card.locator(
            ':scope > [data-film-part="summary"] ' +
            '[data-kg-film-title]'
        )).toHaveText(expectedState.title);

        await expect(card.locator(
            ':scope > [data-film-part="description"] p'
        )).toContainText(expectedState.overview);
    }

    async function renderBarrier() {
        await page.evaluate(() =>
            new Promise(resolve =>
                requestAnimationFrame(() =>
                    requestAnimationFrame(resolve)
                )
            )
        );
    }

    try {
        // Parent metadata can arrive immediately.
        // Child metadata is held until explicit release.

        first.release();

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

        const parent = await open(first);

        await expectHydrated(parent, first);

        const parentState = await capture(
            parent,
            "__ft05014422Parent"
        );

        expect(parentState.id).toBe(A);
        expect(parentState.detailsLoaded).toBe(true);
        expect(parentState.title).toBe(expectedA.title);

        await dialog.evaluate(element => {
            window.__ft05014422Dialog = element;
        });

        pass("Parent movie opens with correct hydrated metadata");

        const section = parent.locator(
            ':scope > [data-film-part="related"]'
        );

        const list = section.locator(
            ":scope > [data-kg-related-list]"
        );

        const childOpener = list.locator(
            `[data-kg-related-open="${B}"]`
        );

        await expect(section).toHaveCount(1);

        await expect(childOpener).toHaveCount(1, {
            timeout: 15000
        });

        await expect(childOpener).toBeVisible();

        await expect(childOpener).toContainText(
            second.source.title
        );

        await expect(list.locator(
            "[data-kg-related-open]"
        )).toHaveCount(1);

        expect(relatedRequests.some(request =>
            request.id === A &&
            request.mode === "recommendations" &&
            request.status === 200 &&
            request.resultIds.includes(B)
        )).toBe(true);

        pass("Production related list renders controlled API movie");

        // Real user interaction with the rendered list.
        await childOpener.click();

        const child = cardFor(B);

        const branch = section.locator(
            ":scope > [data-kg-related-inline-stack] " +
            "> [data-kg-related-inline-branch]"
        );

        await expect(branch).toHaveCount(1);

        await expect(child).toBeVisible();

        await expect(child.locator(
            ':scope > [data-film-part="summary"] ' +
            '[data-kg-film-title]'
        )).toHaveText(second.source.title);

        expect(await child.evaluate(element =>
            element.parentElement.hasAttribute(
                "data-kg-related-inline-branch"
            )
        )).toBe(true);

        pass("Real related button opens inline child movie");

        await expect(dialog).toHaveCount(1);

        await expect(parent).toBeVisible();

        const initialChild = await capture(
            child,
            "__ft05014422Child"
        );

        expect(initialChild.id).toBe(B);

        expect(await child.evaluate(element => {
            const parent = window.__ft05014422Parent;
            const model =
                window.KGFilmCard.modelFor(element);

            return (
                model !== parent.model &&
                model._relatedPrevious === parent.model &&
                parent.node.contains(element)
            );
        })).toBe(true);

        await parentPreserved(parent, parentState);

        pass("Parent and child models coexist in one original dialog");

        await expect.poll(
            () => pending(second),
            {timeout: 15000}
        ).toBe(true);

        expect(second.released).toBe(false);

        expect(initialChild.detailsLoaded).toBe(false);

        expect(initialChild.title).toBe(
            second.source.title
        );

        expect(initialChild.release_date).toBe(
            second.source.release_date
        );

        pass("Child metadata request held independently");

        const childBack = child.locator(
            ':scope > [data-film-part="summary"] ' +
            '[data-kg-related-back]'
        );

        await expect(childBack).toBeVisible();

        await childBack.click();

        await expect(child).toHaveCount(0);
        await expect(branch).toHaveCount(0);
        await expect(dialog).toHaveCount(1);

        expect(pending(second)).toBe(true);
        expect(second.released).toBe(false);

        await parentPreserved(parent, parentState);

        await expect(childOpener).toBeVisible();

        pass("Child back removes branch before API response");

        // Deliver the actual HTTP response after removal.

        await releaseAndDeliver(second);

        expect(responseOrder).toEqual([B]);

        pass("Delayed child HTTP response delivered after return");

        await renderBarrier();

        await expect(child).toHaveCount(0);
        await expect(branch).toHaveCount(0);
        await expect(dialog).toHaveCount(1);

        const closedChild = await readSaved(
            "__ft05014422Child"
        );

        expect(closedChild).toEqual({
            connected: false,
            model: initialChild
        });

        await parentPreserved(parent, parentState);

        pass("Late child response changes neither removed nor parent model");

        await childOpener.click();

        await expect(child).toBeVisible();
        await expect(branch).toHaveCount(1);
        await expect(dialog).toHaveCount(1);

        expect(await child.evaluate(element => {
            const old = window.__ft05014422Child;

            return (
                element !== old.node &&
                window.KGFilmCard.modelFor(element)
                    !== old.model
            );
        })).toBe(true);

        pass("Reopening creates a separate child node and model");

        await expectHydrated(child, second);

        const hydratedChild = await capture(
            child,
            "__ft05014422HydratedChild"
        );

        expect(hydratedChild).toEqual({
            id: B,
            title: expectedB.title,
            overview: expectedB.overview,
            release_date: expectedB.release_date,
            runtime: expectedB.runtime,
            average: expectedB.vote_average,
            votes: expectedB.vote_count,
            detailsLoaded: true
        });

        await parentPreserved(parent, parentState);

        pass("Reopened child hydrates without changing parent metadata");

        await childBack.click();

        await expect(child).toHaveCount(0);
        await expect(branch).toHaveCount(0);
        await expect(dialog).toHaveCount(1);

        await expect(childOpener).toBeVisible();

        await parentPreserved(parent, parentState);

        const finalParent = await readSaved(
            "__ft05014422Parent"
        );

        const finalOldChild = await readSaved(
            "__ft05014422Child"
        );

        expect(finalOldChild).toEqual({
            connected: false,
            model: initialChild
        });

        console.log("RELATED_NAVIGATION_EVIDENCE:",
            JSON.stringify({
                parentState,
                initialChild,
                closedChild,
                hydratedChild,
                finalParent,
                finalOldChild,
                responseOrder
            })
        );

        await close();

        await expect(dialog).toHaveCount(0);

        pass("Final child return and parent dialog close work normally");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(12);

        console.log(
            "MOVIE_CARD_RELATED_NAVIGATION_CHECKS: " +
            checks
        );


        expect(
            relatedRequests.map(request =>
                `${request.id}:${request.mode}:${request.status}`
            ).sort()
        ).toEqual([
            `${A}:recommendations:200`,
            `${A}:similar:200`,
            `${B}:recommendations:200`,
            `${B}:similar:200`
        ].sort());

        console.log("PASS: FT1104 exact related request budget 4");

console.log(
            "RESULT: MOVIE_CARD_RELATED_NAVIGATION_PASS"
        );

    } finally {
        first.release();
        second.release();

        console.log(
            "RELATED_REQUESTS:",
            JSON.stringify(relatedRequests, null, 2)
        );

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
