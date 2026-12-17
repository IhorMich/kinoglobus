"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock} = require("../helpers/playwright-http-mock.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

async function expectPoster(frame) {
    await expect(frame).toBeVisible();
    const box = await frame.boundingBox();
    expect(box.width).toBe(160);
    expect(box.height).toBe(240);
    await expect(frame).toHaveCSS("border-radius", "12px");
}

async function expectArtworkRecovery(frame) {
    const image = frame.locator("img").first();
    await expect(image).toHaveCount(1);
    await image.evaluate(node => {
        node.loading = "eager";
        node.src = "/stage-08-missing-poster.jpg";
    });
    await expect(image).toHaveAttribute("data-kg-artwork-error", "");
    await expect(image).toHaveCSS("visibility", "hidden");
    await expect.poll(() => frame.evaluate(node => getComputedStyle(node, "::before").content))
        .toContain("movie");

    await image.evaluate(node => {
        node.src = "/assets/branding/moven-icon-32.png";
    });
    await expect(image).toHaveCSS("visibility", "visible");
    await expect.poll(() => image.evaluate(node => node.complete && node.naturalWidth > 0)).toBe(true);
    expect(await frame.evaluate(node => getComputedStyle(node, "::before").content)).toBe("none");
}

test("HOME-DESIGN-08 portrait cards and artwork recovery", async ({page, context}) => {
    test.setTimeout(80000);
    await installHttpMock(context);
    await context.route("**/stage-08-missing-poster.jpg", route => route.abort());
    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("kgGlobeQuality", "economy");
            localStorage.setItem("tmdbKey", JSON.stringify(key));
        }
    }, API_KEY);
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.clock.setFixedTime(new Date("2026-12-10T12:00:00Z"));
    await page.goto("/", {waitUntil: "domcontentloaded"});
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 20000});

    const release = page.locator("#kg-release-digital-feed .kg-home-release-card > button > span:first-child").first();
    const palette = page.locator("#kg-home-europe .kg-home-film-poster").first();
    await expectPoster(release);
    // The palette is lazy: enter its viewport before asserting its posters.
    await page.locator("#kg-home-europe").scrollIntoViewIfNeeded();
    await expect(palette).toBeVisible({timeout:30000});
    await expectPoster(palette);
    await expectArtworkRecovery(release);
    await expectArtworkRecovery(palette);

    await page.locator("#kg-mode-series").click();
    const series = page.locator('#kg-series-hub [data-sh-feed="top"] .kg-sh-premiere').first();
    const portrait = series.locator(".kg-sh-portrait");
    // HOME-AUDIT regression: adaptive ranked poster contract.
    // The existing release and editorial posters retain the original fixed size.
    // The accepted ranked rail uses six, four or 2.56 card widths per viewport.
    const rankedRail = page.locator('#kg-home-top-tv [data-sh-feed="top"]');
    await expect(portrait).toBeVisible();
    for (const width of [1280, 800, 390]) {
        await page.setViewportSize({width, height: 800});
        await expect.poll(async () => rankedRail.evaluate(rail => {
            const style = getComputedStyle(rail);
            const available = rail.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            const gap = parseFloat(style.columnGap);
            const expected = innerWidth <= 680 ? available * .39 :
                innerWidth <= 980 ? (available - 3 * gap) / 4 : (available - 5 * gap) / 6;
            const frames = Array.from(rail.querySelectorAll('.kg-sh-premiere .kg-sh-portrait'));
            const rects = frames.map(node => node.getBoundingClientRect());
            return rects.length > 1 && expected > 0 && rects.every(r =>
                Math.abs(r.width - expected) <= 1 &&
                Math.abs(r.height - r.width * 1.5) <= 1 &&
                Math.abs(r.top - rects[0].top) <= 1) &&
                document.documentElement.scrollWidth <= innerWidth;
        }), {message: `Ranked TV poster geometry at ${width}px`}).toBe(true);
        console.log('RANKED_POSTER_GEOMETRY_PASS:', width);
    }
    await page.setViewportSize({width:1280,height:800});
    await expect(portrait).toHaveCSS("border-radius", "12px");
    await expectArtworkRecovery(portrait);

    const title = series.locator(".kg-sh-title");
    await expect(title).toHaveCSS("font-size", "13px");
    await expect(title).not.toHaveCSS("white-space", "nowrap");
    const artworkButton = portrait.locator("[data-sh-open]");
    await expect(artworkButton).toHaveAccessibleName(/.+/);
    await artworkButton.click({trial: true});
});
