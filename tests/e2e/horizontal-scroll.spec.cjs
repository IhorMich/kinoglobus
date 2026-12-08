"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

test("FT-09.06 horizontal scrolling exposes edge cards without moving the page", async ({page, context, browserName}) => {
    test.setTimeout(90000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const catalog = createCatalogHttpMock();
    await installHttpMock(context, {mock: {
        async dispatch(input) {
            const response = await catalog.dispatch(input);
            const url = new URL(input.url);
            if (response.status !== 200 || url.pathname !== "/3/discover/movie" ||
                url.searchParams.get("with_release_type") !== "3|2") {
                return response;
            }

            const payload = JSON.parse(response.body);
            const first = payload.results[0];
            if (!first) return response;

            payload.results = Array.from({length: 18}, (_, index) => ({
                ...first,
                id: 975001 + index,
                title: `Release ${index + 1}`,
                original_title: `Release ${index + 1}`
            }));
            payload.total_results = payload.results.length;
            payload.total_pages = 1;
            return {...response, body: JSON.stringify(payload)};
        }
    }});

    await page.emulateMedia({reducedMotion: "reduce"});
    await page.addInitScript(({key, origin}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify(key));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {key: API_KEY, origin: LOCAL_ORIGIN});

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});

    const feed = page.locator("#kg-release-cinema-feed");
    const rail = feed.locator(".overflow-x-auto");
    const cards = rail.locator('[data-release-action="film"]');
    await expect(rail).toBeVisible({timeout: 30000});
    await expect(rail).toHaveCSS("overflow-x", "auto");
    const more = feed.locator('[data-release-action="expand"]');
    await more.scrollIntoViewIfNeeded({timeout: 25000});
    await more.click({timeout: 25000});
    await expect(cards).toHaveCount(18);

    const geometry = () => rail.evaluate(element => ({
        left: element.scrollLeft,
        max: element.scrollWidth - element.clientWidth,
        paddingStart: parseFloat(getComputedStyle(element).paddingInlineStart),
        paddingEnd: parseFloat(getComputedStyle(element).paddingInlineEnd),
        pageX: window.scrollX,
        pageY: window.scrollY,
        pageWidth: document.documentElement.scrollWidth,
        viewportWidth: document.documentElement.clientWidth
    }));
    const left = async () => (await geometry()).left;
    if (browserName === "webkit") {
        await rail.scrollIntoViewIfNeeded();
    } else {
        await rail.hover();
    }
    const before = await geometry();
    expect(before.max).toBeGreaterThan(300);
    expect(before.pageWidth).toBeLessThanOrEqual(before.viewportWidth + 2);

    const scrollMode = browserName === "webkit" ? "scroll-into-view" : "wheel";
    console.log("FT-09.06 input", scrollMode);

    async function scrollToCard(card, delta) {
        // Playwright does not implement mouse.wheel for mobile WebKit.
        if (scrollMode === "scroll-into-view") {
            await card.evaluate(element => element.scrollIntoView({
                behavior: "instant", block: "nearest", inline: "center"
            }));
            return;
        }
        await page.mouse.wheel(delta, 0);
    }

    // Scroll snapping can align the edge card at the rail's inner padding.
    await scrollToCard(cards.first(), -before.max - 500);
    await expect.poll(left).toBeLessThanOrEqual(before.paddingStart + 1);
    await expect(cards.first()).toBeInViewport({ratio: 0.9});
    await expect(cards.last()).not.toBeInViewport();

    await scrollToCard(cards.last(), before.max + 500);
    await expect.poll(left).toBeGreaterThanOrEqual(before.max - before.paddingEnd - 1);
    await expect(cards.last()).toBeInViewport({ratio: 0.9});
    await expect(cards.first()).not.toBeInViewport();

    const end = await geometry();
    expect(Math.abs(end.pageX - before.pageX)).toBeLessThanOrEqual(1);
    expect(Math.abs(end.pageY - before.pageY)).toBeLessThanOrEqual(1);
    await scrollToCard(cards.first(), -before.max - 500);
    await expect.poll(left).toBeLessThanOrEqual(before.paddingStart + 1);
    await expect(cards.first()).toBeInViewport({ratio: 0.9});
    const after = await geometry();
    expect(Math.abs(after.pageX - before.pageX)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.pageY - before.pageY)).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
});
