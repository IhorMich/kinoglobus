"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const QUERY = "Long Title";
const MOVIE_TITLE = "Long Title: The Chronicles of an UnexpectedlyUninterruptedCinematographicAdventure Across the Sea";
const SERIES_TITLE = "Long Title: A TelevisionStoryWithAnUnusuallyLongUninterruptedWord and a Second Season";
const SYNOPSIS = "The expedition crosses a remote valley in search of a lost archive. ".repeat(9).trim();
const MOVIE = {id: 994841, title: MOVIE_TITLE, original_title: MOVIE_TITLE, adult: false, release_date: "2025-03-04",
    vote_average: 8.4, vote_count: 600, runtime: 92, overview: SYNOPSIS, original_language: "en"};
const SERIES = {id: 994842, name: SERIES_TITLE, original_name: SERIES_TITLE, adult: false, first_air_date: "2025-03-04",
    vote_average: 8.4, vote_count: 600, number_of_seasons: 2, seasons: [], overview: SYNOPSIS, original_language: "en"};

const LONG_COPY = {
    "Кино": "Films and feature-length stories",
    "Сериалы": "Television series and miniseries",
    "Коллекции": "Explore curated collections",
    "Коллекция по настроению": "Discover collections for your current mood",
    "Золотой фонд": "Award-winning television highlights",
    "Язык и региональные стандарты": "Language preferences and regional formatting",
    "Сбросить все настройки по умолчанию": "Restore all application preferences to their original defaults",
    "Поиск": "Search the films and television catalogue",
    "Результаты поиска": "Results from your current catalogue search",
    "Читать далее": "Read the complete series description"
};

function reply(json) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(json)};
}

async function setup(page, context, locale, expandedCopy) {
    const base = createCatalogHttpMock();
    await installHttpMock(context, {mock: {dispatch(input) {
        const {pathname, searchParams} = new URL(input.url);
        if (pathname.startsWith("/3/search/") && searchParams.get("query") === QUERY) {
            const results = pathname === "/3/search/movie" ? [MOVIE] : pathname === "/3/search/tv" ? [SERIES] : [];
            return reply({page: 1, total_pages: 1, total_results: results.length, results});
        }
        if (pathname === `/3/movie/${MOVIE.id}`) return reply({...MOVIE, credits: {cast: [], crew: []}});
        if (pathname === `/3/tv/${SERIES.id}`) return reply({...SERIES, credits: {cast: [], crew: []}});
        return base.dispatch(input);
    }}});

    if (expandedCopy) {
        const dictionary = fs.readFileSync(path.resolve(__dirname, "../../interface-en.js"), "utf8");
        await context.route(`${LOCAL_ORIGIN}/interface-en.js?*`, route => route.fulfill({
            contentType: "text/javascript",
            body: `${dictionary}\nwindow.KGInterfaceDictionaries.en = Object.freeze({\n
                ...window.KGInterfaceDictionaries.en, ...${JSON.stringify(LONG_COPY)}\n});`
        }));
    }

    await page.emulateMedia({reducedMotion: "reduce"});
    if (page.viewportSize().width < 500) await page.setViewportSize({width: 320, height: 780});
    await page.addInitScript(({origin, language}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(language));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, language: locale});

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await page.evaluate(() => document.fonts.ready);
}

async function expectTextFits(locator, name, clippingContainer = null) {
    await expect(locator, name).toBeVisible();
    const measure = () => locator.evaluate((element, selector) => {
        const tolerance = 2;
        const container = selector ? element.closest(selector) : element;
        const bounds = container.getBoundingClientRect();
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        const out = [];
        let fragments = 0;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent.trim() || node.parentElement.closest('[aria-hidden="true"], .material-symbols-outlined')) continue;
            range.selectNodeContents(node);
            for (const rect of range.getClientRects()) {
                if (!rect.width || !rect.height) continue;
                fragments++;
                if (rect.left < bounds.left - tolerance || rect.right > bounds.right + tolerance ||
                    rect.top < bounds.top - tolerance || rect.bottom > bounds.bottom + tolerance) {
                    out.push({text: node.textContent.trim().slice(0, 100),
                        width: Math.round(rect.width), height: Math.round(rect.height),
                        dx: Math.round(Math.max(bounds.left - rect.left, rect.right - bounds.right)),
                        dy: Math.round(Math.max(bounds.top - rect.top, rect.bottom - bounds.bottom))});
                }
            }
        }
        return {fragments, out, width: Math.round(bounds.width), height: Math.round(bounds.height)};
    }, clippingContainer);
    // Hydration can replace the title between toBeVisible() and the range read.
    let geometry;
    await expect.poll(async () => {
        geometry = await measure();
        return geometry.fragments;
    }, {message: name + " must paint text"}).toBeGreaterThan(0);
    expect.soft(geometry.out, `${name} (${geometry.width} × ${geometry.height})`).toEqual([]);
}

async function expectHeaderClearance(page) {
    await expect.poll(() => page.evaluate(() => {
        const height = document.querySelector("body > .kg-main-header").getBoundingClientRect().height;
        const padding = parseFloat(getComputedStyle(document.querySelector("main.kg-main-content")).paddingTop);
        return padding - height;
    }), {message: "The fixed header must leave room for the screen below it"}).toBeGreaterThanOrEqual(-1);
}

async function expectNoHorizontalOverflow(locator, name) {
    await expect(locator, name).toBeVisible();
    const dimensions = await locator.evaluate(node => ({client: node.clientWidth, scroll: node.scrollWidth}));
    expect.soft(dimensions.scroll, name).toBeLessThanOrEqual(dimensions.client + 2);
}

for (const [locale, expandedCopy] of [["ru", false], ["en", false], ["en", true]]) {
    test(`FT-09.04.12 Text layout ${locale}${expandedCopy ? " with expanded translations" : ""}`, async ({page, context}) => {
        test.setTimeout(90000);
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await setup(page, context, locale, expandedCopy);

        const tvTab = page.locator("#kg-mode-series");
        if (expandedCopy) await expect(tvTab).toHaveText(LONG_COPY["Сериалы"]);
        await expectTextFits(page.locator("#kg-mode-films"), "Films tab");
        await expectTextFits(tvTab, "TV tab");
        await expectNoHorizontalOverflow(page.locator("body > .kg-main-header"), "Main toolbar");
        await expectHeaderClearance(page);
        await tvTab.click();

        const nav = page.locator("body > nav.kg-bottom-nav");
        await nav.locator('[data-view="collections"]').click();
        const section = page.locator('[data-collection-route="series-collections"]:visible');
        const byMood = page.locator('[data-collection-route="series-mood"]:visible');
        const gold = page.locator('[data-collection-route="series-gold"]:visible');
        if (expandedCopy) await expect(byMood).toHaveText(LONG_COPY["Коллекция по настроению"]);
        await expectTextFits(section, "Collections button");
        await expectTextFits(byMood, "By mood button");
        await expectTextFits(gold, "Gold collection button");
        await expectNoHorizontalOverflow(page.locator("#view-series-collections"), "Series collections");
        await expectHeaderClearance(page);

        await page.locator('[data-path="nastrojki"]').filter({visible: true}).first().click();
        const settings = page.locator("#settings[open]");
        const languageSection = settings.locator('[data-purpose="core-configuration"] h2').first();
        const reset = settings.locator("[data-kgs-reset]");
        if (expandedCopy) await expect(reset).toContainText(LONG_COPY["Сбросить все настройки по умолчанию"]);
        await expectTextFits(languageSection, "Settings language heading");
        await expectTextFits(reset, "Settings reset button");
        await expectNoHorizontalOverflow(settings.locator(".kgs-scroll"), "Settings scroll area");
        await settings.locator("[data-kgs-close]").click();

        const openSearch = page.locator("[data-kg-search-open]:visible").first();
        const search = page.locator("#kg-global-search");
        async function showResults() {
            if (!(await search.isVisible())) await openSearch.click();
            await search.getByRole("searchbox").fill(QUERY);
            await expect(search.locator("[data-kgs-item]")).toHaveCount(2, {timeout: 15000});
        }
        const result = title => search.locator("[data-kgs-item]").filter({hasText: title});
        await showResults();
        if (expandedCopy) {
            await expect(search.locator(".kgs-results-heading h2")).toHaveText(LONG_COPY["Результаты поиска"]);
        }
        await expectTextFits(search.locator("#kgs-heading"), "Search header");
        await expectTextFits(search.locator(".kgs-results-heading h2"), "Search results heading");
        await expectTextFits(result(MOVIE_TITLE).locator(".kgs-result-title"), "Long movie result title");
        await expectTextFits(result(SERIES_TITLE).locator(".kgs-result-title"), "Long series result title");
        await expectNoHorizontalOverflow(search.locator(".kgs-body"), "Search results scroll area");

        const detail = page.locator("dialog.kg-film-dialog[open]");
        const title = detail.locator("[data-kg-film-title]");
        await result(MOVIE_TITLE).click();
        await expect(title).toHaveText(MOVIE_TITLE);
        await expectTextFits(title, "Full movie title");
        await expectNoHorizontalOverflow(detail, "Movie details");
        await detail.locator("[data-kg-film-back]").click();

        await showResults();
        await result(SERIES_TITLE).click();
        await expect(title).toHaveText(SERIES_TITLE);
        await expectTextFits(title, "Full series title", ".kg-sd-hero");
        await expectNoHorizontalOverflow(detail, "Series details");
        const description = detail.locator("[data-kg-film-description] > p");
        await expect(description).toHaveText(SYNOPSIS);
        await expect(description).toHaveClass(/is-clamped/);
        const collapsedHeight = await description.evaluate(node => node.clientHeight);
        const expand = detail.locator("[data-series-expand]");
        if (expandedCopy) await expect(expand).toContainText(LONG_COPY["Читать далее"]);
        await expectTextFits(expand, "Expand series synopsis");
        await expand.click();
        await expect(expand).toHaveAttribute("aria-expanded", "true");
        await expect(description).not.toHaveClass(/is-clamped/);
        await expect.poll(() => description.evaluate(node => node.clientHeight)).toBeGreaterThan(collapsedHeight);
        await expectTextFits(description, "Expanded series synopsis");
        await expand.click();
        await expect(description).toHaveClass(/is-clamped/);
        await expectNoHorizontalOverflow(page.locator("html"), "Page");
        expect(errors).toEqual([]);
        console.log("TEXT_LAYOUT:", JSON.stringify({locale, expandedCopy, viewport: page.viewportSize()}));
    });
}
