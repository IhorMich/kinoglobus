const {
    test,
    expect
} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock
} = require("../helpers/playwright-http-mock.cjs");

test("GLOBE-02 graphics profiles and persistence", async ({ page, context }) => {
    test.setTimeout(240000);

    const errors = [];
    const graphicsErrors = [];
    const resources = new Map();

    let checks = 0;

    function pass(label) {
        checks++;
        console.log("PASS GLOBE-02:", label);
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

    await installHttpMock(context);

    await context.addInitScript(() => {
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


                        // Read-only access to the actual rendered scene.
                        window.__readGraphicsProfile = () => {
                            if (!earth?.parent) return null;

                            const material = earth.material;
                            const children = earth.parent.children;

                            const clouds = children.find(object =>
                                object.isMesh &&
                                object.geometry?.type === "SphereGeometry" &&
                                object.material?.type === "MeshLambertMaterial"
                            );

                            const atmosphere = children.find(object =>
                                object.isMesh &&
                                object.geometry?.type === "SphereGeometry" &&
                                object.material?.type === "ShaderMaterial"
                            );

                            const directional = scene.children.find(
                                object => object.isDirectionalLight
                            );

                            const ambient = scene.children.find(
                                object => object.isAmbientLight
                            );

                            const hemisphere = scene.children.find(
                                object => object.isHemisphereLight
                            );

                            const texture = value => {
                                if (!value) return null;

                                const image = value.image;

                                return {
                                    file: image?.src
                                        ? image.src.split("/").pop()
                                        : null,
                                    width: image?.naturalWidth ||
                                        image?.width || 0,
                                    height: image?.naturalHeight ||
                                        image?.height || 0
                                };
                            };

                            const gl = renderer.getContext();

                            const size = renderer.getSize(
                                new window.THREE.Vector2()
                            );

                            return {
                                quality: window.KGGlobeGraphics?.getQuality(),
                                saved: localStorage.getItem("kgGlobeQuality"),
                                frames: state.frames,
                                draws: state.draws,
                                lost: state.lost,
                                contextLost: gl.isContextLost(),
                                pixelRatio: renderer.getPixelRatio(),
                                devicePixelRatio: window.devicePixelRatio || 1,
                                maxTextureSize: renderer.capabilities.maxTextureSize,
                                logicalWidth: size.x,
                                logicalHeight: size.y,
                                width: renderer.domElement.width,
                                height: renderer.domElement.height,
                                bufferWidth: gl.drawingBufferWidth,
                                bufferHeight: gl.drawingBufferHeight,
                                day: texture(material.map),
                                normal: texture(material.normalMap),
                                specular: texture(material.specularMap),
                                night: texture(material.emissiveMap),
                                emissiveIntensity: material.emissiveIntensity,
                                cloudsFound: Boolean(clouds),
                                cloudsVisible: clouds?.visible ?? null,
                                cloudTexture: texture(clouds?.material?.alphaMap),
                                atmosphereFound: Boolean(atmosphere),
                                atmosphereVisible: atmosphere?.visible ?? null,
                                directional: directional?.intensity ?? null,
                                ambient: ambient?.intensity ?? null,
                                hemisphere: hemisphere?.intensity ?? null,
                                geometry: {
                                    widthSegments: earth.geometry.parameters.widthSegments,
                                    heightSegments: earth.geometry.parameters.heightSegments
                                },
                                memory: {
                                    textures: renderer.info.memory.textures,
                                    geometries: renderer.info.memory.geometries
                                }
                            };
                        };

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


    const profiles = {
        economy: {
            dpr: 1,
            highRes: false,
            clouds: false,
            atmosphere: false,
            normal: false,
            specular: false,
            lighting: [1.45, 0.40, 0.22]
        },
        balanced: {
            dpr: 1.5,
            highRes: false,
            clouds: true,
            atmosphere: false,
            normal: false,
            specular: false,
            lighting: [1.25, 0.48, 0.28]
        },
        maximum: {
            dpr: 2,
            highRes: true,
            clouds: true,
            atmosphere: true,
            normal: true,
            specular: true,
            lighting: [1.25, 0.48, 0.28]
        }
    };

    const read = p => p.evaluate(() =>
        window.__readGraphicsProfile?.() ?? null
    );

    function matches(s, mode) {
        if (!s) return false;

        const p = profiles[mode];
        const supported = s.maxTextureSize >= 2048;

        const highRes =
            p.highRes && s.maxTextureSize >= 4096;

        const dayFile = highRes
            ? "earth-day-4k.jpg"
            : "earth-day-2k.jpg";

        const ratio = Math.min(
            s.devicePixelRatio,
            p.dpr
        );

        const clouds = p.clouds && supported;
        const normal = p.normal && supported;
        const specular = p.specular && supported;

        return (
            s.quality === mode &&
            s.saved === mode &&
            s.pixelRatio === ratio &&

            s.width > 0 &&
            s.height > 0 &&

            s.width === Math.floor(
                s.logicalWidth * ratio
            ) &&

            s.height === Math.floor(
                s.logicalHeight * ratio
            ) &&

            s.bufferWidth === s.width &&
            s.bufferHeight === s.height &&

            s.day?.file === dayFile &&
            s.day?.width === (highRes ? 4096 : 2048) &&
            s.day?.height > 0 &&

            s.cloudsFound &&
            s.cloudsVisible === clouds &&

            (
                clouds
                    ? s.cloudTexture?.file === "earth-clouds.jpg"
                    : s.cloudTexture === null
            ) &&

            s.atmosphereFound &&
            s.atmosphereVisible === p.atmosphere &&

            (
                normal
                    ? s.normal?.file === "earth-normal.png"
                    : s.normal === null
            ) &&

            (
                specular
                    ? s.specular?.file === "earth-specular.png"
                    : s.specular === null
            ) &&

            s.night === null &&
            s.emissiveIntensity === 0 &&

            s.directional === p.lighting[0] &&
            s.ambient === p.lighting[1] &&
            s.hemisphere === p.lighting[2] &&

            s.geometry.widthSegments === 64 &&
            s.geometry.heightSegments === 48 &&

            s.frames > 0 &&
            s.draws > 0 &&
            s.lost === 0 &&
            !s.contextLost
        );
    }

    const resourceBaselines = new Map();

    async function verifyProfile(p, mode, label) {
        try {
            await expect.poll(async () => {
                return matches(await read(p), mode);
            }, {
                timeout: 30000
            }).toBe(true);
        } catch (error) {
            console.log(
                "PROFILE_FAILURE:",
                JSON.stringify({
                    mode,
                    expected: profiles[mode],
                    observed: await read(p)
                })
            );

            throw error;
        }

        const before = await read(p);

        await expect.poll(async () => {
            const after = await read(p);

            return (
                matches(after, mode) &&
                after.frames > before.frames &&
                after.draws > before.draws
            );
        }, {
            timeout: 15000
        }).toBe(true);

        const state = await read(p);
        if (p === page) {
            const {memory} = state;
            expect(memory.textures).toBeGreaterThan(0);
            expect(memory.geometries).toBeGreaterThan(0);
            if (resourceBaselines.has(mode)) {
                expect(memory, `WebGL resource counts after returning to ${mode}`)
                    .toEqual(resourceBaselines.get(mode));
            } else {
                resourceBaselines.set(mode, memory);
            }
        }
        console.log("PROFILE_STATE:", JSON.stringify(state));
        pass(label);
    }

    async function openSettings(p) {
        const dialog = p.locator("#settings");

        await p.locator(
            '[data-path="nastrojki"]'
        ).filter({ visible: true }).click();

        await expect(dialog).toBeVisible();

        return dialog;
    }

    async function verifySelection(p, dialog, mode) {
        await expect(
            dialog.locator(
                `[data-kgs-graphics="${mode}"]`
            )
        ).toHaveAttribute("aria-checked", "true");

        await expect(
            dialog.locator(
                '[data-kgs-graphics][aria-checked="true"]'
            )
        ).toHaveCount(1);

        for (const candidate of Object.keys(profiles)) {
            const button = dialog.locator(
                `[data-kgs-graphics="${candidate}"]`
            );

            await expect(button).toHaveAttribute(
                "aria-checked",
                String(candidate === mode)
            );

            await expect(button).toHaveAttribute(
                "tabindex",
                candidate === mode ? "0" : "-1"
            );
        }

        expect(await p.evaluate(() =>
            localStorage.getItem("kgGlobeQuality")
        )).toBe(mode);

        expect(await p.evaluate(() =>
            window.KGGlobeGraphics.getQuality()
        )).toBe(mode);
    }

    async function closeSettings(p, dialog) {
        await dialog.locator("[data-kgs-close]").click();

        await expect(dialog).not.toBeVisible();

        await p.locator(
            "#earth-webgl-canvas"
        ).scrollIntoViewIfNeeded();
    }

    async function selectProfile(p, mode) {
        const dialog = await openSettings(p);

        await dialog.locator(
            `[data-kgs-graphics="${mode}"]`
        ).click();

        await verifySelection(p, dialog, mode);
        await closeSettings(p, dialog);
    }

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, { timeout: 15000 });

    await verifyProfile(
        page,
        "maximum",
        "Default maximum profile applied"
    );

    const initialDialog = await openSettings(page);

    await expect(
        initialDialog.locator("[data-kgs-graphics]")
    ).toHaveCount(3);

    await verifySelection(
        page,
        initialDialog,
        "maximum"
    );

    await closeSettings(page, initialDialog);

    pass("Three graphics choices and default selection");

    for (const mode of [
        "economy",
        "balanced",
        "maximum"
    ]) {
        await selectProfile(page, mode);

        await verifyProfile(
            page,
            mode,
            `UI selection and actual ${mode} profile`
        );
    }

    // Repeated changes exercise texture replacement.
    for (const mode of [
        "economy",
        "maximum",
        "balanced"
    ]) {
        await selectProfile(page, mode);

        await verifyProfile(
            page,
            mode,
            `Repeated switch to ${mode}`
        );
    }

    // Consecutive changes without waiting for texture loading.
    const rapid = await openSettings(page);

    for (const mode of [
        "maximum",
        "economy",
        "maximum",
        "balanced",
        "economy"
    ]) {
        await rapid.locator(
            `[data-kgs-graphics="${mode}"]`
        ).click();
    }

    await verifySelection(page, rapid, "economy");
    await closeSettings(page, rapid);

    await verifyProfile(
        page,
        "economy",
        "Consecutive switches retain final profile"
    );

    // Ensure the final state remains correct after pending
    // asynchronous texture callbacks have had time to finish.
    await page.waitForTimeout(1500);

    await verifyProfile(
        page,
        "economy",
        "Final profile remains stable"
    );

    expect(resourceBaselines.size).toBe(3);
    const economy = resourceBaselines.get("economy");
    const maximum = resourceBaselines.get("maximum");
    expect(economy.textures).toBeLessThan(maximum.textures);
    console.log("FT-11.01 WEBGL_RESOURCES:", JSON.stringify(Object.fromEntries(resourceBaselines)));
    pass("Repeated profile changes return to the same texture and geometry counts");

    const reopened = await openSettings(page);

    await verifySelection(
        page,
        reopened,
        "economy"
    );

    await closeSettings(page, reopened);

    pass("Graphics selection survives settings reopening");

    // Leave a non-default profile saved.
    await selectProfile(page, "balanced");

    await verifyProfile(
        page,
        "balanced",
        "Non-default profile saved before fresh page"
    );

    // A fresh page uses the same storage without forcing
    // a reload during active requests.
    const restored = await context.newPage();

    restored.on("pageerror", error => {
        errors.push(error.message);
    });

    restored.on("console", message => {
        if (
            /texture error|shader error|THREE\.WebGLProgram: Shader Error/i
                .test(message.text())
        ) {
            graphicsErrors.push(message.text());
        }
    });

    const restoredResponse = await restored.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(restoredResponse.status()).toBe(200);

    await expect(
        restored.locator("#kg-launch-splash")
    ).toHaveCount(0, { timeout: 15000 });

    await restored.locator(
        "#earth-webgl-canvas"
    ).scrollIntoViewIfNeeded();

    await verifyProfile(
        restored,
        "balanced",
        "Saved graphics profile restored on fresh page"
    );

    const restoredDialog = await openSettings(restored);

    await verifySelection(
        restored,
        restoredDialog,
        "balanced"
    );

    await closeSettings(restored, restoredDialog);

    pass("Restored graphics UI matches renderer");

    const originalState = await read(page);
    const restoredState = await read(restored);

    expect(originalState.lost).toBe(0);
    expect(restoredState.lost).toBe(0);

    expect(originalState.contextLost).toBe(false);
    expect(restoredState.contextLost).toBe(false);

    expect(errors, errors.join("\n")).toEqual([]);

    expect(
        graphicsErrors,
        graphicsErrors.join("\n")
    ).toEqual([]);

    pass("No graphics errors or context loss");

    await restored.close();

    expect(checks).toBe(16);

    console.log("GRAPHICS_PROFILES: 3/3");
    console.log("GRAPHICS_ERRORS:", JSON.stringify(graphicsErrors));
    console.log("PAGE_ERRORS:", JSON.stringify(errors));
    console.log("GLOBE_GRAPHICS_CHECKS:", checks);
    console.log("GLOBE-02: PASS");
});
