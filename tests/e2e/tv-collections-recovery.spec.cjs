"use strict";

const { test, expect } = require("../helpers/playwright-fixture.cjs");
const { installHttpMock } = require("../helpers/playwright-http-mock.cjs");
const { createCatalogHttpMock } = require("../helpers/tmdb-http-routes.cjs");
const { API_KEY } = require("../helpers/tmdb-http-mock.cjs");

const title = "Корейские дорамы";
const offset = 1_000_000_000_000;
const shows = Array.from({ length: 13 }, (_, index) => {
    const id = 989801 + index;
    return {
        id,
        name: `Recovery series ${id}`,
        original_name: `Recovery series ${id}`,
        overview: "Controlled collection recovery fixture.",
        first_air_date: "2020-03-15",
        origin_country: ["KR"],
        original_language: "ko",
        genre_ids: [18],
        adult: false,
        vote_average: 9 - index / 10,
        vote_count: 600,
        popularity: 80 - index,
        poster_path: null,
        backdrop_path: null
    };
});
const expectedIds = shows.map(show => show.id + offset);
const pages = [shows.slice(0, 4), [shows[0], ...shows.slice(4, 7)], shows.slice(7)];

async function openCollection(page, context, failedPage) {
    const requests = [];
    const errors = [];
    let failing = true;
    page.on("pageerror", error => errors.push(error.message));
    const original = createCatalogHttpMock();
    await installHttpMock(context, { mock: {
        async dispatch(input) {
            const { pathname, searchParams } = new URL(input.url);
            if (pathname === "/3/discover/tv" &&
                searchParams.get("with_origin_country") === "KR" &&
                searchParams.get("with_genres") === "18" &&
                searchParams.get("without_genres") === "10763,10764,10767") {
                const page = Number(searchParams.get("page") || 1);
                const status = failing && page === failedPage ? 503 : 200;
                requests.push({ page, status });
                return {
                    status,
                    headers: { "content-type": "application/json", "cache-control": "no-store" },
                    body: JSON.stringify(status === 503
                        ? { success: false, status_message: "Controlled unavailable page" }
                        : { page, total_pages: 3, total_results: 13, results: pages[page - 1] ?? [] })
                };
            }
            return original.dispatch(input);
        }
    } });
    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("tmdbKey", JSON.stringify(key));
        }
    }, API_KEY);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const response = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, { timeout: 15000 });
    await page.locator("#kg-mode-series").click();
    await expect(page.locator("#kg-series-hub")).toBeVisible();
    await page.locator('[data-view="collections"]:visible').first().click();
    const catalog = page.locator("#view-series-collections");
    await catalog.locator("[data-tv-query]").fill(title);
    await catalog.getByRole("button", { name: title, exact: true }).click();
    const detail = page.locator("#view-collection");
    await expect(detail).toHaveAttribute("data-collection-media", "tv");
    const list = detail.locator("#cl-films");
    const cards = list.locator('[data-act="open"][data-id]');
    return {
        detail, list, cards, requests, errors,
        retry: list.getByRole("button", { name: "Повторить", exact: true }),
        more: list.getByRole("button", { name: /Показать ещё/ }),
        ids: () => cards.evaluateAll(elements => elements.map(card => Number(card.dataset.id))),
        recover: () => { failing = false; }
    };
}

test("FT-04.02.9 TV collection retries after the first page fails", async ({ page, context }) => {
    test.setTimeout(120000);
    const { detail, list, retry, ids, recover, requests, errors } = await openCollection(page, context, 1);
    await expect(list.getByRole("alert")).toHaveText("TMDB недоступен, попробуйте ещё раз.");
    expect(await ids()).toEqual([]);
    const failedRequests = requests.length;
    expect(failedRequests).toBeGreaterThan(0);
    expect(requests.every(({ page, status }) => page === 1 && status === 503)).toBe(true);
    console.log("PASS: First-page HTTP 503 leaves an empty collection with an intelligible error");

    await expect(retry).toBeVisible();
    await expect(retry).toBeEnabled();
    recover();
    await retry.click();
    await expect.poll(ids).toEqual(expectedIds.slice(0, 6));
    await expect(detail.locator("#cl-count")).toHaveText("Сериалов в подборке: 13");
    await expect(retry).toHaveCount(0);
    expect(requests.slice(failedRequests)).toEqual([{ page: 1, status: 200 }, { page: 2, status: 200 }]);
    expect(errors).toEqual([]);
    console.log("PASS: One in-place retry restores cards and counter after a complete load failure");
});

test("FT-04.02.9 TV collection retains partial results and recovers", async ({ page, context }) => {
    test.setTimeout(120000);
    const { detail, list, retry, ids, recover, requests, errors } = await openCollection(page, context, 2);
    await expect(list.getByRole("status")).toContainText("Часть данных недоступна.");
    await expect.poll(ids).toEqual(expectedIds.slice(0, 4));
    await expect(detail.locator("#cl-count")).toHaveText("Сериалов в подборке: 13");
    expect(requests).toEqual([{ page: 1, status: 200 }, { page: 2, status: 503 }]);
    console.log("PASS: A failed second page keeps the four loaded cards, provider count and retry control");

    recover();
    await retry.click();
    await expect.poll(ids).toEqual(expectedIds.slice(0, 6));
    await expect(list.getByRole("status")).toHaveCount(0);
    expect(requests.filter(request => request.page === 2)).toEqual([
        { page: 2, status: 503 }, { page: 2, status: 200 }
    ]);
    expect(errors).toEqual([]);
    console.log("PASS: Partial-load retry restores missing cards, removes the warning and avoids duplicates");
});

test("FT-04.02.9 TV collection recovers after pagination fails", async ({ page, context }) => {
    test.setTimeout(120000);
    const { detail, more, ids, recover, requests, errors } = await openCollection(page, context, 3);
    await expect.poll(ids).toEqual(expectedIds.slice(0, 6));
    await more.click();
    await expect.poll(ids).toEqual(expectedIds.slice(0, 7));
    const count = detail.locator("#cl-count");
    await more.click();
    await expect(page.locator("#kg-toast")).toContainText("Часть данных недоступна.");
    await expect(more).toBeEnabled();
    expect(await ids()).toEqual(expectedIds.slice(0, 7));
    await expect(count).toHaveText("Сериалов в подборке: 13");
    expect(requests).toEqual([{ page: 1, status: 200 }, { page: 2, status: 200 }, { page: 3, status: 503 }]);
    console.log("PASS: Failed expansion retains loaded cards and count and re-enables More");

    recover();
    await more.click();
    await expect.poll(ids).toEqual(expectedIds);
    await expect(more).toHaveCount(0);
    await expect(count).toHaveText("Сериалов в подборке: 13");
    expect(requests).toEqual([
        { page: 1, status: 200 }, { page: 2, status: 200 },
        { page: 3, status: 503 }, { page: 3, status: 200 }
    ]);
    expect(errors).toEqual([]);
    console.log("PASS: Retrying pagination fetches only the failed page and restores all thirteen unique cards");
});
