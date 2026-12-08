"use strict";

const { test, expect } = require("../helpers/playwright-fixture.cjs");
const { installHttpMock } = require("../helpers/playwright-http-mock.cjs");
const { createCatalogHttpMock } = require("../helpers/tmdb-http-routes.cjs");
const { API_KEY } = require("../helpers/tmdb-http-mock.cjs");

const title = "Одно место, целый мир";
const curatedIds = [389, 210479, 486947, 1580, 26388, 13363, 431, 1817, 29917, 220289,
    72113, 56831, 799876, 807196, 471498, 509585, 23963, 333371, 993, 381341];
const restrictedId = 1580;
const validIds = curatedIds.filter(id => id !== restrictedId).sort((a, b) => a - b);

function mockMovie(id, overrides = {}) {
    const title = `TMDB film ${id}`;
    return {
        id, adult: false, title, original_title: title, original_language: "en",
        overview: "Description from controlled TMDB.", release_date: "2020-03-15",
        genre_ids: [18], vote_average: 7.1, vote_count: 600, popularity: 30,
        poster_path: null, backdrop_path: null, credits: { cast: [], crew: [] },
        translations: { translations: [] }, ...overrides
    };
}

test("FT-04.03.2 editorial collection enriches, retains snapshots and recovers", async ({ page, context }) => {
    test.setTimeout(120000);
    const errors = [];
    const requests = [];
    let failing = true;
    page.on("pageerror", error => errors.push(error.message));
    const original = createCatalogHttpMock();
    await installHttpMock(context, { mock: {
        async dispatch(input) {
            const { pathname, searchParams } = new URL(input.url);
            const id = Number(/^\/3\/movie\/(\d+)$/.exec(pathname)?.[1]);
            if (!curatedIds.includes(id)) return original.dispatch(input);
            if (searchParams.get("append_to_response")?.split(",").length > 2) {
                return original.dispatch(input);
            }
            const status = failing && id === 210479 ? 503 : 200;
            const movies = {
                389: mockMovie(389, {
                    vote_average: 9.7,
                    translations: { translations: [{ iso_639_1: "ru", data: {
                        title: "Обновлённые присяжные",
                        overview: "Обновлённое описание присяжных."
                    } }] }
                }),
                210479: mockMovie(210479, { title: "Лок из TMDB", vote_average: 9.6 }),
                486947: failing ? mockMovie(989901, { title: "Подмена идентификатора" })
                    : mockMovie(486947, { title: "Виновный из TMDB", vote_average: 9.5 }),
                1580: mockMovie(1580, { adult: true })
            };
            requests.push({ id, status, language: searchParams.get("language") });
            return {
                status,
                headers: { "content-type": "application/json", "cache-control": "no-store" },
                body: JSON.stringify(status === 503 ? { success: false } : movies[id] ?? mockMovie(id))
            };
        }
    } });
    await context.addInitScript(({ key, restrictedId }) => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("tmdbKey", JSON.stringify(key));
            localStorage.setItem("watched", JSON.stringify([{ id: restrictedId, title: "Watched fixture", adult: false }]));
        }
    }, { key: API_KEY, restrictedId });
    const response = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, { timeout: 15000 });
    await page.locator('[data-view="collections"]:visible').first().click();
    const catalog = page.locator("#view-collections");
    await catalog.locator('#cat-chips [data-f="curated"]').click();
    await catalog.getByRole("button", { name: title, exact: true }).click();
    const detail = page.locator("#view-collection");
    const list = detail.locator("#cl-films");
    const card = id => list.locator(`[data-act="open"][data-id="${id}"]`);
    const more = list.locator('button[data-act="more"]');
    const expand = async () => {
        for (const count of [11, 16, 19]) {
            await more.click();
            await expect(list.locator('[data-act="open"][data-id]')).toHaveCount(count);
        }
        await expect(more).toHaveCount(0);
        const ids = await list.locator('[data-act="open"][data-id]').evaluateAll(cards =>
            cards.map(el => Number(el.dataset.id)).sort((a, b) => a - b));
        expect(ids).toEqual(validIds);
    };
    const total = detail.locator("#cl-count");
    await expect(total).toHaveText("19 картин");
    await expect(card(389)).toContainText("Обновлённые присяжные");
    await expect(card(389)).toContainText("Обновлённое описание присяжных.");
    await expect(card(389)).toContainText("9,7");
    expect([...new Set(requests.map(request => request.id))].sort((a, b) => a - b))
        .toEqual([...curatedIds].sort((a, b) => a - b));
    expect(requests.every(request => request.language === "ru-RU")).toBe(true);
    console.log("PASS: TMDB covers all twenty authored film IDs and supplies the localized title, synopsis and rating");

    await expand();
    await expect(card(210479)).toContainText("Лок");
    await expect(card(210479)).not.toContainText("Лок из TMDB");
    await expect(card(486947)).toContainText("Виновный");
    await expect(list.getByText("Подмена идентификатора", { exact: true })).toHaveCount(0);
    await expect(card(restrictedId)).toHaveCount(0);
    console.log("PASS: HTTP 503 and mismatched ID use local snapshots; the restricted film is excluded from all loaded cards");

    const retry = list.getByRole("button", { name: "Повторить", exact: true });
    await expect(retry).toBeVisible();
    console.log("PASS: Retry stays available after expanding the partial results");
    const before = requests.length;
    failing = false;
    await retry.click();
    await expect(card(210479)).toContainText("Лок из TMDB");
    await expect(card(486947)).toContainText("Виновный из TMDB");
    await expect(retry).toHaveCount(0);
    await expect(total).toHaveText("19 картин");
    expect(requests.slice(before).filter(request => [210479, 486947].includes(request.id)))
        .toEqual(expect.arrayContaining([
            { id: 210479, status: 200, language: "ru-RU" },
            { id: 486947, status: 200, language: "ru-RU" }
        ]));
    await expand();
    console.log("PASS: Retry restores both metadata records, keeps the exact nineteen films and removes the notice");

    const sectionCount = list.getByRole("heading", { name: "Отобранные шедевры", exact: true })
        .locator("..").locator("span");
    await expect(sectionCount).toHaveText("18 из 18");
    await detail.locator('button[data-act="back"]').click();
    await expect(catalog).toBeVisible();
    const catalogCard = catalog.locator('.collection-card[data-t="single-location"]');
    await expect(catalogCard.locator('[data-k="cnt"] strong')).toHaveText("19 фильмов");
    await expect(catalogCard.locator('[data-k="watched"]')).toHaveText("0 / 19");
    await expect(catalogCard.locator("progress")).toHaveAttribute("max", "19");
    await catalogCard.getByRole("button", { name: title, exact: true }).click();
    await expect(total).toHaveText("19 картин");
    await expect(card(389)).toContainText("Обновлённые присяжные");
    expect(errors).toEqual([]);
    console.log("PASS: List, detail and catalog counters agree after recovery and reopening excludes the restricted film");
});

test("FT-04.03 editorial counters remain zero when all authored films are unavailable", async ({ page, context }) => {
    test.setTimeout(120000);
    const original = createCatalogHttpMock();
    const restricted = new Set();
    await installHttpMock(context, { mock: {
        async dispatch(input) {
            const id = Number(/^\/3\/movie\/(\d+)$/.exec(new URL(input.url).pathname)?.[1]);
            if (!curatedIds.includes(id)) return original.dispatch(input);
            restricted.add(id);
            return {
                status: 200,
                headers: { "content-type": "application/json", "cache-control": "no-store" },
                body: JSON.stringify(mockMovie(id, { adult: true }))
            };
        }
    } });
    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("tmdbKey", JSON.stringify(key));
        }
    }, API_KEY);
    const response = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, { timeout: 15000 });
    await page.locator('[data-view="collections"]:visible').first().click();
    const catalog = page.locator("#view-collections");
    await catalog.locator('#cat-chips [data-f="curated"]').click();
    const catalogCard = catalog.locator('.collection-card[data-t="single-location"]');
    await catalogCard.getByRole("button", { name: title, exact: true }).click();
    const detail = page.locator("#view-collection");
    await expect(detail.locator("#cl-count")).toHaveText("0 картин");
    await expect(detail.locator('#cl-films [data-act="open"]')).toHaveCount(0);
    await expect(detail.locator('#cl-films [role="status"]')).toHaveText("Подходящих фильмов не нашлось.");
    await expect(detail.locator('#cl-films [data-act="more"], #cl-films [data-act="retry"]')).toHaveCount(0);
    expect(restricted).toEqual(new Set(curatedIds));
    console.log("PASS: An exhausted editorial collection shows an empty state and a zero total");

    await detail.locator('button[data-act="back"]').click();
    await expect(catalogCard.locator('[data-k="cnt"] strong')).toHaveText("0 фильмов");
    await expect(catalogCard.locator("progress")).toBeHidden();
    await expect(catalogCard.locator('[data-k="watched"]')).toHaveText("—");
    await catalogCard.getByRole("button", { name: title, exact: true }).click();
    await expect(detail.locator("#cl-count")).toHaveText("0 картин");
    await expect(detail.locator('#cl-films [data-act="open"]')).toHaveCount(0);
    console.log("PASS: The zero remains consistent in the catalog and after reopening");
});
