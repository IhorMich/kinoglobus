"use strict";

const { test, expect } = require("../helpers/playwright-fixture.cjs");
const { installHttpMock } = require("../helpers/playwright-http-mock.cjs");
const { createCatalogHttpMock } = require("../helpers/tmdb-http-routes.cjs");
const { API_KEY } = require("../helpers/tmdb-http-mock.cjs");

const offset = 1_000_000_000_000;
const nordicCountries = ["SE", "DK", "NO", "FI", "IS"];

function show(id, origin_country, genre_ids, overrides = {}) {
    return {
        id, origin_country, genre_ids,
        name: `Controlled series ${id}`,
        original_name: `Controlled series ${id}`,
        first_air_date: "2020-03-15",
        adult: false,
        vote_count: 600,
        vote_average: 8,
        popularity: 50,
        poster_path: null,
        ...overrides
    };
}

async function openCollection(page, context, title, responseFor) {
    const requests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const original = createCatalogHttpMock();
    const mock = {
        async dispatch(input) {
            const { pathname, searchParams } = new URL(input.url);
            if (pathname === "/3/discover/tv" && searchParams.has("without_genres")) {
                const query = Object.fromEntries(searchParams);
                const results = responseFor(query);
                if (results) {
                    requests.push(query);
                    return {
                        status: 200,
                        headers: { "content-type": "application/json", "cache-control": "no-store" },
                        body: JSON.stringify({
                            page: Number(query.page || 1),
                            total_pages: results.length ? 1 : 0,
                            total_results: results.length,
                            results
                        })
                    };
                }
            }
            return original.dispatch(input);
        }
    };
    await installHttpMock(context, { mock });
    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("tmdbKey", JSON.stringify(key));
        }
    }, API_KEY);

    const response = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, { timeout: 15000 });
    await page.locator("#kg-mode-series").click();
    await page.locator('[data-view="collections"]:visible').first().click();
    const catalog = page.locator("#view-series-collections");
    await catalog.locator("[data-tv-query]").fill(title);
    await catalog.getByRole("button", { name: title, exact: true }).click();
    const detail = page.locator("#view-collection");
    await expect(detail).toHaveAttribute("data-collection-media", "tv");
    await expect(detail.getByRole("heading", { name: title, exact: true })).toBeVisible();
    const cards = detail.locator('#cl-films [data-act="open"][data-id]');
    return {
        detail, requests, errors,
        ids: () => cards.evaluateAll((elements, offset) =>
            elements.map(card => Number(card.dataset.id) - offset).sort((a, b) => a - b), offset)
    };
}

test("FT-04.02.5 Nordic Noir enforces country, genres and vote thresholds", async ({ page, context }) => {
    test.setTimeout(120000);
    const swedish = show(989101, ["SE"], [80], { vote_count: 60, vote_average: 6.5 });
    const joint = show(989102, ["SE", "DK"], [9648]);
    const danish = show(989103, ["DK"], [80], { vote_count: 20 });
    const invalidSwedish = [
        show(989104, ["US"], [80]),
        show(989105, ["SE"], [35]),
        show(989106, ["SE"], [80, 10764]),
        show(989107, ["SE"], [80], { vote_count: 59 }),
        show(989108, ["SE"], [80], { vote_average: 6.49 }),
        show(989109, ["SE"], [80], { adult: true }),
        show(989110, ["SE"], [], {}),
        show(989111, [], [80]),
        show(989112, ["SE"], [80, 10763]),
        show(989113, ["SE"], [80, 10767])
    ];
    const { detail, requests, errors, ids } = await openCollection(
        page, context, "Скандинавский нуар", query => {
            const country = query.with_origin_country;
            if (query.with_genres !== "80|9648" || !nordicCountries.includes(country)) return;
            if (country === "SE") return [swedish, joint, ...invalidSwedish];
            if (country === "DK") return query["vote_count.gte"] === "60"
                ? [joint]
                : [joint, danish, show(989114, ["DK"], [80], { vote_count: 19 })];
            return [];
        }
    );
    await expect(detail.locator("#cl-count")).toHaveText("Сериалов в подборке: 3");
    expect([...new Set(requests.map(query => query.with_origin_country))].sort()).toEqual([...nordicCountries].sort());
    expect(requests.every(query => query.without_genres === "10763,10764,10767" &&
        query["vote_average.gte"] === "6.5" && query.include_adult === "false")).toBe(true);
    console.log("PASS: All five Nordic countries requested with the declared genre, rating and content filters");

    const floors = country => requests.filter(query => query.with_origin_country === country)
        .map(query => Number(query["vote_count.gte"]));
    expect(floors("SE")).toEqual([60]);
    expect(floors("DK")).toEqual([60, 20]);
    console.log("PASS: Vote threshold stays at 60 for Sweden and falls back to 20 for Denmark");

    await expect.poll(ids).toEqual([swedish.id, joint.id, danish.id]);
    console.log("PASS: Exact eligible Nordic titles, thresholds inclusive, cross-country duplicate removed");
    const requestCount = requests.length;
    await detail.locator('#cl-cc [data-cc="DK"]').click();
    await expect.poll(ids).toEqual([joint.id, danish.id]);
    await detail.locator('#cl-cc [data-cc="SE"]').click();
    await expect.poll(ids).toEqual([swedish.id, joint.id]);
    await detail.locator('#cl-cc [data-cc=""]').click();
    await expect.poll(ids).toEqual([swedish.id, joint.id, danish.id]);
    expect(requests.length).toBe(requestCount);
    console.log("PASS: Country chips retain the coproduction in both countries without refetching");
    expect(errors).toEqual([]);
    console.log("PASS: No page JavaScript errors for Nordic Noir");
});

test("FT-04.02.5 Turkish melodramas merge two Discover rules", async ({ page, context }) => {
    test.setTimeout(120000);
    const soap = show(989201, ["TR"], [10766, 18]);
    const romance = show(989202, ["TR"], [18]);
    const comedy = show(989203, ["TR"], [35]);
    const { detail, requests, errors, ids } = await openCollection(
        page, context, "Турецкие мелодрамы", query => {
            if (query.with_origin_country !== "TR") return;
            if (query.with_genres === "10766") {
                return [soap, soap, show(989204, ["TR"], [18])];
            }
            if (query.with_genres === "18|35" && query.with_keywords) {
                return [romance, comedy, soap, show(989205, ["TR"], [35, 10764])];
            }
        }
    );
    await expect(detail.locator("#cl-count")).toHaveText("Сериалов в подборке: 3");
    const signatures = requests.map(query => [query.with_genres, query["vote_count.gte"]].join(":"));
    expect(signatures.sort()).toEqual(["10766:20", "10766:60", "18|35:20", "18|35:60"]);
    expect(requests.filter(query => query.with_genres === "18|35").every(query =>
        query.without_genres === "10763,10764,10766,10767" &&
        query.with_keywords === "9840|9673|128|2692|291959|199262|389245|12279|3691"
    )).toBe(true);
    expect(requests.filter(query => query.with_genres === "10766").every(query =>
        query.without_genres === "10763,10764,10767" && !query.with_keywords
    )).toBe(true);
    console.log("PASS: Soap and romance queries use their own genre and keyword constraints at both thresholds");

    await expect.poll(ids).toEqual([soap.id, romance.id, comedy.id]);
    console.log("PASS: Eligible results from both branches merge uniquely and branch mismatches are rejected");
    expect(errors).toEqual([]);
    console.log("PASS: No page JavaScript errors for Turkish melodramas");
});
