"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

const netflix = {provider_id: 8, provider_name: "Netflix", logo_path: "/moven-provider-broken.png"};
const mubi = {provider_id: 11, provider_name: "Mubi"};
const apple = {provider_id: 350, provider_name: "Apple TV+", logo_path: "/moven-provider-working.png"};
const png = fs.readFileSync(path.join(__dirname, "../../assets/branding/moven-icon-32.png"));

function response(data) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(data)};
}

test("HOME-DESIGN-09 service logos and regional availability", async ({page, context}) => {
    test.setTimeout(80000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const base = createCatalogHttpMock();
    const details = [];
    await installHttpMock(context, {
        mock: {
            dispatch(input) {
                const {pathname} = new URL(input.url);
                if (pathname === "/3/watch/providers/tv") return response({results: [netflix, apple]});
                if (pathname.startsWith("/3/network/")) return response({});
                if (pathname === "/3/movie/15774/watch/providers") {
                    details.push(pathname);
                    return response({results: {PL: {flatrate: [netflix, mubi, apple]}}});
                }
                if (pathname === "/3/tv/96346/watch/providers") {
                    details.push(pathname);
                    return response({results: {US: {flatrate: [apple]}}});
                }
                return base.dispatch(input);
            }
        }
    });
    await context.route("**/moven-provider-broken.png", route => route.abort());
    await context.route("**/moven-provider-working.png", route => route.fulfill({contentType: "image/png", body: png}));
    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("kgGlobeQuality", "economy");
            localStorage.setItem("tmdbKey", JSON.stringify(key));
            localStorage.setItem("kgWatchRegion", JSON.stringify("PL"));
        }
    }, API_KEY);
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.clock.setFixedTime(new Date("2026-12-10T12:00:00Z"));
    await page.goto("/", {waitUntil: "domcontentloaded"});
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 20000});

    await page.locator('#kg-home-feature [data-home-act="open"]').click();
    const movie = page.locator('[data-kg-legal-watch][data-film-id="15774"]:visible').first();
    await expect(movie.locator('.kgw-service[title="Netflix"] img')).toHaveAttribute("hidden", "");
    await expect(movie.locator('.kgw-service[title="Netflix"] .kgw-service-fallback')).toHaveText("NE");
    await expect(movie.locator('.kgw-service[title="Netflix"] .kgw-service-fallback')).toBeVisible();
    await expect(movie.locator('.kgw-service[title="Mubi"] .kgw-service-fallback')).toBeVisible();
    await expect(movie.locator('.kgw-service[title="Apple TV+"] img')).toBeVisible();
    await expect(movie.locator('.kgw-service[title="Apple TV+"] .kgw-service-fallback')).toBeHidden();
    await expect(movie.getByText("JustWatch")).toBeVisible();
    await page.locator('#kg-home-feature [data-act="close-film"]').click();

    await page.locator("#kg-mode-series").click();
    const netflixTile = page.locator('#kg-series-hub [data-sh-platform="netflix"]');
    const appleTile = page.locator('#kg-series-hub [data-sh-platform="apple"]');
    // Loading providers replaces the placeholder buttons. Target the hydrated image.
    const netflixImage = netflixTile.locator('img[src$="/moven-provider-broken.png"]');
    await expect(netflixImage).toBeAttached({timeout:15000});
    await netflixImage.evaluate(image => image.closest("button").scrollIntoView({block:"center",behavior:"instant"}));
    await expect(netflixTile.locator("img")).toHaveAttribute("hidden", "", {timeout: 15000});
    await expect(netflixTile.locator(".kgw-service-fallback")).toBeVisible();
    await expect(netflixTile).toHaveAccessibleName("Netflix");
    await expect(appleTile.locator("img")).toBeVisible();
    await expect(appleTile.locator(".kgw-service-fallback")).toBeHidden();
    const width = await page.evaluate(() => innerWidth >= 640 ? "48px" : "30px");
    await expect(netflixTile.locator(".kg-provider-logo")).toHaveCSS("width", width);
    await expect(appleTile.locator(".kg-provider-logo")).toHaveCSS("width", width);

    await page.locator("#kg-series-hub [data-sh-hero] .kg-sh-showcase-ribbon").click();
    const series = page.locator('.kg-series-detail [data-kg-legal-watch][data-film-id="1000000096346"]');
    await expect(series).toHaveCount(1);
    await expect.poll(() => details.includes("/3/tv/96346/watch/providers")).toBe(true);
    await expect(series).toBeHidden();
    await page.evaluate(() => window.KGLegalWatch.setRegion("US"));
    await expect(series.locator('.kgw-service[title="Apple TV+"]')).toBeVisible();
    await expect(series.locator('.kgw-service[title="Netflix"]')).toHaveCount(0);
    await page.evaluate(() => window.KGLegalWatch.setRegion("PL"));
    await expect(series).toBeHidden();
    expect(details).toEqual(["/3/movie/15774/watch/providers", "/3/tv/96346/watch/providers"]);
    expect(errors).toEqual([]);
});
