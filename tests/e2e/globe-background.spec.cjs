// Permanent regression coverage.
// One cycle per graphics mode.
// Extended diagnostics remain separate.

const { test, expect } = require('../helpers/playwright-fixture.cjs');
const {
    installHttpMock
} = require("../helpers/playwright-http-mock.cjs");

test('GLOBE-04 background rendering lifecycle', async ({ page, context }, testInfo) => {
    test.setTimeout(300000);

    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    await installHttpMock(context);

    await context.addInitScript(() => {
        localStorage.setItem('tmdbKey', JSON.stringify('moven-test-key'));

        const disposed = new Map();
        let scene = null;
        let renderer = null;
        let frames = 0;
        let three;
        let observerAttached = false;
        let disposalAttached = false;

        function instrument(T) {
            if (!T?.WebGLRenderer?.prototype ||
                observerAttached) return;

            const OriginalRenderer = T.WebGLRenderer;

            T.WebGLRenderer = new Proxy(OriginalRenderer, {
                construct(target, args, newTarget) {
                    const instance = Reflect.construct(
                        target, args, newTarget
                    );

                    if (instance.domElement?.id !==
                        "earth-webgl-canvas") {
                        return instance;
                    }

                    if (!disposalAttached) {
                        for (const [kind, prototype] of [
                            ['geometry', T.BufferGeometry.prototype],
                            ['material', T.Material.prototype]
                        ]) {
                            const original = prototype.dispose;

                            prototype.dispose = function (...args) {
                                const key = kind + ':' + this.uuid;
                                disposed.set(key, (disposed.get(key) || 0) + 1);
                                return original.apply(this, args);
                            };
                        }
                        disposalAttached = true;
                    }

                    const originalRender = instance.render;

                    instance.render = function (s, camera) {
                        const result = originalRender.apply(
                            this, arguments
                        );
                        scene = s;
                        renderer = instance;
                        frames++;
                        return result;
                    };

                    return instance;
                }
            });

            observerAttached = true;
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

        window.__observerStatus = () => ({
            observerAttached,
            disposalAttached,
            frames,
            threeAvailable: Boolean(window.THREE),
            rendererAvailable: Boolean(renderer),
            sceneAvailable: Boolean(scene),
            globeAvailable: Boolean(window.MovenGlobe)
        });

        window.__resourceSnapshot = () => {
            if (!scene || !renderer) return null;

            const objects = [];
            const geometries = new Set();
            const materials = new Set();
            const outlines = {};

            function collect(root) {
                const ids = new Set();

                root.traverse(object => {
                    if (object.geometry) {
                        ids.add('geometry:' + object.geometry.uuid);
                    }

                    const list = Array.isArray(object.material)
                        ? object.material
                        : [object.material];

                    for (const material of list) {
                        if (material) ids.add('material:' + material.uuid);
                    }
                });

                return [...ids].sort();
            }

            scene.traverse(object => {
                objects.push(object.uuid);

                if (object.geometry) {
                    geometries.add('geometry:' + object.geometry.uuid);
                }

                const list = Array.isArray(object.material)
                    ? object.material
                    : [object.material];

                for (const material of list) {
                    if (material) materials.add('material:' + material.uuid);
                }

                if (object.name.startsWith('watched-country-outline-')) {
                    outlines[object.name] = {
                        uuid: object.uuid,
                        resources: collect(object)
                    };
                }
            });

            const active = [...geometries, ...materials];

            return {
                frames,
                objects: objects.sort(),
                geometries: [...geometries].sort(),
                materials: [...materials].sort(),
                outlines,
                disposed: Object.fromEntries(disposed),
                activeDisposed: active.filter(id => disposed.has(id)),
                gpuGeometries: renderer.info.memory.geometries,
                gpuTextures: renderer.info.memory.textures,
                contextLost: renderer.getContext().isContextLost()
            };
        };
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    await expect(page.locator('#kg-launch-splash')).toHaveCount(0, {timeout: 15000});

    const canvas = page.locator("#earth-webgl-canvas");
    await expect(canvas).toBeVisible({ timeout: 30000 });
    await canvas.scrollIntoViewIfNeeded();

    await expect.poll(async () => {
        return page.evaluate(() => Boolean(
            window.MovenGlobe &&
            window.__resourceSnapshot?.()?.frames > 0
        ));
    }, { timeout: 30000 }).toBe(true);

    console.log("OBSERVER_READY: " + JSON.stringify({
        project: testInfo.project.name,
        ...await page.evaluate(() => window.__observerStatus())
    }));

    const snapshot = () => page.evaluate(() => window.__resourceSnapshot());

    const renderNext = async () => {
        const before = (await snapshot()).frames;

        await expect.poll(async () => {
            return (await snapshot()).frames;
        }, { timeout: 10000 }).toBeGreaterThan(before);
    };

    const setOutlines = codes => page.evaluate(codes => {
        window.MovenGlobe.setWatchedCountryOutlines(codes);
    }, codes);

    const stable = (actual, expected) => {
        expect(actual.objects).toEqual(expected.objects);
        expect(actual.geometries).toEqual(expected.geometries);
        expect(actual.materials).toEqual(expected.materials);
        expect(actual.activeDisposed).toEqual([]);
        expect(actual.contextLost).toBe(false);
    };

    const report = (name, extra = {}) => {
        console.log('RESOURCE_CHECK: ' + JSON.stringify({
            project: testInfo.project.name,
            name,
            ...extra
        }));
    };

    const countries = await page.evaluate(() => {
        const catalog = window.MovenGlobe.catalog;
        const list = Array.isArray(catalog)
            ? catalog
            : Object.values(catalog);

        return list.filter(c =>
            c && c.id &&
            Number.isFinite(c.lat) &&
            Number.isFinite(c.lon)
        ).slice(0, 8);
    });

    expect(countries.length).toBe(8);
    expect(new Set(countries.map(c => c.id)).size).toBe(8);

    await setOutlines([]);
    await page.waitForTimeout(2000);

    const frameCountry = country => page.evaluate(country => {
        window.MovenGlobe.frameCountry(country);
    }, country);

    const hideMarks = () => page.evaluate(() => {
        window.MovenGlobe.hideMarks();
    });

    await frameCountry(countries[0]);
    await renderNext();


    const modes = ['economy', 'balanced', 'maximum'];

    const expectedTextures = {
        economy: 1,
        balanced: 2,
        maximum: 4
    };

    const graphicsErrors = [];

    page.on('console', message => {
        if (/texture error|shader error|THREE\.WebGLProgram: Shader Error/i
            .test(message.text())) {
            graphicsErrors.push(message.text());
        }
    });

    // Simulate the Page Visibility API contract.
    // This does not simulate operating-system suspension.
    await page.evaluate(() => {
        const hiddenDescriptor =
            Object.getOwnPropertyDescriptor(document, 'hidden');

        const visibilityDescriptor =
            Object.getOwnPropertyDescriptor(
                document, 'visibilityState'
            );

        let hidden = false;

        Object.defineProperty(document, 'hidden', {
            configurable: true,
            get: () => hidden
        });

        Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => hidden ? 'hidden' : 'visible'
        });

        window.__backgroundDiagnostic = {
            setHidden(value) {
                hidden = Boolean(value);

                document.dispatchEvent(
                    new Event('visibilitychange')
                );

                return {
                    hidden: document.hidden,
                    visibilityState: document.visibilityState
                };
            },

            restore() {
                if (hiddenDescriptor) {
                    Object.defineProperty(
                        document, 'hidden', hiddenDescriptor
                    );
                } else {
                    delete document.hidden;
                }

                if (visibilityDescriptor) {
                    Object.defineProperty(
                        document,
                        'visibilityState',
                        visibilityDescriptor
                    );
                } else {
                    delete document.visibilityState;
                }

                document.dispatchEvent(
                    new Event('visibilitychange')
                );

                delete window.__backgroundDiagnostic;
            }
        };
    });

    const results = [];

    try {
        for (const mode of modes) {
            await page.evaluate(mode => {
                window.KGGlobeGraphics.setQuality(mode);
            }, mode);

            await expect.poll(async () => {
                const s = await snapshot();

                return s.gpuTextures === expectedTextures[mode] &&
                    !s.contextLost;
            }, { timeout: 30000 }).toBe(true);

            await renderNext();

            const baseline = await snapshot();

            for (let cycle = 1; cycle <= 1; cycle++) {
                const before = await snapshot();

                await page.waitForTimeout(1000);

                const active = await snapshot();

                expect(active.frames)
                    .toBeGreaterThan(before.frames);

                const hiddenState = await page.evaluate(() =>
                    window.__backgroundDiagnostic.setHidden(true)
                );

                expect(hiddenState.hidden).toBe(true);
                expect(hiddenState.visibilityState).toBe('hidden');

                // Allow any already-started frame to finish.
                await page.waitForTimeout(250);

                const hiddenBefore = await snapshot();

                const hiddenDurationMs =
                    2000;

                await page.waitForTimeout(hiddenDurationMs);

                const hiddenAfter = await snapshot();

                expect(hiddenAfter.frames)
                    .toBe(hiddenBefore.frames);

                expect(hiddenAfter.contextLost).toBe(false);

                stable(hiddenAfter, baseline);

                expect(hiddenAfter.gpuTextures)
                    .toBe(baseline.gpuTextures);

                expect(hiddenAfter.gpuGeometries)
                    .toBe(baseline.gpuGeometries);

                const resumedAt = Date.now();

                const visibleState = await page.evaluate(() =>
                    window.__backgroundDiagnostic.setHidden(false)
                );

                expect(visibleState.hidden).toBe(false);
                expect(visibleState.visibilityState).toBe('visible');

                await expect.poll(async () => {
                    return (await snapshot()).frames;
                }, { timeout: 5000 })
                    .toBeGreaterThan(hiddenAfter.frames);

                const resumeMs = Date.now() - resumedAt;

                await page.waitForTimeout(1000);

                const resumed = await snapshot();

                expect(resumed.frames)
                    .toBeGreaterThan(hiddenAfter.frames);

                expect(resumed.contextLost).toBe(false);

                stable(resumed, baseline);

                expect(resumed.gpuTextures)
                    .toBe(baseline.gpuTextures);

                expect(resumed.gpuGeometries)
                    .toBe(baseline.gpuGeometries);

                expect(resumed.activeDisposed).toEqual([]);

                const quality = await page.evaluate(() =>
                    window.KGGlobeGraphics.getQuality()
                );

                expect(quality).toBe(mode);
                expect(errors).toEqual([]);
                expect(graphicsErrors).toEqual([]);

                const result = {
                    project: testInfo.project.name,
                    mode,
                    cycle,
                    hiddenDurationMs,
                    activeFrames: active.frames - before.frames,
                    hiddenFrames:
                        hiddenAfter.frames - hiddenBefore.frames,
                    resumedFrames:
                        resumed.frames - hiddenAfter.frames,
                    resumeMs,
                    gpuTextures: resumed.gpuTextures,
                    gpuGeometries: resumed.gpuGeometries,
                    quality,
                    contextLost: resumed.contextLost,
                    status: 'PASS'
                };

                results.push(result);

                console.log(
                    'BACKGROUND_SAMPLE: ' +
                    JSON.stringify(result)
                );
            }
        }
    } finally {
        await page.evaluate(() => {
            window.__backgroundDiagnostic?.restore();
        });
    }

    expect(results.length).toBe(3);
    expect(errors).toEqual([]);
    expect(graphicsErrors).toEqual([]);

    console.log('BACKGROUND_FINAL: ' + JSON.stringify({
        project: testInfo.project.name,
        scenarios: results.length,
        hiddenFrames: results.reduce(
            (sum, r) => sum + r.hiddenFrames, 0
        ),
        errors: errors.length,
        graphicsErrors: graphicsErrors.length,
        status: 'PASS'
    }));

    console.log('GLOBE-BACKGROUND: PASS');
});
