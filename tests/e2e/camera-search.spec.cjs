"use strict";

const fs = require("node:fs");
const assert = require("node:assert/strict");

const {test,expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const data = JSON.parse(
    fs.readFileSync(
        "tests/fixtures/tmdb/movies.json",
        "utf8"
    )
);

const templates = [];

function walk(value) {
    if (!value || typeof value !== "object") return;

    if (
        value.adult === false &&
        value.title &&
        Array.isArray(value.production_countries) &&
        value.production_countries.some(
            c => c.iso_3166_1 === "IT"
        )
    ) {
        templates.push(value);
    }

    for (const child of Object.values(value)) {
        walk(child);
    }
}

walk(data);

assert.ok(templates.length > 0);

const template = templates.sort(
    (a,b) =>
        Object.keys(b).length -
        Object.keys(a).length
)[0];

const movies = Array.from(
    {length:12},
    (_,i) => ({
        ...template,
        id:990100+i,
        adult:false,
        title:`FT0106 Italy Film ${i+1}`,
        original_title:`FT0106 Italy Film ${i+1}`,
        original_language:"it",
        origin_country:["IT"],
        production_countries:[
            {iso_3166_1:"IT",name:"Italy"}
        ],
        vote_average:8,
        vote_count:500,
        popularity:50-i,
        release_date:"2020-06-15",
        overview:"Controlled Explore test fixture",
        genre_ids:[18],
        genres:[{id:18,name:"Драма"}],
        runtime:110
    })
);

test("FT-01.07 Camera search and repeat preservation",
async ({page,context}) => {

    test.setTimeout(180000);

    const errors = [];
    const requests = [];
    const details = [];

    let armed = false;
    let held = false;
    let released = false;
    let checks = 0;

    let releaseResponse;

    const gate = new Promise(resolve => {
        releaseResponse = resolve;
    });

    function release() {
        if (!released) {
            released = true;
            releaseResponse();
        }
    }

    function pass(message) {
        checks++;
        console.log("PASS:",message);
    }

    page.on("pageerror",error => {
        errors.push(error.message);
    });

    await installHttpMock(context);

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route => {

            const url = new URL(
                route.request().url()
            );

            if (
                armed &&
                url.pathname === "/3/discover/movie" &&
                url.searchParams.get(
                    "with_origin_country"
                ) === "IT"
            ) {

                const params = Object.fromEntries(
                    url.searchParams
                );

                delete params.api_key;

                const rows = movies.filter(m =>
                    m.vote_count >= Number(
                        params["vote_count.gte"] || 0
                    ) &&
                    m.vote_count <= Number(
                        params["vote_count.lte"] ||
                        Infinity
                    ) &&
                    m.vote_average >= Number(
                        params["vote_average.gte"] || 0
                    ) &&
                    m.vote_average <= Number(
                        params["vote_average.lte"] ||
                        Infinity
                    )
                );

                requests.push({
                    params,
                    total:rows.length
                });

                if (!held) {
                    held = true;

                    console.log(
                        "FIRST_DISCOVER_RESPONSE: HELD"
                    );

                    await gate;
                }

                await route.fulfill({
                    status:200,
                    contentType:"application/json",
                    body:JSON.stringify({
                        page:1,
                        total_pages:rows.length ? 1 : 0,
                        total_results:rows.length,
                        results:rows
                    })
                });

                return;
            }

            const match = url.pathname.match(
                /^\/3\/movie\/(\d+)$/
            );

            const film = match
                ? movies.find(
                    m => m.id === Number(match[1])
                )
                : null;

            if (film) {
                details.push(film.id);

                await route.fulfill({
                    status:200,
                    contentType:"application/json",
                    body:JSON.stringify(film)
                });

                return;
            }

            await route.fallback();
        }
    );

    await page.addInitScript(origin => {
        if (location.origin !== origin) return;

        // Sample real camera motion without the high-resolution globe textures
        // competing with the animated film reel on software-rendered WebKit.
        localStorage.setItem("kgGlobeQuality", "economy");
        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );
    },LOCAL_ORIGIN);

    const button = page.locator(
        "#btn-spin-roulette"
    );

    const engine = page.locator("#go");

    try {
    await page.addInitScript(() => {
        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        const state = {
            contexts: [],
            draws: 0,
            frames: 0,
            lost: 0,
            cameraZ: null,
            rotationX: null,
            rotationY: null,
            rendererAttached: false
        };

        state.samples = [];
        state.recording = true;
        window.__globeTest = state;

        state.readLiveCamera = () => {
            const camera = state.liveCamera;

            if (!camera) {
                throw new Error("Live camera unavailable");
            }

            return {
                t: performance.now(),
                position: [
                    camera.position.x,
                    camera.position.y,
                    camera.position.z
                ],
                quaternion: [
                    camera.quaternion.x,
                    camera.quaternion.y,
                    camera.quaternion.z,
                    camera.quaternion.w
                ],
                frame: state.frames
            };
        };

        state.independentSamples = [];
        state.independentTimer = null;

        state.startIndependent = () => {
            if (state.independentTimer !== null) {
                clearInterval(state.independentTimer);
            }

            state.independentSamples = [
                state.readLiveCamera()
            ];

            state.independentTimer = setInterval(() => {
                state.independentSamples.push(
                    state.readLiveCamera()
                );
            }, 25);

            return state.independentSamples[0];
        };

        state.stopIndependent = () => {
            clearInterval(state.independentTimer);
            state.independentTimer = null;

            state.independentSamples.push(
                state.readLiveCamera()
            );

            return state.independentSamples.slice();
        };

        const getContext =
            HTMLCanvasElement.prototype.getContext;

        HTMLCanvasElement.prototype.getContext =
            function (...args) {
                const result = getContext.apply(this, args);

                if (
                    this.id === "earth-webgl-canvas" &&
                    /webgl/i.test(String(args[0]))
                ) {
                    state.contexts.push({
                        type: String(args[0]),
                        available: Boolean(result)
                    });

                    if (result) {
                        this.addEventListener(
                            "webglcontextlost",
                            () => state.lost++,
                            { once: true }
                        );
                    }
                }

                return result;
            };

        for (const name of [
            "WebGLRenderingContext",
            "WebGL2RenderingContext"
        ]) {
            const proto = window[name]?.prototype;

            if (!proto) continue;

            for (const method of [
                "drawElements",
                "drawArrays",
                "drawElementsInstanced",
                "drawArraysInstanced"
            ]) {
                const original = proto[method];

                if (typeof original !== "function") continue;

                proto[method] = function (...args) {
                    const result = original.apply(this, args);

                    if (this.canvas?.id === "earth-webgl-canvas") {
                        state.draws++;
                    }

                    return result;
                };
            }
        }

        // Observe the real Three.js renderer.
        // Do not replace its rendering implementation.
        let three;

        function instrument(value) {
            const proto = value?.WebGLRenderer?.prototype;

            if (!proto || state.rendererAttached) return;

            // Three r128 defines render on the renderer instance.
            const OriginalRenderer = value.WebGLRenderer;

            value.WebGLRenderer = new Proxy(OriginalRenderer, {
                construct(target, args, newTarget) {
                    const renderer = Reflect.construct(
                        target,
                        args,
                        newTarget
                    );

                    if (
                        renderer.domElement?.id !==
                        "earth-webgl-canvas"
                    ) {
                        return renderer;
                    }

                    const originalRender = renderer.render;

                    renderer.render = function (scene, camera) {
                        const result = originalRender.apply(
                            this,
                            arguments
                        );

                        state.liveCamera = camera;
                        state.frames++;
                        state.cameraZ = camera.position.z;
                        if (state.recording) {
                            state.samples.push({
                                t: performance.now(),
                                z: camera.position.z,
                                y: camera.position.y,
                                frame: state.frames
                            });
                        }


                        let earth = null;

                        scene.traverse(object => {
                            if (
                                !earth &&
                                object.isMesh &&
                                object.geometry?.type ===
                                    "SphereGeometry" &&
                                object.material?.type ===
                                    "MeshPhongMaterial"
                            ) {
                                earth = object;
                            }
                        });

                        if (earth?.parent) {
                            state.rotationX =
                                earth.parent.rotation.x;

                            state.rotationY =
                                earth.parent.rotation.y;

                            if (
                                state.recording &&
                                state.samples.length
                            ) {
                                const sample =
                                    state.samples[
                                        state.samples.length - 1
                                    ];

                                sample.rx = state.rotationX;
                                sample.ry = state.rotationY;
                            }

                        }

                        return result;
                    };

                    return renderer;
                }
            });

            state.rendererAttached = true;
        }

        Object.defineProperty(window, "THREE", {
            configurable: true,

            get() {
                return three;
            },

            set(value) {
                three = value;

                if (!value || typeof value !== "object") {
                    return;
                }

                if (typeof value.WebGLRenderer === "function") {
                    instrument(value);
                    return;
                }

                // Three.js UMD can publish an empty namespace
                // before assigning its exported constructors.
                Object.defineProperty(value, "WebGLRenderer", {
                    configurable: true,
                    enumerable: true,

                    get() {
                        return undefined;
                    },

                    set(Renderer) {
                        Object.defineProperty(
                            value,
                            "WebGLRenderer",
                            {
                                configurable: true,
                                enumerable: true,
                                writable: true,
                                value: Renderer
                            }
                        );

                        if (typeof Renderer === "function") {
                            instrument(value);
                        }
                    }
                });
            }
        });
    });

        const response = await page.goto("/",{
            waitUntil:"domcontentloaded"
        });
        const startupStarted = Date.now();

        await expect(
            page.locator("html")
        ).not.toHaveClass(
            /kg-launch-pending/,
            {timeout:15000}
        );

        await page.locator("#explore-filter-toggle").click();
        await expect(
            page.locator("#country-filter-button")
        ).toBeVisible({timeout:10000});

        console.log(
            "STARTUP_READY_MS:",
            Date.now() - startupStarted
        );


        expect(response.status()).toBe(200);

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0, {timeout:15000});

        await expect(
            page.locator("html")
        ).not.toHaveClass(/kg-launch-pending/);

        console.log("STARTUP_READINESS: PASS");

        const cameraSnapshot = async () =>
            page.evaluate(() => {
                const s = window.__globeTest;
                return {
                    z: s.cameraZ,
                    frames: s.frames,
                    lost: s.lost,
                    attached: s.rendererAttached,
                    samples: s.samples.slice()
                };
            });

        await expect.poll(
            () => page.evaluate(
                () => window.__globeTest?.frames || 0
            ),
            {timeout:30000}
        ).toBeGreaterThan(5);

        const cameraBefore = await cameraSnapshot();

        expect(cameraBefore.attached).toBe(true);
        expect(cameraBefore.lost).toBe(0);
        expect(Number.isFinite(cameraBefore.z)).toBe(true);

        console.log(
            "CAMERA_BEFORE:",
            JSON.stringify({
                z:cameraBefore.z,
                frames:cameraBefore.frames
            })
        );

        pass("Application loaded");

        expect(movies.length).toBe(12);

        expect(
            new Set(movies.map(m => m.id)).size
        ).toBe(12);

        expect(
            movies.every(m => m.adult === false)
        ).toBe(true);

        pass("12 unique safe movie fixtures");

        {
const diagnosticFilter =
            page.locator("#country-filter-button");

        const filterGeometry = () =>
            diagnosticFilter.evaluate(el => {
                const r = el.getBoundingClientRect();
                const x = r.left + r.width / 2;
                const y = r.top + r.height / 2;
                const hit = document.elementFromPoint(x, y);

                return {
                    top: r.top,
                    bottom: r.bottom,
                    x,
                    y,
                    viewport: {
                        width: innerWidth,
                        height: innerHeight
                    },
                    scrollY,
                    hitTag: hit?.tagName,
                    hitId: hit?.id,
                    hitInside: !!hit && el.contains(hit),
                    htmlClass: document.documentElement.className
                };
            });

        console.log(
            "FILTER_BEFORE:",
            JSON.stringify(await filterGeometry())
        );

        await diagnosticFilter.evaluate(el => {
            el.scrollIntoView({
                block: "center",
                inline: "nearest",
                behavior: "instant"
            });
        });

        await expect.poll(
            async () => (await filterGeometry()).hitInside,
            {timeout: 10000}
        ).toBe(true);

        console.log(
            "FILTER_AFTER:",
            JSON.stringify(await filterGeometry())
        );

        await diagnosticFilter.click();

        console.log("CENTERED_FILTER_CLICK: PASS");
}

        const italy = page.locator(
            "#country-filter-chips button"
        ).filter({
            hasText:/^Италия$/
        });

        await expect(italy).toHaveCount(1);
        await italy.click();

        await expect(italy).toHaveAttribute(
            "aria-pressed","true"
        );

        pass("Italy selected through real UI");

        await expect(button).toBeEnabled();
        await expect(engine).toBeEnabled();

        armed = true;

        await button.click();

        await expect.poll(
            () => held,
            {timeout:30000}
        ).toBe(true);

        expect(released).toBe(false);
        expect(details.length).toBe(0);

        pass("Search request active and response held");

        const locked = await page.evaluate(() => ({
            exploreDisabled:
                document.getElementById(
                    "btn-spin-roulette"
                ).disabled,

            engineDisabled:
                document.getElementById(
                    "go"
                ).disabled,

            error:
                document.getElementById(
                    "err"
                ).textContent
        }));

        console.log(
            "ACTIVE_REQUEST_LOCK:",
            JSON.stringify(locked)
        );

        expect(locked.exploreDisabled).toBe(true);
        expect(locked.engineDisabled).toBe(true);

        pass("Both controls locked during active request");

        expect(requests.length).toBe(1);

        expect(
            requests[0].params.with_origin_country
        ).toBe("IT");

        expect(requests[0].total).toBe(12);

        pass("Correct country and controlled pool");

        release();

        console.log(
            "FIRST_DISCOVER_RESPONSE: RELEASED"
        );

        await expect.poll(
            () => details.length,
            {timeout:120000}
        ).toBeGreaterThan(0);

        pass("Movie details requested");

        await expect(button).toBeEnabled({
            timeout:120000
        });

        await expect(engine).toBeEnabled();

        pass("Both controls unlocked after search");

        await expect(
            page.locator("#err")
        ).toHaveText("");

        pass("No search error");

        const card = page.locator("#film-details");

        await expect(card).toBeVisible({
            timeout:15000
        });

        const selectedTitle = await page.locator(
            "#title"
        ).textContent();

        const selected = movies.find(
            m => m.title === selectedTitle?.trim()
        );

        expect(selected).toBeTruthy();
        expect(details).toContain(selected.id);

        await expect(card).toContainText(
            selected.title
        );

        console.log("SELECTED_ID:",selected.id);
        console.log("SELECTED_TITLE:",selected.title);

        pass("Visible result matches requested movie");

        await expect.poll(
            () => page.evaluate(
                () => window.MovenGlobe?.isSpinning
            ),
            {timeout:15000}
        ).toBe(false);

        pass("Globe stopped");

        await expect.poll(
            () => page.evaluate(
                () => window.__globeTest.cameraZ
            ),
            {timeout:30000}
        ).toBeCloseTo(4.75, 1);

        const cameraAfter = await cameraSnapshot();

        const searchFrames = cameraAfter.samples.filter(
            s => s.frame > cameraBefore.frames
        );

        expect(searchFrames.length).toBeGreaterThan(0);

        expect(
            searchFrames.every(s =>
                Number.isFinite(s.z) &&
                Number.isFinite(s.y)
            )
        ).toBe(true);

        expect(
            Math.abs(cameraAfter.z - 4.75)
        ).toBeLessThan(0.02);

        expect(cameraAfter.lost).toBe(0);

        console.log(
            "CAMERA_SEARCH_TELEMETRY:",
            JSON.stringify({
                before:cameraBefore.z,
                after:cameraAfter.z,
                frames:searchFrames.length,
                minZ:Math.min(...searchFrames.map(s=>s.z)),
                maxZ:Math.max(...searchFrames.map(s=>s.z)),
                lost:cameraAfter.lost
            })
        );

        console.log("CAMERA_SEARCH_INTEGRATION: PASS");


        expect(errors).toEqual([]);

        pass("No page errors");


        const repeat = page.locator(
            "#btn-spin-another-film"
        );

        await expect(repeat).toBeVisible();
        await expect(repeat).toBeEnabled();

        pass("Repeat search control available");

        let previous = selected;

        const sequence = [selected.id];

        for (let attempt = 1; attempt <= 2; attempt++) {

            const previousTitle = previous.title;
            const previousDetails = details.length;
            const previouslyLoaded = new Set(details);

            // Finish initial layout before timing the repeat, including its click.
            await expect(card).not.toHaveClass(/\bveiled\b/);
            await repeat.evaluate(async button => {
                await document.fonts.ready;
                button.scrollIntoView({block: "center", behavior: "instant"});
            });
            await repeat.click({trial: true});
            const repeatCameraBefore =
                await cameraSnapshot();

            const liveBefore = await page.evaluate(
                () => window.__globeTest.startIndependent()
            );

            await repeat.click();

            await expect.poll(
                async () => {
                    const title = await page.locator(
                        "#title"
                    ).textContent();

                    return movies.some(
                        m => m.title === title?.trim() &&
                             m.title !== previousTitle
                    );
                },
                {timeout:60000}
            ).toBe(true);

            const title = (
                await page.locator("#title").textContent()
            ).trim();

            const next = movies.find(
                m => m.title === title
            );

            expect(next).toBeTruthy();
            expect(next.id).not.toBe(previous.id);

            pass(`Repeat ${attempt}: Different movie`);

            if (previouslyLoaded.has(next.id)) {
                expect(details).toContain(next.id);
                console.log("DETAIL_SOURCE: CACHE_ELIGIBLE", next.id);
            } else {
                await expect.poll(
                    () => details.slice(previousDetails),
                    {timeout:30000}
                ).toContain(next.id);
                console.log("DETAIL_SOURCE: NETWORK", next.id);
            }

            await expect(card.locator('[data-selected-film="' + next.id + '"]'))
                .toBeVisible({timeout: 30000});
            await expect(card).toContainText(next.title);

            expect(
                next.production_countries.some(
                    c => c.iso_3166_1 === "IT"
                )
            ).toBe(true);

            pass(`Repeat ${attempt}: Correct details and country`);

            await expect(button).toBeEnabled({
                timeout:60000
            });

            await expect(engine).toBeEnabled();

            await expect(
                page.locator("#err")
            ).toHaveText("");

            await expect(repeat).toBeEnabled();

            await expect.poll(
                () => page.evaluate(
                    () => window.MovenGlobe?.isSpinning
                ),
                {timeout:15000}
            ).toBe(false);

            expect(errors).toEqual([]);

            pass(`Repeat ${attempt}: Interface recovered`);
            const repeatCameraAfter =
                await cameraSnapshot();

            const repeatFrames =
                repeatCameraAfter.samples.filter(
                    s => s.frame > repeatCameraBefore.frames
                );

            expect(
                Math.abs(
                    repeatCameraAfter.z -
                    repeatCameraBefore.z
                )
            ).toBeLessThan(0.02);

            expect(
                repeatFrames.every(
                    s => Math.abs(
                        s.z - repeatCameraBefore.z
                    ) < 0.02
                )
            ).toBe(true);

            expect(repeatCameraAfter.lost).toBe(0);

            console.log(
                "CAMERA_REPEAT_TELEMETRY:",
                JSON.stringify({
                    attempt,
                    before:repeatCameraBefore.z,
                    after:repeatCameraAfter.z,
                    frames:repeatFrames.length
                })
            );

            const independent = await page.evaluate(
                () => window.__globeTest.stopIndependent()
            );

            expect(independent.length).toBeGreaterThanOrEqual(10);

            const elapsed =
                independent[independent.length - 1].t -
                independent[0].t;

            expect(elapsed).toBeGreaterThan(200);

            for (const sample of independent) {
                expect(sample.position.length).toBe(3);
                expect(sample.quaternion.length).toBe(4);

                expect(
                    [...sample.position, ...sample.quaternion]
                        .every(Number.isFinite)
                ).toBe(true);
            }

            const positionDelta = sample => Math.hypot(
                ...sample.position.map(
                    (value, i) => value - liveBefore.position[i]
                )
            );

            const orientationDelta = sample => {
                const dot = sample.quaternion.reduce(
                    (sum, value, i) =>
                        sum + value * liveBefore.quaternion[i],
                    0
                );

                return 2 * Math.acos(
                    Math.min(1, Math.abs(dot))
                );
            };

            const maxPositionDelta = Math.max(
                ...independent.map(positionDelta)
            );

            const maxOrientationDelta = Math.max(
                ...independent.map(orientationDelta)
            );

            const maxSampleGap = Math.max(
                ...independent.slice(1).map(
                    (sample, i) => sample.t - independent[i].t
                )
            );

            console.log(
                "CAMERA_INDEPENDENT_TELEMETRY:",
                JSON.stringify({
                    attempt,
                    samples: independent.length,
                    elapsed,
                    maxSampleGap,
                    before: liveBefore,
                    after: independent[independent.length - 1],
                    maxPositionDelta,
                    maxOrientationDelta,
                    renderFrames: repeatFrames.length
                })
            );

            expect(maxPositionDelta).toBeLessThan(0.02);
            expect(maxOrientationDelta).toBeLessThan(0.002);
            expect(maxSampleGap).toBeLessThan(500);

            console.log("CAMERA_INDEPENDENT_REPEAT: PASS");
            console.log("CAMERA_REPEAT_PRESERVED: PASS");


            sequence.push(next.id);
            previous = next;
        }

        expect(
            requests.every(
                r => r.params.with_origin_country === "IT"
            )
        ).toBe(true);

        pass("Country preserved across repeat searches");

        console.log(
            "MOVIE_SEQUENCE:",
            JSON.stringify(sequence)
        );

        expect(checks).toBe(20);


        console.log("CHECKS:",checks);
        console.log("REPEAT_SEARCH: PASS");

    } finally {

        release();

        console.log(
            "DISCOVER_REQUESTS:",
            JSON.stringify(requests,null,2)
        );

        console.log(
            "DETAIL_IDS:",
            JSON.stringify(details)
        );

        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );

        console.log(
            "FINAL_DOM:",
            JSON.stringify(
                await page.evaluate(() => ({
                    error:document.getElementById(
                        "err"
                    )?.textContent,
                    title:document.getElementById(
                        "title"
                    )?.textContent,
                    exploreDisabled:
                        document.getElementById(
                            "btn-spin-roulette"
                        )?.disabled,
                    engineDisabled:
                        document.getElementById(
                            "go"
                        )?.disabled
                })).catch(() => null)
            )
        );
    }
});
