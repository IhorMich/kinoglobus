// Permanent regression coverage.
// One cycle per graphics mode.
// Extended diagnostics remain separate.

const { test, expect } = require('../helpers/playwright-fixture.cjs');
const {
    installHttpMock
} = require("../helpers/playwright-http-mock.cjs");

test('GLOBE-05 WebGL context recovery', async ({ page, context }, testInfo) => {
    test.setTimeout(600000);

    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    await installHttpMock(context);

    await context.addInitScript(() => {
        localStorage.setItem('tmdbKey', JSON.stringify('moven-test-key'));

        const disposed = new Map();
        let scene = null;
        let renderer = null;
        let frames = 0;
        let cameraRef = null;
        let drawnGeometries = new Set();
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

                    const originalDirect = instance.renderBufferDirect;

        instance.renderBufferDirect = function (
            camera, scene, geometry, material, object, group
        ) {
            const result = originalDirect.apply(this, arguments);

            if (geometry?.uuid &&
                !instance.getContext().isContextLost()) {
                drawnGeometries.add(geometry.uuid);
            }

            return result;
        };

        const originalRender = instance.render;

                    instance.render = function (s, camera) {
                        cameraRef = camera;
        drawnGeometries = new Set();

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

        
        window.__recoveryControl = {
            supported() {
                return Boolean(
                    renderer?.getContext()
                        .getExtension('WEBGL_lose_context')
                );
            },

            initialize() {
                const gl = renderer.getContext();
                const extension =
                    gl.getExtension('WEBGL_lose_context');

                if (!extension) return false;

                const events = {
                    lost: 0,
                    restored: 0,
                    prevented: false
                };

                renderer.domElement.addEventListener(
                    'webglcontextlost',
                    event => {
                        events.lost++;
                        events.prevented = event.defaultPrevented;
                    }
                );

                renderer.domElement.addEventListener(
                    'webglcontextrestored',
                    () => events.restored++
                );

                this.events = events;
                this.extension = extension;

                return true;
            },

            lose() {
                this.extension.loseContext();
            },

            restore() {
                this.extension.restoreContext();
            },

            status() {
                return {
                    ...this.events,
                    contextLost:
                        renderer.getContext().isContextLost(),
                    frames,
                    drawCalls: renderer.info.render.calls,
                    triangles: renderer.info.render.triangles,
                    textures: renderer.info.memory.textures,
                    geometries: renderer.info.memory.geometries
                };
            }
        };

        window.__geometryDiagnostic = {
        snapshot() {
            const rows = [];

            scene.traverse(object => {
                if (!object.geometry) return;

                let effectiveVisible = true;
                let parent = object;

                while (parent) {
                    if (!parent.visible) effectiveVisible = false;
                    parent = parent.parent;
                }

                rows.push({
                    object: object.uuid,
                    name: object.name || '',
                    type: object.type,
                    geometry: object.geometry.uuid,
                    geometryType: object.geometry.type,
                    parentName: object.parent?.name || '',
                    visible: object.visible,
                    effectiveVisible,
                    frustumCulled: object.frustumCulled,
                    drawn: drawnGeometries.has(
                        object.geometry.uuid
                    )
                });
            });

            return {
                gpuGeometries:
                    renderer.info.memory.geometries,
                gpuTextures:
                    renderer.info.memory.textures,
                drawCalls:
                    renderer.info.render.calls,
                triangles:
                    renderer.info.render.triangles,
                drawnGeometries:
                    [...drawnGeometries].sort(),
                rows
            };
        },

        activateHidden() {
            const saved = [];

            scene.traverse(object => {
                saved.push({
                    object,
                    visible: object.visible,
                    frustumCulled: object.frustumCulled
                });
            });

            try {
                scene.traverse(object => {
                    object.visible = true;

                    if (object.geometry) {
                        object.frustumCulled = false;
                    }
                });

                renderer.render(scene, cameraRef);

                return this.snapshot();

            } finally {
                for (const item of saved) {
                    item.object.visible = item.visible;
                    item.object.frustumCulled =
                        item.frustumCulled;
                }

                renderer.render(scene, cameraRef);
            }
        }
    };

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

    
    
    
    expect(await page.evaluate(() =>
        window.__recoveryControl.supported()
    )).toBe(true);

    expect(await page.evaluate(() =>
        window.__recoveryControl.initialize()
    )).toBe(true);

    const control = () => page.evaluate(() =>
        window.__recoveryControl.status()
    );

    const geometrySnapshot = () => page.evaluate(() =>
        window.__geometryDiagnostic.snapshot()
    );

    const activateHidden = () => page.evaluate(() =>
        window.__geometryDiagnostic.activateHidden()
    );

    const results = [];

    for (const mode of modes) {
        await page.evaluate(mode => {
            window.KGGlobeGraphics.setQuality(mode);
        }, mode);

        await expect.poll(async () => {
            const s = await snapshot();

            return !s.contextLost &&
                s.gpuTextures === expectedTextures[mode];
        }, { timeout: 30000 }).toBe(true);

        await renderNext();
        await page.waitForTimeout(1000);

        for (let cycle = 1; cycle <= 1; cycle++) {

            console.log('RECOVERY_START: ' + JSON.stringify({
                project: testInfo.project.name,
                mode,
                cycle
            }));

            const fullBefore = await activateHidden();

            await renderNext();

            const before = await snapshot();
            const beforeGeometry = await geometrySnapshot();
            const beforeControl = await control();

            expect(before.contextLost).toBe(false);
            expect(before.activeDisposed).toEqual([]);

            expect(before.geometries.length).toBe(12);
            expect(before.gpuGeometries).toBe(12);

            expect(fullBefore.gpuGeometries).toBe(12);
            expect(fullBefore.drawnGeometries.length).toBe(12);

            expect(beforeGeometry.drawCalls).toBeGreaterThan(0);
            expect(beforeGeometry.triangles).toBeGreaterThan(0);

            expect(before.gpuTextures)
                .toBe(expectedTextures[mode]);

            await page.evaluate(() =>
                window.__recoveryControl.lose()
            );

            await expect.poll(async () => {
                const s = await control();

                return s.contextLost &&
                    s.lost === beforeControl.lost + 1;
            }, { timeout: 10000 }).toBe(true);

            expect((await control()).prevented).toBe(true);

            await page.waitForTimeout(2000);

            expect((await control()).contextLost).toBe(true);

            const restoreAt = Date.now();

            await page.evaluate(() =>
                window.__recoveryControl.restore()
            );

            await expect.poll(async () => {
                const s = await control();

                return !s.contextLost &&
                    s.restored === beforeControl.restored + 1;
            }, { timeout: 20000 }).toBe(true);

            const restoredEventMs = Date.now() - restoreAt;
            const restored = await control();

            await expect.poll(async () => {
                const s = await control();

                return !s.contextLost &&
                    s.frames > restored.frames &&
                    s.drawCalls > 0 &&
                    s.triangles > 0 &&
                    s.textures === expectedTextures[mode];
            }, { timeout: 30000 }).toBe(true);

            const renderRecoveryMs = Date.now() - restoreAt;

            await page.waitForTimeout(1000);

            const after = await snapshot();
            const afterGeometry = await geometrySnapshot();

            stable(after, before);

            expect(afterGeometry.drawnGeometries)
                .toEqual(beforeGeometry.drawnGeometries);

            expect(afterGeometry.drawCalls)
                .toBe(beforeGeometry.drawCalls);

            expect(afterGeometry.triangles)
                .toBe(beforeGeometry.triangles);

            expect(after.gpuTextures)
                .toBe(expectedTextures[mode]);

            expect(after.gpuGeometries)
                .toBeGreaterThanOrEqual(
                    afterGeometry.drawnGeometries.length
                );

            expect(after.gpuGeometries)
                .toBeLessThanOrEqual(12);

            const activated = await activateHidden();

            expect(activated.gpuGeometries).toBe(12);

            expect(activated.drawnGeometries)
                .toEqual(fullBefore.drawnGeometries);

            expect(activated.drawCalls)
                .toBe(fullBefore.drawCalls);

            expect(activated.triangles)
                .toBe(fullBefore.triangles);

            await renderNext();

            const final = await snapshot();
            const finalGeometry = await geometrySnapshot();
            const finalControl = await control();

            stable(final, before);

            expect(final.gpuGeometries).toBe(12);

            expect(final.gpuTextures)
                .toBe(expectedTextures[mode]);

            expect(finalGeometry.rows)
                .toEqual(beforeGeometry.rows);

            expect(finalGeometry.drawnGeometries)
                .toEqual(beforeGeometry.drawnGeometries);

            expect(finalControl.lost)
                .toBe(beforeControl.lost + 1);

            expect(finalControl.restored)
                .toBe(beforeControl.restored + 1);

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
                lostEvents:
                    finalControl.lost - beforeControl.lost,
                restoredEvents:
                    finalControl.restored - beforeControl.restored,
                restoredEventMs,
                renderRecoveryMs,
                gpuBefore: before.gpuGeometries,
                gpuAfterRecovery: after.gpuGeometries,
                gpuAfterActivation: activated.gpuGeometries,
                gpuFinal: final.gpuGeometries,
                gpuTextures: final.gpuTextures,
                sceneObjects: final.objects.length,
                sceneGeometries: final.geometries.length,
                sceneMaterials: final.materials.length,
                drawnBefore:
                    beforeGeometry.drawnGeometries.length,
                drawnAfter:
                    afterGeometry.drawnGeometries.length,
                drawnAfterActivation:
                    activated.drawnGeometries.length,
                drawCalls: finalGeometry.drawCalls,
                triangles: finalGeometry.triangles,
                sceneIdentityPreserved: true,
                drawIdentityPreserved: true,
                fullGeometryIdentityPreserved: true,
                visibilityPreserved: true,
                activeDisposed: final.activeDisposed.length,
                quality,
                contextLost: final.contextLost,
                errors: errors.length,
                graphicsErrors: graphicsErrors.length,
                status: 'PASS'
            };

            results.push(result);

            console.log(
                'RECOVERY_SAMPLE: ' + JSON.stringify(result)
            );
        }
    }

    expect(results.length).toBe(3);

    console.log('RECOVERY_FINAL: ' + JSON.stringify({
        project: testInfo.project.name,
        scenarios: results.length,
        errors: errors.length,
        graphicsErrors: graphicsErrors.length,
        status: 'PASS'
    }));
});
