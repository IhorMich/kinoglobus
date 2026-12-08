"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card trailer player lifecycle",
async ({page, context}) => {

    test.setTimeout(120000);

    const A = 991507;
    const B = 991508;
    const C = 991509;

    const YOUTUBE_KEY = "FIX00000001";
    const VIMEO_KEY = "987654321";

    const base = createCatalogHttpMock();

    const errors = [];
    const videoRequests = [];
    let checks = 0;

    function pass(message) {
        checks++;
        console.log("PASS: " + message);
    }

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    async function readFixture(id, suffix = "") {
        const url = new URL(
            `https://api.themoviedb.org/3/movie/${id}${suffix}`
        );

        url.search = new URLSearchParams({
            api_key: "moven-test-key",
            language: "ru-RU"
        });

        if (suffix === "/videos") {
            url.searchParams.set(
                "include_video_language",
                "ru,en,null"
            );
        }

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

    const expectedA = await readFixture(910001);
    const expectedB = await readFixture(910006);

    expect(expectedA.adult).toBe(false);
    expect(expectedB.adult).toBe(false);

    expect(expectedA.title)
        .not.toBe(expectedB.title);

    const fixtureVideos = (
        await readFixture(910001, "/videos")
    ).results;

    expect(fixtureVideos.map(video => video.key))
        .toEqual(expect.arrayContaining([
            "FIX00000001",
            "FIX00000002",
            "FIX00000003"
        ]));

    const russian = fixtureVideos.find(
        video => video.key === YOUTUBE_KEY
    );

    expect(russian.iso_639_1).toBe("ru");
    expect(russian.official).toBe(true);

    const english = fixtureVideos.find(
        video => video.key === "FIX00000002"
    );

    const teaser = fixtureVideos.find(
        video => video.key === "FIX00000003"
    );

    const unofficial = {
        ...russian,
        id: "ft05-unofficial-video",
        key: "FT05UNOFF01",
        name: "Неофициальный трейлер",
        official: false
    };

    const vimeo = {
        ...russian,
        id: "ft05-vimeo-video",
        key: VIMEO_KEY,
        site: "Vimeo",
        name: "Bande-annonce officielle",
        iso_639_1: "fr",
        iso_3166_1: "FR"
    };

    function control(id, reference, expected, language) {
        return {
            id,
            reference,
            expected,
            source: {
                ...expected,
                id,
                adult: false,
                original_language: language,
                genre_ids: expected.genres.map(
                    genre => genre.id
                ),
                _cc: expected.production_countries[0]
                    .iso_3166_1,
                _kgGlobalRelated: true
            }
        };
    }

    const first = control(
        A, 910001, expectedA, "it"
    );

    const second = control(
        B, 910006, expectedB, "fr"
    );

    const missing = control(
        C, 910006, expectedB, "fr"
    );

    const controls = [first, second, missing];

    let releaseVideos;
    let released = false;

    const videoGate = new Promise(resolve => {
        releaseVideos = () => {
            released = true;
            resolve();
        };
    });

    function jsonResponse(data) {
        return {
            status: 200,
            headers: {
                "content-type": "application/json"
            },
            body: JSON.stringify(data)
        };
    }

    const mock = {
        async dispatch(input) {
            const url = new URL(input.url);

            const match = url.pathname.match(
                /^\/3\/movie\/(\d+)(\/.*)?$/
            );

            const item = match && controls.find(
                film => film.id === Number(match[1])
            );

            if (!item) {
                return base.dispatch(input);
            }

            const suffix = match[2] || "";

            if (suffix === "/videos") {
                const languages = url.searchParams.get(
                    "include_video_language"
                );

                const entry = {
                    id: item.id,
                    languages,
                    held: item.id === A && !released,
                    status: null,
                    keys: []
                };

                videoRequests.push(entry);

                if (item.id === A) {
                    await videoGate;
                }

                let results = [];

                if (
                    item.id === A &&
                    languages === "ru,en,null"
                ) {
                    // Deliberately unsorted input.
                    results = [
                        teaser,
                        unofficial,
                        english,
                        russian
                    ];
                }

                if (
                    item.id === B &&
                    languages === "fr"
                ) {
                    results = [vimeo];
                }

                entry.status = 200;

                entry.keys = results.map(
                    video => video.key
                );

                return jsonResponse({
                    id: item.id,
                    results
                });
            }

            if (
                suffix === "/recommendations" ||
                suffix === "/similar"
            ) {
                return jsonResponse({
                    page: 1,
                    results:
                        item.id === A &&
                        suffix === "/recommendations"
                            ? [second.source]
                            : [],
                    total_pages: 1,
                    total_results:
                        item.id === A &&
                        suffix === "/recommendations"
                            ? 1 : 0
                });
            }

            url.pathname =
                `/3/movie/${item.reference}${suffix}`;

            const response = await base.dispatch({
                ...input,
                url: url.href
            });

            if (response.status !== 200) {
                return response;
            }

            const data = typeof response.body === "string"
                ? JSON.parse(response.body)
                : structuredClone(response.body);

            if (data.id === item.reference) {
                data.id = item.id;
            }

            if (!suffix) {
                data.original_language =
                    item.source.original_language;
            }

            const headers = {...response.headers};

            for (const key of Object.keys(headers)) {
                if (key.toLowerCase() === "content-length") {
                    delete headers[key];
                }
            }

            return {
                ...response,
                headers,
                body: JSON.stringify(data)
            };
        }
    };

    const network = await installHttpMock(
        context, {mock}
    );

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

    const trailerPart = card => card.locator(
        ':scope > [data-film-part="trailer"]'
    );

    const stage = card => trailerPart(card).locator(
        "[data-kg-film-trailer]"
    );

    const preview = card => stage(card).locator(
        "[data-kg-film-preview]"
    );

    const play = card => preview(card).locator(
        '[data-trailer-action="play"]'
    );

    const close = card => trailerPart(card).locator(
        '[data-trailer-action="close"]'
    );

    const frame = card => stage(card).locator(
        "iframe.kg-trailer-frame"
    );

    const activeFrames = page.locator(
        ".kg-film-detail iframe.kg-trailer-frame"
    );

    const userState = () => page.evaluate(() =>
        Object.fromEntries([
            "watched",
            "seen",
            "visited",
            "kgBookmarks",
            "kgBookmarkFilms",
            "kgCinemaDiaryNotes",
            "kgReviews.v1",
            "kg.releaseFollows.v1"
        ].map(key => [
            key,
            localStorage.getItem(key)
        ]))
    );

    const favorites = () => page.evaluate(() =>
        window.KGFavorites.list()
    );

    async function openCard(item) {
        await page.evaluate(film => {
            void window.KGFilmCard.openDialog(film);
        }, item.source);

        await expect(dialog).toHaveCount(1);

        const card = cardFor(item.id);

        await expect(card).toBeVisible();

        await expect.poll(() =>
            card.evaluate(element =>
                window.KGFilmCard.modelFor(element)
                    ._detailsLoaded
            )
        ).toBe(true);

        await expect(card.locator(
            ":scope > [data-film-part=summary] " +
            "[data-kg-film-title]"
        )).toHaveText(item.expected.title);

        return card;
    }

    async function trailerState(card) {
        return card.evaluate(element => {
            const model =
                window.KGFilmCard.modelFor(element);

            return {
                id: model.id,
                status: model._trailerStatus,
                trailer: model._trailer
            };
        });
    }

    async function expectReady(card, key, site) {
        await expect.poll(async () =>
            (await trailerState(card)).status
        ).toBe("ready");

        const current = await trailerState(card);

        expect(current.trailer.key).toBe(key);
        expect(current.trailer.site).toBe(site);
        expect(current.trailer.official).toBe(true);

        await expect(stage(card)).toHaveAttribute(
            "data-video-key", key
        );

        await expect(play(card)).toBeVisible();
        await expect(play(card)).toBeEnabled();

        return current;
    }

    async function expectStopped(card) {
        await expect(frame(card)).toHaveCount(0);
        await expect(preview(card)).toBeVisible();
        await expect(play(card)).toBeVisible();
        await expect(close(card)).toBeHidden();
    }

    async function expectPlayer(card, site, key) {
        await expect(frame(card)).toHaveCount(1);
        await expect(frame(card)).toBeVisible();

        await expect(activeFrames).toHaveCount(1);
        await expect(preview(card)).toBeHidden();
        await expect(close(card)).toBeVisible();

        const source = new URL(
            await frame(card).getAttribute("src")
        );

        if (site === "YouTube") {
            expect(source.origin).toBe(
                "https://www.youtube-nocookie.com"
            );

            expect(source.pathname)
                .toBe(`/embed/${key}`);

            expect(source.searchParams.get("playsinline"))
                .toBe("1");

            expect(source.searchParams.get("rel"))
                .toBe("0");
        } else {
            expect(source.origin).toBe(
                "https://player.vimeo.com"
            );

            expect(source.pathname)
                .toBe(`/video/${key}`);
        }

        expect(source.searchParams.get("autoplay"))
            .toBe("1");

        await expect(frame(card)).toHaveAttribute(
            "allow",
            "autoplay; encrypted-media; fullscreen; picture-in-picture 'none'"
        );

        await expect(frame(card)).toHaveAttribute(
            "referrerpolicy",
            "strict-origin-when-cross-origin"
        );

        expect(await frame(card).evaluate(
            element => element.allowFullscreen
        )).toBe(true);

        await expect.poll(() =>
            network.getJournal().some(entry =>
                entry.origin === source.origin &&
                entry.outcome === "blocked"
            )
        ).toBe(true);

        return source.href;
    }

    async function expectDetached(handle) {
        expect(handle).toBeTruthy();

        await expect.poll(() =>
            handle.evaluate(element =>
                element.isConnected
            )
        ).toBe(false);
    }

    try {
        const pageResponse = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(pageResponse.status()).toBe(200);

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0, {timeout: 15000});

        await page.waitForFunction(() =>
            typeof window.KGFilmCard?.openDialog
                === "function" &&
            typeof window.KGFavorites?.list
                === "function"
        );

        const parent = await openCard(first);
        const initial = await userState();
        const initialFavorites = await favorites();

        await expect.poll(() =>
            videoRequests.some(request =>
                request.id === A &&
                request.held === true &&
                request.status === null
            )
        ).toBe(true);

        await expect(preview(parent)).toContainText(
            "Ищем трейлер…"
        );

        await expect(play(parent)).toHaveCount(0);
        await expect(activeFrames).toHaveCount(0);

        expect((await trailerState(parent)).status)
            .toBe("loading");

        pass("Pending video API keeps correct loading state");

        releaseVideos();

        const selected = await expectReady(
            parent, YOUTUBE_KEY, "YouTube"
        );

        expect(selected.trailer.language).toBe("ru");
        expect(selected.trailer.type).toBe("Trailer");

        pass("Official Russian trailer selected from API");

        expect(selected.trailer.alternatives.map(
            video => video.key
        )).toEqual([
            "FIX00000001",
            "FIX00000002",
            "FIX00000003"
        ]);

        expect(videoRequests.filter(
            request => request.id === A
        ).map(request => request.languages))
            .toEqual(["ru,en,null"]);

        pass("Video ranking and unofficial exclusion verified");

        const fallbackLink = trailerPart(parent).locator(
            'a[href^="https://www.youtube.com/watch"]'
        );

        await expect(fallbackLink).toHaveAttribute(
            "href",
            `https://www.youtube.com/watch?v=${YOUTUBE_KEY}`
        );

        await expect(fallbackLink).toHaveAttribute(
            "target", "_blank"
        );

        await expect(fallbackLink).toHaveAttribute(
            "rel", "noopener noreferrer"
        );

        await expectStopped(parent);

        pass("Preview and safe external fallback link correct");

        const blockedYoutube = page.waitForEvent("requestfailed", {
            predicate: request => {
                const url = new URL(request.url());
                return url.origin === "https://www.youtube-nocookie.com" &&
                    url.pathname === `/embed/${YOUTUBE_KEY}`;
            }
        });
        await play(parent).click();

        const youtubeURL = await expectPlayer(
            parent, "YouTube", YOUTUBE_KEY
        );

        await expect(frame(parent)).toHaveAttribute(
            "title", `Трейлер ${expectedA.title}`
        );

        await expect(close(parent)).toBeFocused();

        const firstFrame =
            await frame(parent).elementHandle();

        pass("Real play button creates one correct YouTube iframe");

        await blockedYoutube;
        const closeControl = close(parent);
        await closeControl.evaluate(button =>
            button.scrollIntoView({block: "center", behavior: "instant"})
        );
        await expect(closeControl).toBeInViewport({ratio: 1});
        const inputEvents = await closeControl.evaluateHandle(button => {
            const events = [];
            for (const type of ["pointerdown", "pointerup", "click"]) {
                document.addEventListener(type, event => {
                    events.push({
                        type, trusted: event.isTrusted, pointerType: event.pointerType,
                        target: event.target.tagName, onClose: button.contains(event.target)
                    });
                }, {capture: true, once: true});
            }
            return events;
        });
        try {
            await closeControl.click();
            await expectStopped(parent);
        } catch (error) {
            console.log("TRAILER_CLOSE_INPUT_EVENTS:", JSON.stringify(await inputEvents.jsonValue()));
            throw error;
        } finally {
            await inputEvents.dispose();
        }
        await expectDetached(firstFrame);

        await expect(play(parent)).toBeFocused();

        pass("Closing trailer removes iframe and restores focus");

        await play(parent).click();

        await expectPlayer(
            parent, "YouTube", YOUTUBE_KEY
        );

        const secondFrame =
            await frame(parent).elementHandle();

        expect(await secondFrame.evaluate(
            (element, previous) => element !== previous,
            firstFrame
        )).toBe(true);

        pass("Replay creates a new single iframe");

        const relatedButton = parent.locator(
            ':scope > [data-film-part="related"] ' +
            `[data-kg-related-open="${B}"]`
        );

        await expect(relatedButton).toBeVisible();
        await relatedButton.click();

        const child = cardFor(B);

        await expect(child).toBeVisible();
        await expect(dialog).toHaveCount(1);
        await expect(parent).toBeVisible();

        expect(await child.evaluate(element =>
            window.KGFilmCard.modelFor(element)
                ._relatedPrevious.id
        )).toBe(A);

        pass("Real related button opens independent child card");

        const childTrailer = await expectReady(
            child, VIMEO_KEY, "Vimeo"
        );

        expect(childTrailer.trailer.language)
            .toBe("fr");

        expect(videoRequests.filter(
            request => request.id === B
        ).map(request => request.languages))
            .toEqual(["ru,en,null", "fr"]);

        await expect(trailerPart(child).locator(
            'a[href^="https://vimeo.com/"]'
        )).toHaveAttribute(
            "href",
            `https://vimeo.com/${VIMEO_KEY}`
        );

        pass("Original language fallback selects official Vimeo trailer");

        await play(child).click();

        const vimeoURL = await expectPlayer(
            child, "Vimeo", VIMEO_KEY
        );

        await expectStopped(parent);
        await expectDetached(secondFrame);

        const childFrame =
            await frame(child).elementHandle();

        pass("Playing child trailer stops parent player");

        const back = child.locator(
            ":scope > [data-film-part=summary] " +
            "[data-kg-related-back]"
        );

        await expect(back).toHaveCount(1);
        await expect(back).toBeVisible();
        await expect(back).toBeEnabled();

        // Observe actual browser input.
        // No production listeners are replaced.

        await page.evaluate(() => {
            window.__ft05ScrollDiagnostic = [];

            for (const type of [
                "pointerdown",
                "pointerup",
                "pointercancel",
                "mousedown",
                "mouseup",
                "touchstart",
                "touchend",
                "click"
            ]) {
                window.addEventListener(type, event => {
                    const path = event.composedPath();

                    const button = path.find(node =>
                        node instanceof Element &&
                        node.hasAttribute(
                            "data-kg-related-back"
                        )
                    );

                    const target =
                        event.target instanceof Element
                            ? event.target
                            : null;

                    window.__ft05ScrollDiagnostic.push({
                        type,
                        trusted: event.isTrusted,
                        relatedBack: !!button,
                        target: target?.tagName ?? null,
                        filmId: (
                            button || target
                        )?.closest(
                            "[data-selected-film]"
                        )?.getAttribute(
                            "data-selected-film"
                        ) ?? null,
                        scrollTop: document.querySelector(
                            "dialog.kg-film-dialog[open]"
                        )?.scrollTop ?? null,
                        activeFrames: document.querySelectorAll(
                            ".kg-film-detail iframe.kg-trailer-frame"
                        ).length
                    });
                }, {
                    capture: true,
                    passive: true
                });
            }
        });

        const beforeScroll = await back.evaluate(
            element => {
                const r = element.getBoundingClientRect();

                return {
                    x: r.x,
                    y: r.y,
                    width: r.width,
                    height: r.height,
                    scrollTop: element.closest("dialog")
                        .scrollTop,
                    focused:
                        document.activeElement?.tagName,
                    activeFrames: document.querySelectorAll(
                        ".kg-film-detail iframe.kg-trailer-frame"
                    ).length
                };
            }
        );

        console.log(
            "BACK_BEFORE_SCROLL:",
            JSON.stringify(beforeScroll)
        );

        expect(beforeScroll.activeFrames).toBe(1);

        // Separate scrolling from actual pointer input.

        await back.scrollIntoViewIfNeeded();

        const inspectBack = () => back.evaluate(element => {
            const r=element.getBoundingClientRect();
            const x=r.x+r.width/2;
            const y=r.y+r.height/2;
            const hit=document.elementFromPoint(x,y);
            const dialog=element.closest("dialog");

            return {
                x:r.x,
                y:r.y,
                width:r.width,
                height:r.height,
                viewport:[innerWidth,innerHeight],
                scrollTop:dialog.scrollTop,
                buttonOwnsHit:!!hit && element.contains(hit),
                hit:hit ? {
                    tag:hit.tagName,
                    id:hit.id,
                    className:hit.getAttribute("class"),
                    position:getComputedStyle(hit).position,
                    zIndex:getComputedStyle(hit).zIndex,
                    header:hit.closest("header")?.outerHTML.slice(0,500) || null
                } : null,
                activeFrames:document.querySelectorAll(
                    ".kg-film-detail iframe.kg-trailer-frame"
                ).length
            };
        });

        console.log(
            "BACK_AFTER_ORIGINAL_SCROLL:",
            JSON.stringify(await inspectBack())
        );

        await back.evaluate(element => {
            element.scrollIntoView({
                block:"center",
                inline:"nearest",
                behavior:"instant"
            });
        });

        console.log(
            "BACK_AFTER_CENTER_SCROLL:",
            JSON.stringify(await inspectBack())
        );


        // Confirm that both the button geometry and
        // dialog scroll position remain stable over
        // eight consecutive animation frames.

        await expect.poll(async () => {
            return back.evaluate(async element => {

                function sample() {
                    const r =
                        element.getBoundingClientRect();

                    const x = r.x + r.width / 2;
                    const y = r.y + r.height / 2;

                    const hit = document.elementFromPoint(
                        x, y
                    );

                    return {
                        x: r.x,
                        y: r.y,
                        width: r.width,
                        height: r.height,
                        scrollTop: element.closest(
                            "dialog"
                        ).scrollTop,
                        hit: !!hit &&
                            element.contains(hit),
                        visible:
                            x >= 0 &&
                            y >= 0 &&
                            x < innerWidth &&
                            y < innerHeight
                    };
                }

                const first = sample();

                if (!first.hit || !first.visible) {
                    return false;
                }

                for (let i = 0; i < 8; i++) {
                    await new Promise(resolve =>
                        requestAnimationFrame(resolve)
                    );

                    const next = sample();

                    if (
                        JSON.stringify(next) !==
                        JSON.stringify(first)
                    ) {
                        return false;
                    }
                }

                return true;
            });
        }, {
            timeout: 10000
        }).toBe(true);

        const stable = await back.evaluate(
            element => {
                const r = element.getBoundingClientRect();

                const hit = document.elementFromPoint(
                    r.x + r.width / 2,
                    r.y + r.height / 2
                );

                return {
                    x: r.x,
                    y: r.y,
                    scrollTop: element.closest("dialog")
                        .scrollTop,
                    buttonOwnsHit: !!hit &&
                        element.contains(hit),
                    focused:
                        document.activeElement?.tagName,
                    activeFrames: document.querySelectorAll(
                        ".kg-film-detail iframe.kg-trailer-frame"
                    ).length
                };
            }
        );

        console.log(
            "BACK_STABLE_POSITION:",
            JSON.stringify(stable)
        );

        expect(stable.buttonOwnsHit).toBe(true);
        expect(stable.activeFrames).toBe(1);

        // Verify that the original child player is
        // still connected immediately before input.

        expect(await childFrame.evaluate(
            element => element.isConnected
        )).toBe(true);

        try {
            // Real Playwright click, no force,
            // dispatchEvent or direct handler call.

            await back.click();

            // Original acceptance assertion preserved.

            await expect(child).toHaveCount(0);

        } finally {
            const evidence = await page.evaluate(id => {
                return {
                    events:
                        window.__ft05ScrollDiagnostic || [],
                    childPresent:
                        !!document.querySelector(
                            `.kg-film-detail[data-selected-film="${id}"]`
                        ),
                    activeFrames: document.querySelectorAll(
                        ".kg-film-detail iframe.kg-trailer-frame"
                    ).length,
                    focused:
                        document.activeElement?.tagName
                };
            }, B);

            console.log(
                "STABILIZED_BACK_EVIDENCE:",
                JSON.stringify(evidence)
            );
        }

        // Additional proof of real input delivery.

        const trustedClicks = await page.evaluate(() =>
            window.__ft05ScrollDiagnostic.filter(
                event =>
                    event.type === "click" &&
                    event.trusted &&
                    event.relatedBack &&
                    event.filmId === "991508"
            )
        );

        expect(trustedClicks).toHaveLength(1);
        expect(trustedClicks[0].activeFrames).toBe(1);
        await expect(parent).toBeVisible();

        await expect(activeFrames).toHaveCount(0);
        await expectDetached(childFrame);
        await expectStopped(parent);

        pass("Returning from child releases its player");

        await play(parent).click();

        await expectPlayer(
            parent, "YouTube", YOUTUBE_KEY
        );

        const finalParentFrame =
            await frame(parent).elementHandle();

        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);
        await expect(activeFrames).toHaveCount(0);
        await expectDetached(finalParentFrame);

        pass("Closing movie card releases active trailer");

        const reopened = await openCard(first);

        await expectReady(
            reopened, YOUTUBE_KEY, "YouTube"
        );

        await expectStopped(reopened);

        expect(videoRequests.filter(
            request => request.id === A
        )).toHaveLength(1);

        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);

        pass("Reopened card reuses cached video without autoplay");

        const emptyCard = await openCard(missing);

        await expect.poll(async () =>
            (await trailerState(emptyCard)).status
        ).toBe("missing");

        expect((await trailerState(emptyCard)).trailer)
            .toBeNull();

        await expect(preview(emptyCard)).toContainText(
            "Трейлер не найден"
        );

        await expect(play(emptyCard)).toHaveCount(0);
        await expect(frame(emptyCard)).toHaveCount(0);
        await expect(close(emptyCard)).toBeHidden();

        await expect(trailerPart(emptyCard).locator("a"))
            .toHaveCount(0);

        expect(videoRequests.filter(
            request => request.id === C
        ).map(request => request.languages))
            .toEqual(["ru,en,null", "fr"]);

        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);

        pass("Missing trailer has correct nonplayable state");

        expect(await userState()).toEqual(initial);

        expect(await favorites())
            .toEqual(initialFavorites);

        expect(await activeFrames.count()).toBe(0);

        const playerRequests = network.getJournal()
            .filter(entry => [
                "https://www.youtube-nocookie.com",
                "https://player.vimeo.com"
            ].includes(entry.origin));

        expect(playerRequests.length)
            .toBeGreaterThanOrEqual(2);

        expect(playerRequests.every(
            entry => entry.outcome === "blocked"
        )).toBe(true);

        console.log(
            "TRAILER_PLAYER_EVIDENCE:",
            JSON.stringify({
                parentId: A,
                childId: B,
                missingId: C,
                selectedYouTube: YOUTUBE_KEY,
                selectedVimeo: VIMEO_KEY,
                youtubeURL,
                vimeoURL,
                parentRequests: videoRequests.filter(
                    request => request.id === A
                ).map(request => request.languages),
                childRequests: videoRequests.filter(
                    request => request.id === B
                ).map(request => request.languages),
                missingRequests: videoRequests.filter(
                    request => request.id === C
                ).map(request => request.languages),
                blockedPlayerRequests:
                    playerRequests.length,
                externalPlaybackBlocked: true,
                finalActiveFrames:
                    await activeFrames.count(),
                userStatePreserved:
                    JSON.stringify(await userState()) ===
                    JSON.stringify(initial),
                favoritesPreserved:
                    JSON.stringify(await favorites()) ===
                    JSON.stringify(initialFavorites)
            })
        );

        pass("Trailer lifecycle preserves independent user data");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(16);

        console.log(
            "MOVIE_CARD_TRAILER_CHECKS: " + checks
        );

        console.log(
            "RESULT: MOVIE_CARD_TRAILER_PASS"
        );

    } finally {
        releaseVideos();

        console.log(
            "VIDEO_REQUESTS:",
            JSON.stringify(videoRequests, null, 2)
        );

        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
