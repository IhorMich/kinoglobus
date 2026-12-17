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

test("FT-01.07 Camera global search integration",
async ({page,context}) => {

    test.setTimeout(180000);

    const errors = [];
    const requests = [];
    const details = [];
    const countryPools = new Map();
    const globalMovies = new Map();

    function getCountryPool(code) {
        if (countryPools.has(code)) {
            return countryPools.get(code);
        }

        const countryNumber =
            (code.charCodeAt(0)-65)*26 +
            (code.charCodeAt(1)-65);

        const pool = movies.map((film,i) => ({
            ...film,
            id:991000 + countryNumber*20 + i,
            title:`FT0106 Global ${code} Film ${i+1}`,
            original_title:
                `FT0106 Global ${code} Film ${i+1}`,
            origin_country:[code],
            original_language:({
                IT:"it", FR:"fr", DE:"de",
                ES:"es", JP:"ja", KR:"ko",
                CN:"zh", IN:"hi", PL:"pl",
                RU:"ru", IR:"fa", KZ:"kk",
                EG:"ar", MA:"ar", TN:"ar",
                DZ:"ar", LB:"ar", BR:"pt",
                PT:"pt", TR:"tr"
            })[code] || "en",
            genre_ids:[
                18,80,27,878,35,16,
                10402,10749,9648,28,12,
                14,36,53,10752,37,10751
            ],
            production_countries:[
                {iso_3166_1:code,name:code}
            ]
        }));

        for (const film of pool) {
            globalMovies.set(film.id,film);
        }

        countryPools.set(code,pool);

        return pool;
    }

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
                /^[A-Z]{2}$/.test(
                    url.searchParams.get(
                        "with_origin_country"
                    ) || ""
                )
            ) {

                const params = Object.fromEntries(
                    url.searchParams
                );

                delete params.api_key;

                const country =
                    params.with_origin_country;

                const rows = getCountryPool(country).filter(m =>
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

                const requestedGenres =
                    params.with_genres || "";

                const matchesGenre = film => {
                    if (!requestedGenres) return true;

                    return requestedGenres
                        .split(",")
                        .every(group =>
                            group.split("|").some(id =>
                                film.genre_ids.includes(
                                    Number(id)
                                )
                            )
                        );
                };

                const matching = rows.filter(matchesGenre);

                const requestedPage =
                    Number(params.page || 1);

                const pageRows = matching.slice(
                    (requestedPage-1)*20,
                    requestedPage*20
                );

                requests.push({
                    params,
                    total:matching.length,
                    returned:pageRows.length,
                    page:requestedPage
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
                        page:requestedPage,
                        total_pages:Math.ceil(
                            matching.length/20
                        ),
                        total_results:matching.length,
                        results:pageRows
                    })
                });

                return;
            }

            const match = url.pathname.match(
                /^\/3\/movie\/(\d+)$/
            );

            const film = match
                ? globalMovies.get(Number(match[1]))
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

        await expect(
            page.locator("#btn-spin-text")
        ).toHaveText("Исследовать");

        expect(
            await page.evaluate(() =>
                document.querySelectorAll(
                    '#country-filter-chips [aria-pressed="true"]'
                ).length
            )
        ).toBe(0);

        pass("Explore mode without selected country");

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

        expect(requests.length).toBeGreaterThan(0);

        expect(
            requests.every(r =>
                /^[A-Z]{2}$/.test(
                    r.params.with_origin_country
                ) &&
                r.total === 12
            )
        ).toBe(true);

        expect(countryPools.size).toBeGreaterThan(0);

        pass("Automatic country selection and controlled pools");

        expect(
            await page.evaluate(
                () => window.MovenGlobe?.isSpinning
            )
        ).toBe(true);

        pass("Globe spinning during active Explore request");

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

        const selected = Array.from(
            globalMovies.values()
        ).find(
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

        // Global selection frames the country at 4.75 and then calls dollyBack.
        // Inspect the recorded render, since the hold ends before the film opens.
        const focusFrame = (await cameraSnapshot()).samples.find(
            s => s.frame > cameraBefore.frames && Math.abs(s.z - 4.75) < 0.02
        );
        expect(focusFrame, "A rendered frame must focus on the winning country").toBeDefined();
        expect(focusFrame.z).toBeCloseTo(4.75, 1);

        // A hidden canvas pauses the return animation until it is visible again.
        await page.locator("#earth-webgl-canvas").scrollIntoViewIfNeeded();
        await expect(page.locator("#earth-webgl-canvas")).toBeInViewport();

        await expect.poll(
            () => page.evaluate(
                () => window.__globeTest.cameraZ
            ),
            {timeout:30000}
        ).toBeCloseTo(5.45, 1);

        await expect.poll(async () => {
            const current = await cameraSnapshot();
            return current.frames > focusFrame.frame && Math.abs(current.z - 5.45) < 0.02;
        }, {timeout: 30000}).toBe(true);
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
            Math.abs(cameraAfter.z - 5.45)
        ).toBeLessThan(0.02);

        expect(cameraAfter.lost).toBe(0);

        console.log(
            "CAMERA_SEARCH_TELEMETRY:",
            JSON.stringify({
                before:cameraBefore.z,
                focus:focusFrame.z,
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

        const selectedCountry =
            selected.origin_country[0];

        expect(
            requests.some(
                r => r.params.with_origin_country ===
                    selectedCountry
            )
        ).toBe(true);

        pass("Selected movie belongs to requested country");

        expect(details.length).toBe(1);

        pass("Exactly one selected movie details request");

        console.log(
            "GLOBAL_COUNTRIES:",
            JSON.stringify([...countryPools.keys()])
        );

        console.log(
            "SELECTED_COUNTRY:",
            selectedCountry
        );

        expect(
            requests.every(r =>
                r.page >= 1 &&
                r.returned >= 0 &&
                r.returned <= 20 &&
                r.returned <= r.total
            )
        ).toBe(true);

        pass("Mock pagination contract preserved");

        expect(
            requests.filter(
                r => r.page > Math.ceil(r.total/20)
            ).every(
                r => r.returned === 0
            )
        ).toBe(true);

        pass("Out-of-range pages contain no duplicate films");

        expect(checks).toBe(17);

        console.log("CHECKS:",checks);
        console.log("GLOBAL_EXPLORE: PASS");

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
