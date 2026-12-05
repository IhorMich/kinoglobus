"use strict";

const { test, expect } = require("../helpers/playwright-fixture.cjs");
const { installHttpMock } = require("../helpers/playwright-http-mock.cjs");
const { createCatalogHttpMock } = require("../helpers/tmdb-http-routes.cjs");
const { API_KEY } = require("../helpers/tmdb-http-mock.cjs");

const collectionTitle = "Корейские дорамы";
const offset = 1_000_000_000_000;
const historyKey = "kgTvCollectionRecentRecommendations";

const shows = Array.from({ length: 13 }, (_, index) => {
    const id = 989601 + index;
    return {
        id,
        name: `Navigation series ${id}`,
        original_name: `Navigation series ${id}`,
        overview: "Series summary from discovery.",
        first_air_date: `${2010 + index}-03-15`,
        origin_country: ["KR"],
        original_language: "ko",
        genre_ids: [18],
        adult: false,
        vote_average: 9 - index / 10,
        vote_count: 600,
        popularity: 100 - index,
        poster_path: null,
        backdrop_path: null
    };
});
const expectedIds = shows.map(show => show.id + offset);
const detailSynopsis = "Series summary from details.";

async function openCollection(page, context, { holdDetails } = {}) {
    const discoverPages = [];
    const details = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const original = createCatalogHttpMock();
    const reply = data => ({
        status: 200,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
        body: JSON.stringify(data)
    });
    await installHttpMock(context, { mock: {
        async dispatch(input) {
            const { pathname, searchParams } = new URL(input.url);
            if (pathname === "/3/discover/tv" &&
                searchParams.get("with_origin_country") === "KR" &&
                searchParams.get("with_genres") === "18" &&
                searchParams.get("without_genres") === "10763,10764,10767") {
                const number = Number(searchParams.get("page") || 1);
                discoverPages.push(number);
                const results = number === 1 ? shows.slice(0, 7) : shows.slice(7);
                return reply({ page: number, total_pages: 2, total_results: 13, results });
            }
            const match = /^\/3\/tv\/(\d+)$/.exec(pathname);
            const show = match && shows.find(row => row.id === Number(match[1]));
            if (show) {
                details.push(show.id + offset);
                await holdDetails;
                return reply({
                    ...show,
                    overview: detailSynopsis,
                    number_of_seasons: 2,
                    number_of_episodes: 16,
                    status: "Ended",
                    genres: [{ id: 18, name: "Драма" }],
                    production_countries: [{ iso_3166_1: "KR" }],
                    credits: { cast: [], crew: [] },
                    translations: { translations: [] },
                    content_ratings: { results: [] }
                });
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
    const search = catalog.locator("[data-tv-query]");
    await search.fill(collectionTitle);
    await catalog.getByRole("button", { name: collectionTitle, exact: true }).click();
    const detail = page.locator("#view-collection");
    await expect(detail).toHaveAttribute("data-collection-media", "tv");
    await expect(detail.locator("#cl-count")).toHaveText("Сериалов в подборке: 13");
    const cards = detail.locator('#cl-films [data-act="open"][data-id]');
    return {
        catalog, search, detail, cards, discoverPages, details, errors,
        ids: () => cards.evaluateAll(elements => elements.map(card => Number(card.dataset.id)))
    };
}

async function openDialog(page, opener, id) {
    await opener.scrollIntoViewIfNeeded();
    const scrollBefore = await page.evaluate(() => window.scrollY);
    expect(scrollBefore).toBeGreaterThan(100);
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Сериал", exact: true });
    await expect(dialog.locator(`.kg-film-detail[data-selected-film="${id}"]`)).toBeVisible();
    return { dialog, scrollBefore };
}

async function verifyReturn(page, dialog, opener, scrollBefore) {
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect.poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - scrollBefore))
        .toBeLessThanOrEqual(12);
}

test("FT-04.02.8 return from a card preserves the expanded TV collection", async ({ page, context }) => {
    test.setTimeout(120000);
    const { catalog, search, detail, cards, discoverPages, details, errors, ids } = await openCollection(page, context);
    const more = detail.locator('#cl-films [data-act="more"]');
    await more.click();
    await expect(cards).toHaveCount(11);
    await more.click();
    await expect.poll(ids).toEqual(expectedIds);
    const sort = detail.locator('[data-kg-film-sort="new"]');
    await sort.click();
    const sorted = [expectedIds[0], ...expectedIds.slice(1).reverse()];
    await expect.poll(ids).toEqual(sorted);

    const id = sorted.at(-2);
    const opener = detail.locator(`#cl-films [data-act="open"][data-id="${id}"]`);
    const { dialog, scrollBefore } = await openDialog(page, opener, id);
    await expect(dialog).toContainText(detailSynopsis);
    expect(details).toContain(id);
    console.log("PASS: Correct series dialog opens from the expanded list and uses TV details");

    await dialog.locator("[data-kg-film-back]").click();
    await verifyReturn(page, dialog, opener, scrollBefore);
    await expect(detail).toBeVisible();
    await expect(sort).toHaveAttribute("aria-pressed", "true");
    await expect.poll(ids).toEqual(sorted);
    await expect(more).toHaveCount(0);
    expect(discoverPages.sort()).toEqual([1, 2]);
    console.log("PASS: Dialog Back restores focus and scroll and preserves sort and expansion without refetching");

    await detail.locator('button[data-act="back"]').click();
    await expect(catalog).toBeVisible();
    await expect(search).toHaveValue(collectionTitle);
    expect(errors).toEqual([]);
    console.log("PASS: Returning to the TV catalog preserves the search with no page JavaScript errors");
});

test("FT-04.02.8 return from a roulette winner after delayed details", async ({ page, context }) => {
    test.setTimeout(120000);
    let releaseDetails;
    const holdDetails = new Promise(resolve => { releaseDetails = resolve; });
    try {
        const { detail, discoverPages, details, errors } = await openCollection(page, context, { holdDetails });
        const spin = detail.locator("#cl-spin");
        await spin.click();
        const winner = detail.locator("#cl-result .kg-sh-discovery[data-selected-film]");
        await expect(winner).toBeVisible();
        const id = Number(await winner.getAttribute("data-selected-film"));
        expect(expectedIds).toContain(id);
        const opener = winner.locator("button.kg-sh-primary");
        const { dialog, scrollBefore } = await openDialog(page, opener, id);
        console.log("PASS: Correct series dialog opens from the selected roulette result");

        releaseDetails();
        await expect(dialog).toContainText(detailSynopsis);
        await expect(winner).toContainText(detailSynopsis);
        expect(details).toContain(id);
        console.log("PASS: Details finish loading in the dialog and its roulette result while the dialog is open");

        await page.keyboard.press("Escape");
        await verifyReturn(page, dialog, opener, scrollBefore);
        await expect(winner).toHaveAttribute("data-selected-film", String(id));
        await expect(spin).toBeEnabled();
        expect(discoverPages.sort()).toEqual([1, 2]);
        const history = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), historyKey);
        expect(history["tv-krdrama"]).toEqual([id]);
        expect(errors).toEqual([]);
        console.log("PASS: Escape restores focus and scroll to the same winner without another spin or refetch");
    } finally {
        releaseDetails();
    }
});
