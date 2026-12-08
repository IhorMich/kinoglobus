const {
    test,
    expect
} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock
} = require("../helpers/playwright-http-mock.cjs");

test("GLOBE-01 rendering, gestures and lifecycle", async ({ page }) => {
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

    const canvas = page.locator("#earth-webgl-canvas");

    await expect(canvas).toBeVisible({
        timeout: 30000
    });

    await canvas.scrollIntoViewIfNeeded();

    const snapshot = () => page.evaluate(() => {
        const canvas =
            document.getElementById("earth-webgl-canvas");

        return {
            ...window.__globeTest,
            width: canvas.width,
            height: canvas.height,
            quality:
                window.KGGlobeGraphics?.getQuality() ?? null,
            spinning:
                window.MovenGlobe?.isSpinning ?? null
        };
    });

    try {
        await expect.poll(async () => {
            const s = await snapshot();

            return (
                s.rendererAttached &&
                s.frames > 0 &&
                s.draws > 0 &&
                Number.isFinite(s.rotationY) &&
                Number.isFinite(s.cameraZ)
            );
        }, {
            timeout: 30000
        }).toBe(true);
    } catch (error) {
        const s = await snapshot();

        console.log(
            "OBSERVER_STATE:",
            JSON.stringify(s)
        );

        console.log(
            "FAILED_CONDITIONS:",
            JSON.stringify({
                rendererAttached: s.rendererAttached,
                framesPositive: s.frames > 0,
                drawsPositive: s.draws > 0,
                rotationFinite: Number.isFinite(s.rotationY),
                cameraFinite: Number.isFinite(s.cameraZ)
            })
        );

        console.log(
            "RUNTIME_STATE:",
            JSON.stringify(await page.evaluate(() => ({
                threeRevision: window.THREE?.REVISION ?? null,
                rendererType: typeof window.THREE?.WebGLRenderer,
                threeDescriptor: (() => {
                    const d = Object.getOwnPropertyDescriptor(
                        window, "THREE"
                    );

                    return d ? {
                        getter: typeof d.get,
                        setter: typeof d.set,
                        configurable: d.configurable
                    } : null;
                })(),
                globeAPI: Boolean(window.MovenGlobe),
                globeKeys: Object.keys(window.MovenGlobe || {}),
                graphicsAPI: Boolean(window.KGGlobeGraphics),
                graphicsQuality:
                    window.KGGlobeGraphics?.getQuality() ?? null
            })))
        );

        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );

        console.log(
            "GRAPHICS_ERRORS:",
            JSON.stringify(graphicsErrors)
        );

        console.log(
            "RESOURCES:",
            JSON.stringify([...resources])
        );

        throw error;
    }

    expect(await page.evaluate(
        () => window.THREE.REVISION
    )).toBe("128");

    expect(await page.evaluate(
        () => Boolean(window.MovenGlobe && window.KGGlobeGraphics)
    )).toBe(true);

    pass("Three.js and application graphics initialized");

    const initial = await snapshot();

    expect(
        initial.contexts.some(context => context.available)
    ).toBe(true);

    expect(initial.width).toBeGreaterThan(0);
    expect(initial.height).toBeGreaterThan(0);

    pass("WebGL context and drawing buffer");

    await expect.poll(() => {
        return (
            resources.get("three-r128.min.js") === 200 &&
            resources.get("milky-way.jpg") === 200 &&
            (
                resources.get("earth-day-4k.jpg") === 200 ||
                resources.get("earth-day-2k.jpg") === 200 ||
                resources.get("earth_atmos_2048.jpg") === 200
            )
        );
    }, {
        timeout: 20000
    }).toBe(true);

    pass("Local graphics resources");

    await expect.poll(
        async () => (await snapshot()).draws,
        { timeout: 10000 }
    ).toBeGreaterThan(initial.draws);

    pass("Real WebGL rendering continues");

    function angleDifference(a, b) {
        return Math.abs(
            Math.atan2(Math.sin(a - b), Math.cos(a - b))
        );
    }

    const idle = await snapshot();

    await expect.poll(async () => {
        const s = await snapshot();

        return angleDifference(
            s.rotationY,
            idle.rotationY
        );
    }, {
        timeout: 15000
    }).toBeGreaterThan(0.005);

    pass("Automatic globe rotation");

    // Dispatch touch events through the actual application
    // handlers, without changing rotation or camera state.
    async function gesture(kind) {
        return page.evaluate(kind => {
            const canvas =
                document.getElementById("earth-webgl-canvas");

            const rect = canvas.getBoundingClientRect();
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;

            function touch(id, clientX, clientY) {
                return {
                    identifier: id,
                    target: canvas,
                    clientX,
                    clientY,
                    pageX: clientX + scrollX,
                    pageY: clientY + scrollY
                };
            }

            function dispatch(type, touches) {
                const event = new Event(type, {
                    bubbles: true,
                    cancelable: true
                });

                Object.defineProperty(event, "touches", {
                    value: touches
                });

                canvas.dispatchEvent(event);

                return event.defaultPrevented;
            }

            let prevented;

            if (kind === "horizontal") {
                dispatch("touchstart", [
                    touch(1, x - 40, y)
                ]);

                prevented = dispatch("touchmove", [
                    touch(1, x + 40, y)
                ]);
            } else if (kind === "vertical") {
                dispatch("touchstart", [touch(1, x, y - 40)]);
                prevented = dispatch("touchmove", [touch(1, x, y + 40)]);
            } else if (kind === "after-cancel") {
                dispatch("touchstart", [touch(1, x - 40, y)]);
                dispatch("touchcancel", []);
                prevented = dispatch("touchmove", [touch(1, x + 40, y)]);
            } else if (kind === "tilt") {
                dispatch("touchstart", [touch(1, x - 30, y - 25), touch(2, x + 30, y - 25)]);
                prevented = dispatch("touchmove", [touch(1, x - 30, y + 25), touch(2, x + 30, y + 25)]);
            } else {
                dispatch("touchstart", [
                    touch(1, x - 30, y),
                    touch(2, x + 30, y)
                ]);

                prevented = dispatch("touchmove", [
                    touch(1, x - 60, y),
                    touch(2, x + 60, y)
                ]);
            }

            dispatch("touchend", []);

            return prevented;
        }, kind);
    }

    await expect(page.locator("#earth-webgl-canvas")).toHaveCSS("touch-action", "pan-y");
    expect(await gesture("vertical")).toBe(false);
    expect(await gesture("after-cancel")).toBe(false);
    pass("Vertical gestures remain available to the page and cancelled gestures are cleared");

    const beforeDrag = await snapshot();

    expect(await gesture("horizontal")).toBe(true);

    await expect.poll(async () => {
        const s = await snapshot();

        return angleDifference(
            s.rotationY,
            beforeDrag.rotationY
        );
    }, {
        timeout: 10000
    }).toBeGreaterThan(0.15);

    pass("Horizontal touch rotates Earth");

    const beforeTilt = await snapshot();
    expect(await gesture("tilt")).toBe(true);
    await expect.poll(async () => {
        return angleDifference((await snapshot()).rotationX, beforeTilt.rotationX);
    }, {timeout: 10000}).toBeGreaterThan(0.1);
    pass("Two-finger vertical drag tilts Earth");

    const beforePinch = await snapshot();

    expect(await gesture("pinch")).toBe(true);

    await expect.poll(
        async () => (await snapshot()).cameraZ,
        { timeout: 10000 }
    ).toBeLessThan(beforePinch.cameraZ - 0.1);

    pass("Two-finger pinch changes camera distance");

    const defaultDistance = await page.evaluate(() => {
        window.MovenGlobe.beginScan();

        return window.MovenGlobe.CAMERA_DIST_DEFAULT;
    });

    expect((await snapshot()).spinning).toBe(true);

    expect(await gesture("horizontal")).toBe(false);
    expect(await gesture("pinch")).toBe(false);

    pass("Manual gestures blocked during scan");

    await page.evaluate(() => {
        const globe = window.MovenGlobe;

        globe.isSpinning = false;
        globe.dollyBack(globe.currentCountry);
    });

    await expect.poll(async () => {
        const s = await snapshot();

        return Math.abs(s.cameraZ - defaultDistance);
    }, {
        timeout: 20000
    }).toBeLessThan(0.05);

    expect((await snapshot()).spinning).toBe(false);

    pass("Camera returns to overview distance");

    const settings = page.locator("#settings");

    // Exercise the real dialog lifecycle.
    await settings.evaluate(dialog => dialog.showModal());

    await expect(settings).toBeVisible();

    await expect.poll(async () => {
        const before = (await snapshot()).frames;

        await page.waitForTimeout(400);

        return (await snapshot()).frames - before;
    }, {
        timeout: 10000
    }).toBe(0);

    pass("Rendering pauses while settings are open");

    const paused = await snapshot();

    await settings.evaluate(dialog => dialog.close());

    await expect(settings).not.toBeVisible();

    await canvas.scrollIntoViewIfNeeded();

    await expect.poll(
        async () => (await snapshot()).frames,
        { timeout: 10000 }
    ).toBeGreaterThan(paused.frames);

    pass("Rendering resumes after settings close");

    async function responsiveBuffer() {
        return page.evaluate(() => {
            const canvas =
                document.getElementById("earth-webgl-canvas");

            const container =
                document.getElementById("earth-canvas-container");

            if (!canvas || !container) return null;

            const context =
                canvas.getContext("webgl2") ||
                canvas.getContext("webgl");

            if (!context || context.isContextLost()) {
                return null;
            }

            const ratio = Math.min(
                window.devicePixelRatio || 1,
                2
            );

            const width = container.clientWidth;
            const height = container.clientHeight;

            const expectedWidth =
                Math.floor(width * ratio);

            const expectedHeight =
                Math.floor(height * ratio);

            return {
                width,
                height,
                ratio,
                bufferWidth: canvas.width,
                bufferHeight: canvas.height,
                actualWidth: context.drawingBufferWidth,
                actualHeight: context.drawingBufferHeight,
                expectedWidth,
                expectedHeight,
                valid:
                    width > 0 &&
                    height > 0 &&
                    canvas.clientWidth === width &&
                    canvas.clientHeight === height &&
                    canvas.width === expectedWidth &&
                    canvas.height === expectedHeight &&
                    context.drawingBufferWidth ===
                        expectedWidth &&
                    context.drawingBufferHeight ===
                        expectedHeight
            };
        });
    }

    async function verifyResponsiveBuffer(label) {
        await expect.poll(async () => {
            const state = await responsiveBuffer();

            return state?.valid === true;
        }).toBe(true);

        const state = await responsiveBuffer();

        expect(state.valid).toBe(true);

        console.log(
            "GLOBE_BUFFER_" + label + ":",
            JSON.stringify(state)
        );
    }

    await verifyResponsiveBuffer("MOVIES_BEFORE");

    const visible = await snapshot();

    await page.locator("#kg-mode-series").click();

    await expect(
        page.locator("#view-series")
    ).toBeVisible({
        timeout: 30000
    });

    await expect(
        page.locator("#view-films")
    ).not.toBeVisible();

    await expect(
        page.locator("#kg-mode-series")
    ).toHaveAttribute("aria-selected", "true");

    await expect(canvas).toBeVisible();

    await verifyResponsiveBuffer("SERIES");

    await canvas.scrollIntoViewIfNeeded();

    const seriesState = await snapshot();

    await expect.poll(
        async () => (await snapshot()).frames,
        { timeout: 10000 }
    ).toBeGreaterThan(seriesState.frames);

    pass("Shared globe remains operational in series mode");

    await page.locator("#kg-mode-films").click();

    await expect(
        page.locator("#view-films")
    ).toBeVisible({ timeout: 30000 });

    await expect(
        page.locator("#view-series")
    ).not.toBeVisible();

    await expect(
        page.locator("#kg-mode-films")
    ).toHaveAttribute("aria-selected", "true");

    await expect(canvas).toBeVisible({
        timeout: 30000
    });

    await canvas.scrollIntoViewIfNeeded();

    await verifyResponsiveBuffer("MOVIES_RETURNED");

    const returned = await snapshot();

    await expect.poll(
        async () => (await snapshot()).frames,
        { timeout: 10000 }
    ).toBeGreaterThan(returned.frames);

    pass("Shared globe remains operational after returning to movies");

    const final = await snapshot();

    console.log(
        "GLOBE_FINAL_STATE:",
        JSON.stringify(final)
    );

    console.log(
        "GLOBE_RESOURCES:",
        JSON.stringify([...resources])
    );

    console.log(
        "GRAPHICS_ERRORS:",
        JSON.stringify(graphicsErrors)
    );

    console.log(
        "PAGE_ERRORS:",
        JSON.stringify(errors)
    );

    expect(final.lost).toBe(0);
    expect(final.width).toBeGreaterThan(0);
    expect(final.height).toBeGreaterThan(0);
    expect(graphicsErrors).toEqual([]);
    expect(errors).toEqual([]);

    pass("No graphics errors or context loss");

    expect(checks).toBe(16);

    console.log("GLOBE_CHECKS:", checks);
    console.log("PAGE_ERRORS_COUNT:", errors.length);
    console.log("GLOBE-01: PASS");
});
