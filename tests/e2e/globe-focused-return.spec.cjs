const {
    test,
    expect
} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock
} = require("../helpers/playwright-http-mock.cjs");

test("FT-01.08 permanent focused globe return", async ({ page }) => {
    test.setTimeout(180000);

    const errors = [];
    const graphicsErrors = [];
    const resources = new Map();

    let checks = 0;

    function pass(label) {
        checks++;
        console.log("PASS GLOBE:", label);
    }

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    page.on("console", message => {
        if (
            /texture error|shader error|THREE\.WebGLProgram: Shader Error/i
                .test(message.text())
        ) {
            graphicsErrors.push(message.text());
        }
    });

    page.on("response", response => {
        const url = new URL(response.url());

        if (
            url.pathname.includes("/assets/globe/") ||
            url.pathname.includes("three-r128")
        ) {
            resources.set(
                url.pathname.split("/").pop(),
                response.status()
            );
        }
    });

    await installHttpMock(page);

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


    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, {timeout: 20000});

    await expect(
        page.locator("html")
    ).not.toHaveClass(
        /kg-launch-pending/,
        {timeout: 20000}
    );

    const canvas = page.locator(
        "#earth-webgl-canvas"
    );

    const explore = page.locator(
        "#btn-spin-roulette"
    );

    const journey = page.locator(
        'body > nav.kg-bottom-nav [data-view="journey"]'
    );

    const snapshot = () => page.evaluate(() => {
        const s = window.__globeTest;
        const g = window.MovenGlobe;
        const c = document.getElementById(
            "earth-webgl-canvas"
        );

        const r = c.getBoundingClientRect();

        return {
            frames: s.frames,
            draws: s.draws,
            cameraZ: s.cameraZ,
            lost: s.lost,
            rendererAttached: s.rendererAttached,
            rotationX: s.rotationX,
            rotationY: s.rotationY,
            defaultZ: g.CAMERA_DIST_DEFAULT,
            focusZ: g.CAMERA_DIST_FOCUS,
            spinning: g.isSpinning,
            scrollY: window.scrollY,
            inViewport:
                r.width > 0 &&
                r.height > 0 &&
                r.bottom > 0 &&
                r.top < window.innerHeight
        };
    });

    await canvas.scrollIntoViewIfNeeded();

    await expect.poll(async () => {
        const s = await snapshot();

        return s.rendererAttached &&
            Number.isFinite(s.cameraZ) &&
            s.frames > 0;
    }, {timeout: 20000}).toBe(true);

    await expect.poll(async () => {
        const s = await snapshot();
        return Math.abs(s.cameraZ - s.defaultZ);
    }, {timeout: 20000}).toBeLessThan(0.05);


    pass("Initial globe ready");

    const focusCountry = async code => {
        return page.evaluate(code => {
            const g = window.MovenGlobe;

            const country =
                g.catalog[code] ||
                Object.values(g.catalog).find(c =>
                    c && [
                        c.code,
                        c.cc,
                        c.id,
                        c.iso,
                        c.iso2,
                        c.iso_a2
                    ].includes(code)
                );

            if (!country) {
                throw new Error(
                    "Country not found: " + code
                );
            }

            g.isSpinning = false;
            g.frameCountry(country);

            return {
                code,
                lat: country.lat,
                lon: country.lon,
                focusZ: g.CAMERA_DIST_FOCUS
            };
        }, code);
    };


    for (let attempt = 1; attempt <= 2; attempt++) {

        const code = attempt === 1 ? "IT" : "JP";

        const previousFrame = (await snapshot()).frames;
        const country = await focusCountry(code);

        await expect.poll(async () => {
            const s = await snapshot();

            // The second country has the same camera distance. Only a fresh
            // render can confirm that the new rotation reached the canvas.
            if (s.frames <= previousFrame || s.rotationX == null || s.rotationY == null) return Infinity;
            return Math.abs(
                s.cameraZ - s.focusZ
            );
        }, {timeout: 15000}).toBeLessThan(0.02);

        pass(`Return ${attempt}: Focus established`);

        const before = await snapshot();

        const selectedBefore = await page.evaluate(
            () => {
                const c = window.MovenGlobe.currentCountry;

                return c ? {
                    lat: c.lat,
                    lon: c.lon
                } : null;
            }
        );

        expect(selectedBefore).toEqual({
            lat: country.lat,
            lon: country.lon
        });

        console.log(
            "FOCUS_BEFORE:",
            JSON.stringify({
                attempt,
                country,
                selectedBefore,
                before
            })
        );


        await expect(journey).toBeVisible();
        await journey.click();

        const dialog = page.locator(
            'dialog[open]'
        ).filter({
            has: page.locator("[data-open-globe]")
        });

        await expect(dialog).toHaveCount(
            1, {timeout: 15000}
        );

        pass(`Return ${attempt}: Journey opened`);

        const back = dialog.locator(
            "[data-open-globe]:visible"
        ).first();

        await expect(back).toBeVisible();

        await back.scrollIntoViewIfNeeded();

        const opened = await snapshot();

        await back.click();

        await expect(dialog).toHaveCount(
            0, {timeout: 15000}
        );

        pass(`Return ${attempt}: Journey closed`);

        await expect.poll(async () => {
            return (await snapshot()).inViewport;
        }, {timeout: 15000}).toBe(true);

        pass(`Return ${attempt}: Globe visible`);

        const returned = await snapshot();

        await expect.poll(async () => {
            return (await snapshot()).frames;
        }, {timeout: 15000}).toBeGreaterThan(
            returned.frames
        );

        await expect.poll(async () => {
            return (await snapshot()).draws;
        }, {timeout: 15000}).toBeGreaterThan(
            returned.draws
        );

        pass(`Return ${attempt}: Rendering resumed`);


        const cameraSamples = [];

        for (let i = 0; i < 25; i++) {
            cameraSamples.push(await snapshot());
            await page.waitForTimeout(200);
        }

        const distances = cameraSamples.map(
            s => s.cameraZ
        );

        expect(
            distances.every(Number.isFinite)
        ).toBe(true);

        expect(
            Math.min(...distances)
        ).toBeGreaterThanOrEqual(
            before.focusZ - 0.05
        );

        expect(
            Math.max(...distances)
        ).toBeLessThanOrEqual(
            before.defaultZ + 0.05
        );

        const settled = await snapshot();

        const selectedAfter = await page.evaluate(
            () => {
                const c = window.MovenGlobe.currentCountry;

                return c ? {
                    lat: c.lat,
                    lon: c.lon
                } : null;
            }
        );

        const focusPreserved =
            Math.abs(
                settled.cameraZ - before.focusZ
            ) < 0.05;

        const overviewRestored =
            Math.abs(
                settled.cameraZ - before.defaultZ
            ) < 0.05;

        const countryPreserved =
            JSON.stringify(selectedBefore) ===
            JSON.stringify(selectedAfter);

        console.log(
            "FOCUSED_RETURN_STATE:",
            JSON.stringify({
                attempt,
                code,
                selectedBefore,
                selectedAfter,
                countryPreserved,
                focusPreserved,
                overviewRestored,
                beforeZ: before.cameraZ,
                afterZ: settled.cameraZ,
                minZ: Math.min(...distances),
                maxZ: Math.max(...distances),
                samples: distances.length,
                distances
            })
        );

        expect(focusPreserved).toBe(true);
        expect(overviewRestored).toBe(false);
        expect(countryPreserved).toBe(true);

        expect(selectedAfter).toEqual(selectedBefore);

        const angleDelta = (a, b) =>
            Math.abs(
                Math.atan2(
                    Math.sin(a - b),
                    Math.cos(a - b)
                )
            );

        const allStates = [
            opened,
            returned,
            ...cameraSamples,
            settled
        ];

        for (const state of allStates) {
            expect(
                Math.abs(
                    state.cameraZ - before.cameraZ
                )
            ).toBeLessThan(0.02);

            expect(
                angleDelta(
                    state.rotationX,
                    before.rotationX
                )
            ).toBeLessThan(0.002);

            expect(
                angleDelta(
                    state.rotationY,
                    before.rotationY
                )
            ).toBeLessThan(0.002);

            expect(state.spinning).toBe(false);
            expect(state.lost).toBe(0);
            expect(state.rendererAttached).toBe(true);
        }

        console.log(
            "FOCUSED_STATE_PRESERVED:",
            JSON.stringify({
                attempt,
                code,
                observations: allStates.length,
                countryPreserved,
                focusPreserved,
                maxDistanceDelta: Math.max(
                    ...allStates.map(s =>
                        Math.abs(
                            s.cameraZ - before.cameraZ
                        )
                    )
                ),
                maxRotationXDelta: Math.max(
                    ...allStates.map(s =>
                        angleDelta(
                            s.rotationX,
                            before.rotationX
                        )
                    )
                ),
                maxRotationYDelta: Math.max(
                    ...allStates.map(s =>
                        angleDelta(
                            s.rotationY,
                            before.rotationY
                        )
                    )
                )
            })
        );

        expect(
            cameraSamples.every(
                s => s.lost === 0 &&
                    s.rendererAttached
            )
        ).toBe(true);

        pass(`Return ${attempt}: Camera settled safely`);


        await expect(explore).toBeEnabled();

        pass(`Return ${attempt}: Explore available`);

        const after = await snapshot();

        expect(after.lost).toBe(0);
        expect(after.rendererAttached).toBe(true);

        pass(`Return ${attempt}: WebGL preserved`);

        console.log(
            "RETURN_TELEMETRY:",
            JSON.stringify({
                attempt,
                before,
                opened,
                returned,
                after
            })
        );
    }

    expect(errors).toEqual([]);
    expect(graphicsErrors).toEqual([]);

    pass("No page or graphics errors");

    expect(checks).toBe(18);

    console.log("FOCUSED_RETURN_CHECKS: 18/18");
    console.log("FOCUSED_RETURN_CYCLES: 2/2");
    console.log("FOCUSED_GLOBE_RETURN: PASS");
});
