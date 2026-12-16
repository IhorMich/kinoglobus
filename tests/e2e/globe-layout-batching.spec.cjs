"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

test("FT-11.02 Globe geometry reads finish before layout-affecting writes", async ({page, context, browserName}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgGlobeQuality", "economy");
        const trackedProperties = new Set([
            "--kg-main-header-offset", "--kg-earth-room", "--kg-space-sky-height"
        ]);
        const observer = {reads: 0, writes: 0, readsAfterWrite: 0};
        window.__globeLayoutReadOrder = observer;

        let frame = 0;
        let activeFrame = 0;
        let writeFrame = -1;
        const requestFrame = window.requestAnimationFrame;
        window.requestAnimationFrame = function (callback) {
            return requestFrame.call(window, timestamp => {
                activeFrame = ++frame;
                callback(timestamp);
            });
        };

        const measure = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = function () {
            if (new Error().stack?.includes("fitGlobe")) {
                observer.reads++;
                if (activeFrame === writeFrame) observer.readsAfterWrite++;
            }
            return measure.call(this);
        };

        const setProperty = CSSStyleDeclaration.prototype.setProperty;
        CSSStyleDeclaration.prototype.setProperty = function (name, value, priority) {
            if (trackedProperties.has(name) && new Error().stack?.includes("fitGlobe")) {
                observer.writes++;
                writeFrame = activeFrame;
            }
            return setProperty.call(this, name, value, priority);
        };
    }, LOCAL_ORIGIN);

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});

    const metrics = browserName === "chromium" ? await context.newCDPSession(page) : null;
    if (metrics) await metrics.send("Performance.enable");
    const snap = async () => Object.fromEntries((await metrics.send("Performance.getMetrics")).metrics
        .filter(({name}) => ["LayoutCount", "LayoutDuration", "RecalcStyleCount"].includes(name))
        .map(({name, value}) => [name, value]));
    const before = metrics ? await snap() : null;

    for (const viewport of [{width: 320, height: 740}, {width: 740, height: 430}]) {
        await page.setViewportSize(viewport);
        await expect.poll(() => page.evaluate(() => {
            const root = document.getElementById("roulette-section");
            const actions = document.getElementById("globe-search-actions");
            const filters = document.getElementById("explore-filter-fields");
            const surprises = document.getElementById("surprise-levels-panel");
            const height = parseFloat(root.style.getPropertyValue("--kg-space-sky-height"));
            const gap = parseFloat(getComputedStyle(actions).rowGap) || 0;
            const optionsHeight = surprises.offsetHeight ? surprises.offsetHeight + gap : 0;
            const filtersHeight = filters.parentElement.open ? filters.offsetHeight : 0;
            const compactBottom = actions.getBoundingClientRect().bottom - filtersHeight - optionsHeight;
            const expected = Math.max(220, compactBottom - root.getBoundingClientRect().top + 160);
            return Math.abs(height - expected);
        })).toBeLessThanOrEqual(1);
    }

    const order = await page.evaluate(() => window.__globeLayoutReadOrder);
    expect(order.reads).toBeGreaterThan(0);
    expect(order.writes).toBeGreaterThan(0);
    if (metrics) {
        const after = await snap();
        console.log("FT-11.02 CHROMIUM_LAYOUT:", JSON.stringify(Object.fromEntries(
            Object.entries(after).map(([name, value]) => [name, value - before[name]])
        )));
        await metrics.detach();
    }
    console.log("FT-11.02 READ_WRITE_ORDER:", JSON.stringify(order));
    expect(order.readsAfterWrite).toBe(0);
});
