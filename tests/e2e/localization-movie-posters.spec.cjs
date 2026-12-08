"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const id = 987521;
const searchTitle = "Movie Poster Fixture";
const originalTitle = "映画ポスター";
const overview = "A description remains available even when the artwork request fails.";
const neutral = {iso_639_1: null, file_path: "/fixture-neutral.jpg"};
const ru = {iso_639_1: "ru", file_path: "/fixture-ru.jpg"};
const en = {iso_639_1: "en", file_path: "/fixture-en.jpg"};
const ja = {iso_639_1: "ja", file_path: "/fixture-ja.jpg"};
const standardPoster = "/fixture-catalog.jpg";

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

async function setup(page, context, {locale, media, originalLanguage = "ja", posters, failOnce = false}) {
    const base = createCatalogHttpMock();
    const images = [];
    const result = {
        id, adult: false, title: searchTitle, original_title: originalLanguage === "ja" ? originalTitle : searchTitle,
        original_language: originalLanguage, poster_path: standardPoster, backdrop_path: "/fixture-still.jpg",
        release_date: "2020-01-01", overview
    };
    await installHttpMock(context, {mock: {dispatch(input) {
        const url = new URL(input.url);
        if (url.pathname.startsWith("/3/search/") && url.searchParams.get("query") === searchTitle) {
            const results = url.pathname === "/3/search/movie" ? [{...result, overview: ""}] : [];
            return reply({page: 1, total_pages: 1, total_results: results.length, results});
        }
        if (url.pathname === `/3/movie/${id}`) {
            return reply({...result, credits: {cast: [], crew: []}, images: {posters}});
        }
        if (url.pathname === `/3/movie/${id}/images`) {
            const language = url.searchParams.get("language");
            images.push(language);
            if (failOnce && images.length === 1) return reply({}, 503);
            return reply({id, posters: language === "ja" ? [en, ja] : [en]});
        }
        if (url.pathname.startsWith(`/3/movie/${id}/`)) return reply({id, results: []});
        return base.dispatch(input);
    }}});
    await page.addInitScript(({origin, locale, media}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
        localStorage.setItem("kgFilmLanguage", JSON.stringify(media));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, locale, media});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});

    const dialog = page.locator("dialog.kg-film-dialog");
    const open = async () => {
        const search = page.locator("#kg-global-search");
        if (!(await search.isVisible())) await page.locator("[data-kg-search-open]:visible").first().click();
        await search.locator('input[type="search"]').fill(searchTitle);
        await search.locator("[data-kgs-item]").click();
        await expect(dialog.locator("[data-kg-film-description] p").first()).toHaveText(overview);
    };
    return {
        images, open,
        poster: dialog.locator('[data-film-part="summary"] img[src*="/fixture-"]'),
        close: () => dialog.locator("[data-kg-film-back]").click()
    };
}

for (const config of [
    {name: "Russian", locale: "en", media: "ru", posters: [{iso_639_1: "ru", file_path: "invalid"}, neutral, en, ru],
        expected: ru.file_path, lookups: []},
    {name: "English", locale: "ru", media: "en", posters: [ru, neutral, en], expected: en.file_path, lookups: []},
    {name: "Original (Japanese)", locale: "en", media: "original", posters: [ru, neutral, en],
        expected: ja.file_path, lookups: ["ja"]},
    {name: "Original (English)", locale: "en", media: "original", originalLanguage: "en",
        posters: [ru, neutral, en], expected: en.file_path, lookups: []},
    {name: "Neutral fallback", locale: "en", media: "en", posters: [ru, neutral],
        expected: neutral.file_path, lookups: []},
    {name: "Catalog fallback", locale: "en", media: "en", posters: [ru],
        expected: standardPoster, lookups: []}
]) {
    test(`Movie poster selection uses ${config.name}`, async ({page, context}) => {
        const {open, poster, images} = await setup(page, context, config);
        await open();
        await expect(poster).toHaveAttribute("src", `https://image.tmdb.org/t/p/w342${config.expected}`);
        expect(images).toEqual(config.lookups);
        if (config.lookups.length) await expect(poster).toHaveAttribute("alt", `Poster for ${originalTitle}`);
    });
}

test("Original poster lookup uses neutral artwork on HTTP 503 and recovers when the film reopens", async ({page, context}) => {
    const {open, poster, close, images} = await setup(page, context, {
        locale: "en", media: "original", posters: [ru, neutral, en], failOnce: true
    });
    await open();
    await expect(poster).toHaveAttribute("src", `https://image.tmdb.org/t/p/w342${neutral.file_path}`);
    expect(images).toEqual(["ja"]);
    await close();
    await open();
    await expect(poster).toHaveAttribute("src", `https://image.tmdb.org/t/p/w342${ja.file_path}`);
    expect(images).toEqual(["ja", "ja"]);
});
