"use strict";

const { test, expect } = require("../helpers/playwright-fixture.cjs");
const { installHttpMock } = require("../helpers/playwright-http-mock.cjs");
const { createCatalogHttpMock } = require("../helpers/tmdb-http-routes.cjs");
const { API_KEY } = require("../helpers/tmdb-http-mock.cjs");

const title = "Корейские дорамы";
const offset = 1_000_000_000_000;

const shows = Array.from({ length: 13 }, (_, index) => ({
    id: 985001 + index,
    name: `Korean Drama ${index + 1}`,
    original_name: `Korean Drama ${index + 1}`,
    overview: "Controlled TV collection fixture",
    first_air_date: `${2010 + index}-03-15`,
    origin_country: ["KR"],
    original_language: "ko",
    genre_ids: [18],
    adult: false,
    vote_average: 8.9 - index / 10,
    vote_count: 600,
    popularity: 100 - index,
    poster_path: null,
    backdrop_path: null
}));

const idsInRatingOrder = shows.map(show => show.id + offset);
const pages = [shows.slice(0, 4), [shows[0], ...shows.slice(4, 7)], shows.slice(7)];

async function openCollection(page, context, { watchedCount = 1, hideWatched = false } = {}) {
    const requests = [];
    const original = createCatalogHttpMock();
    const mock = {
        async dispatch(input) {
            const { pathname, searchParams } = new URL(input.url);
            if (pathname === "/3/discover/tv" &&
                searchParams.get("with_origin_country") === "KR" &&
                searchParams.get("with_genres") === "18" &&
                searchParams.get("without_genres") === "10763,10764,10767") {
                const page = Number(searchParams.get("page") || 1);
                requests.push({ page, query: Object.fromEntries(searchParams) });
                return {
                    status: 200,
                    headers: { "content-type": "application/json", "cache-control": "no-store" },
                    body: JSON.stringify({
                        page,
                        total_pages: pages.length,
                        total_results: shows.length,
                        results: pages[page - 1] ?? []
                    })
                };
            }
            return original.dispatch(input);
        }
    };
    await installHttpMock(context, { mock });
    const watched = shows.slice(0, watchedCount).map(show => ({
        ...show, id: show.id + offset, title: show.name, media_type: "tv"
    }));
    await context.addInitScript(({ key, watched, hideWatched }) => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("tmdbKey", JSON.stringify(key));
            localStorage.setItem("kgSeries.watched", JSON.stringify(Object.fromEntries(watched.map(show => [show.id, show]))));
            localStorage.setItem("kgHideWatchedCollections", JSON.stringify(hideWatched));
        }
    }, {
        key: API_KEY,
        watched,
        hideWatched
    });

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
        catalog,
        detail,
        ids: () => cards.evaluateAll(elements => elements.map(card => Number(card.dataset.id))),
        more: detail.getByRole("button", { name: /Показать ещё/ }),
        requests
    };
}

test("FT-04.02 TV collection cards and pagination", async ({ page, context }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const { detail, ids, more, requests } = await openCollection(page, context);

    await expect.poll(ids).toEqual(idsInRatingOrder.slice(0, 6));
    await expect(detail.locator("#cl-count")).toHaveText("Сериалов в подборке: 13");
    console.log("PASS: First six cards and the provider total are displayed");
    expect(requests.map(request => request.page).sort()).toEqual([1, 2]);
    expect(requests.every(({ query }) => query["vote_count.gte"] === "60" &&
        query["vote_average.gte"] === "6.5" && query.sort_by === "vote_average.desc")).toBe(true);
    console.log("PASS: First two TV pages requested with the expected vote and rating criteria");

    await more.click();
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(0, 7));
    expect(requests.map(request => request.page).sort()).toEqual([1, 2]);
    console.log("PASS: First expansion reveals the remaining loaded card without a network request");

    await more.click();
    await expect.poll(ids).toEqual(idsInRatingOrder);
    expect(requests.map(request => request.page).sort()).toEqual([1, 2, 3]);
    console.log("PASS: Second expansion requests page three and deduplicates results");
    await expect(more).toHaveCount(0);
    console.log("PASS: More button disappears when all results are displayed");

    expect(errors).toEqual([]);
    console.log("PASS: No page JavaScript errors");
});

test("FT-04.02 TV collection excludes watched shows", async ({ page, context }) => {
    test.setTimeout(120000);
    const { detail, ids, requests } = await openCollection(page, context);
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(0, 6));
    const watchedId = idsInRatingOrder[0];
    expect(await page.evaluate(id => window.KGIsFilmWatched(id), watchedId)).toBe(true);
    console.log("PASS: Watched TV record is recognized and visible while filtering is off");

    const before = requests.length;
    await page.evaluate(() => window.KGViewingPreferences.set("collections", true));
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(1, 7));
    console.log("PASS: Watched series is excluded and the first six cards remain filled");
    await expect(detail.locator("#cl-count")).toHaveText("Сериалов в подборке: 13");
    console.log("PASS: Provider total remains visible with watched filtering enabled");

    await page.evaluate(() => window.KGViewingPreferences.set("collections", false));
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(0, 6));
    expect(requests.length).toBe(before);
    console.log("PASS: Disabling filtering restores the original cards without refetching");
});

test("FT-04.02 TV collection paginates past watched initial pages", async ({ page, context }) => {
    test.setTimeout(120000);
    const { detail, ids, more, requests } = await openCollection(page, context, {
        watchedCount: 7,
        hideWatched: true
    });
    await expect(detail.locator("#cl-count")).toHaveText("Сериалов в подборке: 13");
    await expect(detail.locator('#cl-films [role="status"]')).toHaveText(
        "Среди загруженных сериалов нет непросмотренных."
    );
    expect(await ids()).toEqual([]);
    expect(requests.map(request => request.page).sort()).toEqual([1, 2]);
    await expect(more).toBeVisible();
    console.log("PASS: Initial watched pages show an empty state and keep the More button");

    await more.click();
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(7));
    expect(requests.map(request => request.page).sort()).toEqual([1, 2, 3]);
    await expect(more).toHaveCount(0);
    console.log("PASS: Page three reveals only unseen series and exhausts pagination");
});

test("FT-04.02.6 TV collection reuses cached Discover pages", async ({ page, context }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const { catalog, detail, ids, more, requests } = await openCollection(page, context);
    const requestedPages = () => requests.map(request => request.page).sort((a, b) => a - b);
    const count = detail.locator("#cl-count");
    const catalogCount = catalog.locator('.collection-card[data-t="tv-krdrama"] [data-k="cnt"]');

    async function reopen() {
        await detail.locator('button[data-act="back"]').click();
        await expect(catalog).toBeVisible();
        await expect(catalog.locator("[data-tv-query]")).toHaveValue(title);
        await expect(catalogCount).toContainText("13 сериалов");
        await catalog.getByRole("button", { name: title, exact: true }).click();
        await expect(detail).toBeVisible();
        await expect(count).toHaveText("Сериалов в подборке: 13");
        await expect.poll(ids).toEqual(idsInRatingOrder.slice(0, 6));
    }

    await expect.poll(ids).toEqual(idsInRatingOrder.slice(0, 6));
    await expect(count).toHaveText("Сериалов в подборке: 13");
    expect(requestedPages()).toEqual([1, 2]);
    console.log("PASS: Cold open loads Discover pages one and two exactly once and displays the total");

    await reopen();
    expect(requestedPages()).toEqual([1, 2]);
    console.log("PASS: Reopening uses the initial page cache and preserves both counters");

    await more.click();
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(0, 7));
    expect(requestedPages()).toEqual([1, 2]);
    await more.click();
    await expect.poll(ids).toEqual(idsInRatingOrder);
    await expect(more).toHaveCount(0);
    expect(requestedPages()).toEqual([1, 2, 3]);
    console.log("PASS: First expansion is local and the second fetches only page three");

    await reopen();
    await more.click();
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(0, 7));
    await more.click();
    await expect.poll(ids).toEqual(idsInRatingOrder);
    await expect(more).toHaveCount(0);
    await expect(count).toHaveText("Сериалов в подборке: 13");
    expect(requestedPages()).toEqual([1, 2, 3]);
    console.log("PASS: Reopening and expanding again reuse all three pages with the same unique cards");

    const popularity = detail.locator('[data-kg-film-sort="pop"]');
    await popularity.click();
    await expect(popularity).toHaveAttribute("aria-pressed", "true");
    await expect.poll(ids).toEqual(idsInRatingOrder);
    const newest = detail.locator('[data-kg-film-sort="new"]');
    await newest.click();
    await expect(newest).toHaveAttribute("aria-pressed", "true");
    await expect.poll(ids).toEqual([idsInRatingOrder[0], ...idsInRatingOrder.slice(1).reverse()]);
    await expect(more).toHaveCount(0);
    expect(requestedPages()).toEqual([1, 2, 3]);
    console.log("PASS: Popularity and date sorting use cached cards without refetching or reopening pagination");

    expect(errors).toEqual([]);
    console.log("PASS: No page JavaScript errors during cache reuse");
});
