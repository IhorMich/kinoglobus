const {
    test,
    expect
} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock
} = require("../helpers/playwright-http-mock.cjs");

test("FT-01.07 Camera motion and lifecycle", async ({ page }) => {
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


    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, {timeout: 15000});

    await expect(
        page.locator("html")
    ).not.toHaveClass(/kg-launch-pending/, {
        timeout: 15000
    });

    const canvas = page.locator("#earth-webgl-canvas");

    await expect(canvas).toBeVisible({
        timeout: 30000
    });

    await canvas.scrollIntoViewIfNeeded();

    const snapshot = () => page.evaluate(() => {
        const s = window.__globeTest;

        return {
            frames: s.frames,
            draws: s.draws,
            z: s.cameraZ,
            rx: s.rotationX,
            ry: s.rotationY,
            lost: s.lost,
            spinning: window.MovenGlobe?.isSpinning,
            attached: s.rendererAttached
        };
    });

    await expect.poll(async () => {
        const s = await snapshot();

        return Boolean(
            s.attached &&
            s.frames > 0 &&
            s.draws > 0 &&
            Number.isFinite(s.z) &&
            Number.isFinite(s.rx) &&
            Number.isFinite(s.ry)
        );
    }, {timeout: 30000}).toBe(true);

    pass("Real camera and renderer initialized");

    const contract = await page.evaluate(() => {
        const g = window.MovenGlobe;

        return {
            overview: g.CAMERA_DIST_DEFAULT,
            focus: g.CAMERA_DIST_FOCUS,
            spin: g.CAMERA_DIST_SPIN
        };
    });

    console.log(
        "CAMERA_CONTRACT:",
        JSON.stringify(contract)
    );

    expect(contract.overview).toBe(5.45);
    expect(contract.focus).toBe(4.75);
    expect(contract.spin).toBe(contract.overview);

    pass("Camera distance contract");

    const angleError = (a, b) =>
        Math.abs(Math.atan2(
            Math.sin(a - b),
            Math.cos(a - b)
        ));

    async function startMotion(action, code) {
        return page.evaluate(({action, code}) => {
            const g = window.MovenGlobe;
            const s = window.__globeTest;

            const catalog = g.catalog;

            const entries = Array.isArray(catalog)
                ? catalog
                : catalog instanceof Map
                    ? [...catalog.values()]
                    : Object.values(catalog || {});

            const country =
                catalog?.[code] ||
                entries.find(item =>
                    item &&
                    typeof item === "object" &&
                    [
                        item.code,
                        item.cc,
                        item.id,
                        item.iso,
                        item.iso2,
                        item.iso_a2
                    ].includes(code)
                );

            if (
                !country ||
                !Number.isFinite(country.lat) ||
                !Number.isFinite(country.lon)
            ) {
                throw new Error(
                    "Missing country: " + code
                );
            }

            const before = {
                z: s.cameraZ,
                rx: s.rotationX,
                ry: s.rotationY,
                frame: s.frames
            };

            s.samples = [];
            s.recording = true;

            const target = g.countryToRotations(
                country.lat,
                country.lon
            );

            if (action === "smooth") {
                g.isSpinning = true;

                g.orientGlobeToCountry(
                    country,
                    false,
                    0.065,
                    g.CAMERA_DIST_FOCUS,
                    true
                );
            } else if (action === "frame") {
                g.isSpinning = false;
                g.frameCountry(country);
            } else if (action === "back") {
                g.isSpinning = false;
                g.dollyBack(country);
            } else if (action === "scan") {
                g.beginScan();
            } else {
                throw new Error(
                    "Unknown action: " + action
                );
            }

            return {
                action,
                code,
                before,
                target
            };
        }, {action, code});
    }

    async function waitDistance(target) {
        await expect.poll(async () => {
            const s = await snapshot();

            return Math.abs(s.z - target);
        }, {timeout: 20000}).toBeLessThan(0.02);
    }

    async function stopMotion(label) {
        const samples = await page.evaluate(() => {
            const s = window.__globeTest;

            s.recording = false;

            return s.samples.slice();
        });

        console.log(
            "CAMERA_SAMPLES_" + label + ":",
            JSON.stringify(samples)
        );

        expect(samples.length).toBeGreaterThan(0);

        expect(samples.every(s =>
            Number.isFinite(s.z) &&
            Number.isFinite(s.y) &&
            Number.isFinite(s.rx) &&
            Number.isFinite(s.ry)
        )).toBe(true);

        return samples;
    }

    function verifyMotion(
        label, samples, start, target
    ) {
        const direction = Math.sign(target - start);

        expect(direction).not.toBe(0);

        const low = Math.min(start, target);
        const high = Math.max(start, target);

        const intermediate = samples.filter(s =>
            s.z > low + 0.025 &&
            s.z < high - 0.025
        );

        const unique = new Set(
            intermediate.map(s => s.z.toFixed(5))
        );

        expect(unique.size).toBeGreaterThanOrEqual(3);

        let previous = start;
        let violations = 0;

        for (const s of samples) {
            if (
                (s.z - previous) * direction < -0.002
            ) {
                violations++;
            }

            expect(s.z).toBeGreaterThanOrEqual(
                low - 0.02
            );

            expect(s.z).toBeLessThanOrEqual(
                high + 0.02
            );

            previous = s.z;
        }

        expect(violations).toBe(0);

        expect(
            Math.abs(
                samples.at(-1).z - target
            )
        ).toBeLessThan(0.02);

        console.log(
            "CAMERA_MOTION_" + label + ":",
            JSON.stringify({
                start,
                target,
                final: samples.at(-1).z,
                frames: samples.length,
                intermediate: unique.size,
                violations,
                durationMs:
                    samples.at(-1).t - samples[0].t
            })
        );
    }

    await waitDistance(contract.overview);

    const first = await startMotion("smooth", "JP");

    await waitDistance(contract.focus);

    await expect.poll(async () => {
        const s = await snapshot();

        return Math.max(
            angleError(s.rx, first.target.rotX),
            angleError(s.ry, first.target.rotY)
        );
    }, {timeout: 20000}).toBeLessThan(0.02);

    const zoom = await stopMotion("SMOOTH_JP");

    verifyMotion(
        "ZOOM_IN",
        zoom,
        first.before.z,
        contract.focus
    );

    pass("Smooth camera approach");

    const initialAngleError = Math.max(
        angleError(first.before.rx, first.target.rotX),
        angleError(first.before.ry, first.target.rotY)
    );

    expect(initialAngleError).toBeGreaterThan(0.05);

    const rotationIntermediate = zoom.filter(s => {
        const error = Math.max(
            angleError(s.rx, first.target.rotX),
            angleError(s.ry, first.target.rotY)
        );

        return (
            error > 0.02 &&
            error < initialAngleError - 0.02
        );
    });

    expect(
        rotationIntermediate.length
    ).toBeGreaterThanOrEqual(3);

    pass("Smooth rotation reaches country orientation");

    const back = await startMotion("back", "JP");

    await waitDistance(contract.overview);

    const backSamples = await stopMotion("DOLLY_BACK");

    verifyMotion(
        "ZOOM_OUT",
        backSamples,
        back.before.z,
        contract.overview
    );

    pass("Smooth return to overview");

    const framed = await startMotion("frame", "IT");

    await waitDistance(contract.focus);

    const frameSamples = await stopMotion("FRAME_IT");

    expect(
        Math.abs(frameSamples[0].z - contract.focus)
    ).toBeLessThan(0.001);

    expect(
        angleError(
            frameSamples[0].rx,
            framed.target.rotX
        )
    ).toBeLessThan(0.001);

    expect(
        angleError(
            frameSamples[0].ry,
            framed.target.rotY
        )
    ).toBeLessThan(0.001);

    pass("Immediate country framing");

    const scan = await startMotion("scan", "IT");

    await waitDistance(contract.overview);

    const scanSamples = await stopMotion("SCAN");

    verifyMotion(
        "SCAN_RETURN",
        scanSamples,
        scan.before.z,
        contract.overview
    );

    expect((await snapshot()).spinning).toBe(true);

    pass("Scan restores overview distance");

    const repeat = await startMotion("smooth", "BR");

    await waitDistance(contract.focus);

    await expect.poll(async () => {
        const s = await snapshot();

        return Math.max(
            angleError(s.rx, repeat.target.rotX),
            angleError(s.ry, repeat.target.rotY)
        );
    }, {timeout: 20000}).toBeLessThan(0.02);

    const repeatSamples = await stopMotion("REPEAT_BR");

    verifyMotion(
        "REPEAT_ZOOM",
        repeatSamples,
        repeat.before.z,
        contract.focus
    );

    pass("Repeated camera movement");

    await page.evaluate(() => {
        window.MovenGlobe.isSpinning = false;
    });

    const final = await snapshot();

    expect(final.lost).toBe(0);
    expect(graphicsErrors).toEqual([]);
    expect(errors).toEqual([]);

    console.log("PAGE_ERRORS:", JSON.stringify(errors));
    console.log(
        "GRAPHICS_ERRORS:",
        JSON.stringify(graphicsErrors)
    );

    pass("No graphics errors or context loss");

    expect(checks).toBe(9);

    console.log("CAMERA_CHECKS:", checks);
    console.log("CAMERA_MOTION: PASS");
});
