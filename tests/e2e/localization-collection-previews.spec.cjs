"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const cyrillic = /\p{Script=Cyrillic}/u;
const cachedOriginal = "キャッシュ済みの原題";
const cachedTitle = {title: "An English example from the cache", original_title: cachedOriginal};
const fallbackTitle = {title: "Русский пример из кэша", original_title: "   "};
const uncachedCases = [
    {locale: "ru", media: "auto", sampleMode: "ru", movie: "Японская анимация", tv: "Японское аниме"},
    {locale: "en", media: "auto", sampleMode: "en", movie: "Japanese animation", tv: "Japanese anime"},
    {locale: "en", media: "ru", sampleMode: "ru", movie: "Japanese animation", tv: "Japanese anime"}
];

const card = (catalog, id) => catalog.locator(`.collection-card[data-t="${id}"]`);
const cardTitle = (catalog, id) => card(catalog, id).locator(".kg-catalog-title button");
const exampleNames = (catalog, id) => card(catalog, id).locator(".kg-catalog-preview-copy li");

async function boot(page, context, {locale, media, metadata = {}}) {
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(({origin, locale, media, metadata}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
        localStorage.setItem("kgFilmLanguage", JSON.stringify(media));
        localStorage.setItem("kgThemeMeta", JSON.stringify(metadata));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, locale, media, metadata});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});

    const openCatalog = async (series = false) => {
        if (series) {
            await page.locator('.kg-bottom-nav [data-view="home"]:visible').click();
            await page.locator("#kg-mode-series").click();
        }
        await page.locator('[data-view="collections"]:visible').first().click();
        const catalog = page.locator(series ? "#view-series-collections" : "#view-collections");
        await expect(catalog).toBeVisible();
        return catalog;
    };
    return {openCatalog, errors};
}

async function inventory(catalog) {
    return catalog.locator(".collection-card").evaluateAll(cards => cards.map(card => ({
        id: card.dataset.t,
        title: card.querySelector(".kg-catalog-title button").textContent,
        examples: Array.from(card.querySelectorAll(".kg-catalog-preview-copy li"), item => item.textContent)
    })));
}

async function openByTitle(page, catalog, id, name, series) {
    await expect(cardTitle(catalog, id)).toHaveText(name);
    await catalog.locator(series ? "[data-tv-query]" : "#cat-search").fill(name);
    await expect(card(catalog, id)).toBeVisible();
    await cardTitle(catalog, id).click();
    const detail = page.locator("#view-collection");
    await expect(detail).toHaveAttribute("data-collection-media", series ? "tv" : "movie");
    await expect(detail.getByRole("heading", {name, exact: true})).toBeVisible();
    await detail.locator('button[data-act="back"]').click();
    await expect(catalog).toBeVisible();
}

for (const config of uncachedCases) {
    test(`Collection names and built-in examples for interface ${config.locale} and media ${config.media}`, async ({page, context}) => {
        test.setTimeout(60000);
        const {openCatalog, errors} = await boot(page, context, config);
        const snapshots = await page.evaluate(() => window.KGCollectionExamples);
        const editorial = await page.evaluate(({mode}) => Object.fromEntries(
            window.KGCuratedCollections.map(({id, films}) => [
                id, films.slice(0, 3).map(film => mode === "en" ? film._kgEnglishTitle : film.title)
            ])
        ), {mode: config.sampleMode});

        const movies = await openCatalog();
        const movieCards = await inventory(movies);
        expect(movieCards).toHaveLength(46);
        expect(await exampleNames(movies, "jp").nth(1).textContent()).toBe(
            config.sampleMode === "en" ? "Spirited Away" : "Унесённые призраками"
        );
        await openByTitle(page, movies, "jp", config.movie, false);

        const tv = await openCatalog(true);
        const tvCards = await inventory(tv);
        expect(tvCards).toHaveLength(31);
        expect(await exampleNames(tv, "tv-uadrama").first().textContent()).toBe(
            config.sampleMode === "en" ? "The Sniffer" : "Нюхач"
        );
        await openByTitle(page, tv, "tv-jp", config.tv, true);

        const allCards = [...movieCards, ...tvCards];
        expect(allCards.map(({id}) => id).sort()).toEqual([...Object.keys(snapshots), ...Object.keys(editorial)].sort());
        for (const {id, title, examples} of allCards) {
            expect(title, id).not.toBe("");
            if (config.locale === "en") expect(title, id).not.toMatch(cyrillic);
            else expect(title, id).toMatch(cyrillic);
            expect(examples, id).toEqual(editorial[id] ?? snapshots[id][config.sampleMode]);
            expect(new Set(examples).size, id).toBe(3);
            if (config.sampleMode === "en") expect(examples.join(" "), id).not.toMatch(cyrillic);
        }
        expect(errors).toEqual([]);
        expect(await page.evaluate(() => apiKey)).toBe("");
    });
}

test("Original examples reuse cached original titles across locales and fill missing originals from the built-in list", async ({page, context}) => {
    const {openCatalog} = await boot(page, context, {
        locale: "en", media: "original",
        metadata: {
            jp: {n: 1, titles: [cachedTitle], previewLocale: "en-US"},
            "tv-jp": {n: 1, titles: [fallbackTitle], previewLocale: "ru-RU"}
        }
    });
    const originals = await page.evaluate(() => ({
        movie: window.KGCollectionExamples.jp.original,
        tv: window.KGCollectionExamples["tv-jp"].original
    }));
    const movies = await openCatalog();
    await expect(cardTitle(movies, "jp")).toHaveText("Japanese animation");
    const movieExamples = await exampleNames(movies, "jp").allTextContents();
    const tv = await openCatalog(true);
    await expect(cardTitle(tv, "tv-jp")).toHaveText("Japanese anime");
    const tvExamples = await exampleNames(tv, "tv-jp").allTextContents();
    expect.soft(movieExamples).toEqual([cachedOriginal, ...originals.movie.slice(0, 2)]);
    expect.soft(tvExamples).toEqual(originals.tv);
});
