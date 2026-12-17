"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock} = require("../helpers/playwright-http-mock.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

const themes = ["midnight", "cinematic", "oled", "golden-age", "steel", "cinema-amber"];
const shared = {
    tabs: '.kg-media-switch button[aria-selected="true"]',
    inactiveTab: '.kg-media-switch button[aria-selected="false"]',
    explore: "#btn-spin-text > span:last-child",
};
const movie = {
    heading: "#kg-release-digital-title",
    subtitle: '#kg-home-releases [aria-labelledby="kg-release-digital-title"] [data-release-subtitle]',
    editorialHeading: "#kg-home-europe-title",
    calendar: '#kg-home-releases [data-release-action="calendar"]',
};
const tv = {
    heading: "#kg-series-hub .kg-sh-schedule .kg-sh-heading h3",
    activeService: '#kg-series-hub [data-sh-platform="all"] .kg-sh-platform-label',
    serviceName: '#kg-series-hub [data-sh-platform="netflix"] .kg-sh-platform-label',
    calendar: '#kg-series-hub .kg-sh-schedule [data-release-action="calendar"]',
};
const calendar = {
    heading: "#kg-personal-calendar-title",
    selectedScope: '#kg-personal-calendar [data-mc-scope="tracked"]',
    otherScope: '#kg-personal-calendar [data-mc-scope="all"]',
    date: '#kg-personal-calendar [aria-current="date"]',
    weekday: "#kg-personal-calendar .kg-mc-weekday",
};

function contrast(ink, paper) {
    function luminance(rgb) {
        const values = rgb.map(value => value / 255).map(value =>
            value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
        );
        return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2];
    }
    const alpha = ink[3] / 255;
    const text = luminance(paper.map((channel, i) => ink[i] * alpha + channel * (1 - alpha)));
    const background = luminance(paper);
    return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
}

async function measurements(page, selectors) {
    return page.evaluate(selectors => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d", {willReadFrequently: true});
        function parseColor(color) {
            context.clearRect(0, 0, 1, 1);
            context.fillStyle = "#000";
            context.fillStyle = color;
            context.fillRect(0, 0, 1, 1);
            return Array.from(context.getImageData(0, 0, 1, 1).data);
        }
        function over(front, back) {
            const alpha = front[3] / 255;
            return back.map((channel, i) => front[i] * alpha + channel * (1 - alpha));
        }
        return Object.fromEntries(Object.entries(selectors).map(([name, selector]) => {
            const el = document.querySelector(selector);
            if (!el || !el.getClientRects().length) return [name, {missing: true}];
            const stack = [];
            for (let node = el; node; node = node.parentElement) stack.unshift(getComputedStyle(node));
            let paper = [255, 255, 255];
            let gradient = false;
            for (const style of stack) {
                const layer = parseColor(style.backgroundColor);
                paper = over(layer, paper);
                if (layer[3] === 255) gradient = false;
                if (style.backgroundImage.includes("gradient(")) gradient = true;
            }
            const style = getComputedStyle(el);
            const ink = parseColor(style.color);
            return [name, {
                gradient, ink,
                background: paper.map(Math.round),
                width: el.getBoundingClientRect().width
            }];
        }));
    }, selectors);
}


// Wait for the actual theme styles to settle.
// Do not disable or shorten application transitions.

async function waitForThemeStyle113(page, selectors) {
    let previous = "";
    let stable = 0;

    await expect.poll(async () => {

        const state = await page.evaluate(selectors => {

            const nodes = new Set();

            for (const selector of Object.values(selectors)) {
                let node = document.querySelector(selector);

                while (node) {
                    nodes.add(node);
                    node = node.parentElement;
                }
            }

            const styles = Array.from(nodes, node => {
                const style = getComputedStyle(node);

                return [
                    style.color,
                    style.backgroundColor,
                    style.backgroundImage,
                    style.opacity,
                    style.filter
                ];
            });

            const pendingTransitions = document
                .getAnimations()
                .filter(animation => {
                    const target = animation.effect?.target;

                    return nodes.has(target)
                        && typeof CSSTransition !== "undefined"
                        && animation instanceof CSSTransition
                        && (
                            animation.pending
                            || animation.playState === "running"
                        );
                }).length;

            return {
                styles,
                pendingTransitions
            };

        }, selectors);

        const signature = JSON.stringify(state.styles);

        if (
            state.pendingTransitions === 0
            && signature === previous
        ) {
            stable++;
        } else {
            stable = state.pendingTransitions === 0 ? 1 : 0;
        }

        previous = signature;

        return stable;

    }, {
        message: "Theme colors and gradients must stabilize",
        timeout: 5000,
        intervals: [100, 100, 100]
    }).toBeGreaterThanOrEqual(3);
}


async function gradientSamples(page, selector) {
    const element = page.locator(selector).first();

    await element.scrollIntoViewIfNeeded();

    async function geometry() {
        return element.evaluate(node => {
            const source = node.getBoundingClientRect();

            const owner = node.closest(
                'button, a, [role="button"], [role="tab"]'
            ) || node;

            const text = document.createTreeWalker(
                node, NodeFilter.SHOW_TEXT
            );

            const range = document.createRange();
            const boxes = [];

            while (text.nextNode()) {
                if (!text.currentNode.textContent.trim()) continue;

                range.selectNodeContents(text.currentNode);
                boxes.push(...range.getClientRects());
            }

            const points = (boxes.length ? boxes : [source])
                .flatMap(box =>
                    [0.15, 0.35, 0.5, 0.65, 0.85].map(part => ({
                        x: Math.floor(
                            box.left + box.width * part - source.left
                        ),
                        y: Math.floor(
                            box.top + box.height * 0.5 - source.top
                        )
                    }))
                );

            const hits = points.map(point => {
                const x = source.left + point.x + 0.5;
                const y = source.top + point.y + 0.5;

                const inside = (
                    point.x >= 0 &&
                    point.y >= 0 &&
                    point.x < source.width &&
                    point.y < source.height &&
                    x >= 0 && y >= 0 &&
                    x < innerWidth && y < innerHeight
                );

                const hit = inside
                    ? document.elementFromPoint(x, y)
                    : null;

                const valid = !!hit && (
                    node.contains(hit) ||
                    (
                        owner.contains(hit) &&
                        hit.contains(node)
                    )
                );

                return {
                    x, y, valid,
                    tag: hit?.tagName || null,
                    id: hit?.id || null,
                    className:
                        hit?.getAttribute("class") || null
                };
            });

            return {
                rect: {
                    x: source.x,
                    y: source.y,
                    width: source.width,
                    height: source.height
                },
                points,
                hits,
                valid: hits.length > 0 &&
                    hits.every(hit => hit.valid)
            };
        });
    }

    // HOME-AUDIT regression: wait for stable layout, not just stable colors.
    // Lazy rails can change their heights between the initial hit test and capture.
    // Do not ignore invalid hits or relax contrast/geometry assertions.
    let previous = null;
    let stable = 0;
    let before;
    await expect.poll(async () => {
        const sample = await geometry();
        if (!sample.valid) {
            console.log("GRADIENT_OCCLUSION_DETECTED:", selector, JSON.stringify(sample.hits));
            previous = null;
            stable = 0;
            await element.evaluate(node => node.scrollIntoView({
                block: "center", inline: "nearest", behavior: "instant"
            }));
            return 0;
        }
        const same = previous &&
            JSON.stringify(previous.points) === JSON.stringify(sample.points) &&
            ["x", "y", "width", "height"].every(key =>
                Math.abs(previous.rect[key] - sample.rect[key]) <= .5);
        stable = same ? stable + 1 : 1;
        previous = sample;
        before = sample;
        return stable;
    }, {timeout: 8000, intervals: [100, 150, 200],
        message: `${selector} stable unobstructed sampling`}).toBeGreaterThanOrEqual(3);
    expect(before.valid, `${selector} all sample points unobstructed`).toBe(true);

    const bitmap = await element.screenshot({
        animations: "disabled",
        scale: "css",
        style: selector + ", " + selector +
            " * { color: transparent !important; text-shadow: none !important }"
    });

    const after = await geometry();

    expect(
        after.valid,
        `${selector} unobstructed after capture`
    ).toBe(true);

    expect(after.points).toEqual(before.points);

    for (const key of ["x", "y", "width", "height"]) {
        expect(
            Math.abs(after.rect[key] - before.rect[key]),
            `${selector} capture geometry ${key}`
        ).toBeLessThanOrEqual(1);
    }

    const result = await page.evaluate(
        async ({base64, points}) => {
            const image = new Image();
            image.src = "data:image/png;base64," + base64;
            await image.decode();

            const canvas = document.createElement("canvas");
            canvas.width = image.width;
            canvas.height = image.height;

            const ctx = canvas.getContext("2d", {
                willReadFrequently: true
            });

            ctx.drawImage(image, 0, 0);

            return {
                width: canvas.width,
                height: canvas.height,
                colors: points.map(({x, y}) =>
                    x >= 0 && y >= 0 &&
                    x < canvas.width && y < canvas.height
                        ? Array.from(
                            ctx.getImageData(x, y, 1, 1).data
                          ).slice(0, 3)
                        : null
                )
            };
        },
        {
            base64: bitmap.toString("base64"),
            points: before.points
        }
    );

    expect(result.colors.length).toBe(before.points.length);

    expect(
        result.colors.every(color => color !== null),
        `${selector} sample coordinates inside bitmap`
    ).toBe(true);

    console.log(
        "GRADIENT_HIT_TEST_PASS:",
        selector,
        before.points.length
    );

    return result.colors;
}


test("HOME-DESIGN-11 six themes on Movie, TV and the release calendar", async ({page, context}, testInfo) => {
    // The full matrix measures 18 rendered views. Keep per-view limits intact.
    test.setTimeout(testInfo.project.use.browserName === "webkit" ? 240000 : 110000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context);
    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("tmdbKey", JSON.stringify(key));
            localStorage.setItem("kgGlobeQuality", "economy");
        }
    }, API_KEY);
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.clock.setFixedTime(new Date("2026-12-10T12:00:00+01:00"));
    await page.goto("/", {waitUntil: "domcontentloaded"});
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 20000});
    const captures = process.env.MOVEN_CAPTURE_THEMES && testInfo.project.name === "mobile-samsung";
    const results = [];

    async function run(view, selectors, screenshotAnchor) {
        for (const theme of themes) {
            await page.evaluate(theme => setAppTheme(theme), theme);
            await expect(page.locator("html")).toHaveAttribute("data-kg-theme", theme);
            await page.evaluate(() => document.fonts.ready);
            await waitForThemeStyle113(page, selectors);
            const recorded = await measurements(page, selectors);
            for (const [name, metric] of Object.entries(recorded)) {
                if (metric.missing) continue;
                const paper = metric.gradient ? await gradientSamples(page, selectors[name]) : [metric.background];
                metric.ratio = Math.min(...paper.map(color => contrast(metric.ink, color)));
                if (metric.gradient) metric.samples = paper;
            }

            // Gradient screenshots must not change the
            // previously measured foreground colors.
            const afterSampling = await measurements(
                page, selectors
            );

            for (const [name, metric] of Object.entries(recorded)) {
                if (metric.missing) continue;

                expect(
                    afterSampling[name].ink,
                    `${view} ${theme} ${name} stable foreground`
                ).toEqual(metric.ink);
            }

            console.log("THEME_STABLE:", view, theme);

            const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
            results.push({view, theme, overflow, elements: recorded});
            if (captures && screenshotAnchor) {
                await page.locator(screenshotAnchor).scrollIntoViewIfNeeded();
                await page.screenshot({path: testInfo.outputPath(`${view}-${theme}.png`), animations: "disabled", scale: "css"});
            }
        }
    }

    await run("movie", {...shared, ...movie}, movie.heading);
    await page.locator("#kg-mode-series").click();
    await expect(page.locator(tv.heading)).toBeVisible();
    await run("tv", {...shared, ...tv}, tv.heading);
    await page.locator(tv.calendar).click();
    await expect(page.locator("#kg-personal-calendar[open]")).toBeVisible();
    await run("calendar", calendar, calendar.heading);
    await testInfo.attach("theme-measurements", {
        body: JSON.stringify(results, null, 2),
        contentType: "application/json"
    });

    for (const {view, theme, overflow, elements} of results) {
        expect.soft(overflow, `${view} ${theme} viewport overflow`).toBe(0);
        for (const [name, metrics] of Object.entries(elements)) {
            expect.soft(metrics.missing, `${view} ${theme} ${name} visibility`).not.toBe(true);
            if (metrics.missing) continue;
            expect.soft(metrics.ratio, `${view} ${theme} ${name} contrast`)
                .toBeGreaterThanOrEqual(name === "calendar" ? 3 : 4.5);
        }
    }
    expect(errors).toEqual([]);
});
