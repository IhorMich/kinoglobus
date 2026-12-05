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

async function openCollection(page, context, {
    watchedCount = 1,
    hideWatched = false,
    reportedPages = pages.length
} = {}) {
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
                        total_pages: reportedPages,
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

async function verifyCounter(detail, label, expected) {
    const counter = detail.getByRole("heading", { name: "Отобранные шедевры", exact: true })
        .locator("..").locator("span");
    await expect(counter).toBeVisible();
    const actual = (await counter.innerText()).replace(/\s+/g, " ").trim();
    console.log("COUNTER:", JSON.stringify({ label, actual, expected }));
    expect.soft(actual, label).toBe(expected);
}

test("FT-04.02 TV counters after complete pagination", async ({ page, context }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const { detail, ids, more, requests } = await openCollection(page, context);
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(0, 6));
    await verifyCounter(detail, "Initial pages with one visible portion", "5 из 6 загруженных");
    await more.click();
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(0, 7));
    await verifyCounter(detail, "All loaded cards with a later page still available", "6 из 6 загруженных");
    await more.click();
    await expect.poll(ids).toEqual(idsInRatingOrder);
    await expect(more).toHaveCount(0);
    await verifyCounter(detail, "Complete collection without featured card", "12 из 12");
    await page.evaluate(() => window.KGViewingPreferences.set("collections", true));
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(1));
    await verifyCounter(detail, "Complete collection with one watched series hidden", "11 из 11");
    await page.evaluate(() => window.KGViewingPreferences.set("collections", false));
    await expect.poll(ids).toEqual(idsInRatingOrder);
    await verifyCounter(detail, "Complete collection after resetting watched filter", "12 из 12");
    await expect(detail.locator("#cl-count")).toHaveText("Сериалов в подборке: 13");
    expect(requests.map(request => request.page).sort()).toEqual([1, 2, 3]);
    expect(errors).toEqual([]);
    console.log("PASS: All thirteen unique series, overall total and one request per page are preserved");
});

test("FT-04.02 TV counters after watched pages and with only the featured card", async ({ page, context }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const { detail, ids, more, requests } = await openCollection(page, context, {
        watchedCount: 7,
        hideWatched: true
    });
    await expect(detail.locator('#cl-films [role="status"]')).toHaveText(
        "Среди загруженных сериалов нет непросмотренных."
    );
    await expect(more).toBeVisible();
    await more.click();
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(7));
    await expect(more).toHaveCount(0);
    await verifyCounter(detail, "Six unwatched series including featured card", "5 из 5");

    await page.evaluate(() => {
        const key = "kgSeries.watched";
        const watched = JSON.parse(localStorage.getItem(key));
        const visible = [...document.querySelectorAll('#cl-films [data-act="open"][data-id]')];
        for (const card of visible.slice(0, -1)) {
            watched[card.dataset.id] = { id: Number(card.dataset.id), media_type: "tv", adult: false };
        }
        localStorage.setItem(key, JSON.stringify(watched));
        document.dispatchEvent(new CustomEvent("kg:watched-change"));
    });
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(-1));
    await verifyCounter(detail, "Only the featured card is eligible", "0 из 0");
    await expect(detail.locator("#cl-count")).toHaveText("Сериалов в подборке: 13");
    expect(requests.map(request => request.page).sort()).toEqual([1, 2, 3]);
    expect(errors).toEqual([]);
    console.log("PASS: Watched filtering preserves the overall total and makes no additional page requests");
});

test("FT-04.02 TV counters keep the loaded label when the source response is incomplete", async ({ page, context }) => {
    test.setTimeout(120000);
    const { detail, ids, more, requests } = await openCollection(page, context, { reportedPages: 2 });
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(0, 6));
    await more.click();
    await expect.poll(ids).toEqual(idsInRatingOrder.slice(0, 7));
    await expect(more).toHaveCount(0);
    await verifyCounter(detail, "Advertised pages delivered fewer rows than the source total", "6 из 6 загруженных");
    await expect(detail.locator("#cl-count")).toHaveText("Сериалов в подборке: 13");
    expect(requests.map(request => request.page).sort()).toEqual([1, 2]);
    console.log("PASS: Inconsistent source metadata keeps the overall provider total and labels the rendered count");
});
