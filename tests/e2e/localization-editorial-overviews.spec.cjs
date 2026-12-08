"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const samples = [
    {group: "single-location", id: 389, ru: "Двенадцать присяжных остаются в комнате для совещаний.",
        en: "Twelve jurors remain in the deliberation room."},
    {group: "one-last-job", id: 11371, ru: "Взломщик сейфов хочет уйти на покой",
        en: "A safecracker wants to retire"}
];
const oxygen = "A woman wakes in a sealed cryogenic pod";
const translated = "An English synopsis from the catalog.";
const russianOnly = "Русское описание из каталога.";

async function boot(page, language, withKey = false) {
    await page.addInitScript(({origin, language, withKey}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(language));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (withKey) localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
    }, {origin: LOCAL_ORIGIN, language, withKey});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await page.locator('[data-view="collections"]:visible').first().click();
    const catalog = page.locator("#view-collections");
    await catalog.locator('#cat-chips [data-f="curated"]').click();
    await expect(catalog.locator("#cat-grid > .collection-card:visible")).toHaveCount(2);
    return {catalog, detail: page.locator("#view-collection")};
}

async function openCollection(ui, group) {
    await ui.catalog.locator(`#cat-grid > [data-t="${group}"] .kg-catalog-title button`).click();
    await expect(ui.detail).toBeVisible();
}

const card = (detail, id) => detail.locator(`#cl-films [data-act="open"][data-id="${id}"]`);
const description = (detail, id) => detail.locator(`[data-selected-film="${id}"] [data-kg-film-description]`);

for (const language of ["en", "ru"]) {
    test(`Editorial movie synopses without a TMDB key in ${language}`, async ({page, context}) => {
        test.setTimeout(80000);
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        const network = await installHttpMock(context);
        const ui = await boot(page, language);
        for (const sample of samples) {
            await openCollection(ui, sample.group);
            await expect(card(ui.detail, sample.id)).toContainText(sample[language]);
            await card(ui.detail, sample.id).click();
            await expect(description(ui.detail, sample.id)).toContainText(sample[language]);
            await ui.detail.locator('button[data-act="back"]').click();
        }

        const groups = await page.evaluate(() => window.KGCuratedCollections.map(group => group.films.map(
            ({id, overview, _kgEnglishOverview}) => ({id, russian: overview, english: _kgEnglishOverview})
        )));
        expect(groups.map(group => group.length)).toEqual([20, 20]);
        const films = groups.flat();
        expect(new Set(films.map(film => film.id)).size).toBe(40);
        expect(new Set(films.map(film => film.english)).size).toBe(40);
        for (const {english, russian} of films) {
            expect(english).toMatch(/^[^\p{Script=Cyrillic}]{31,}$/u);
            expect(russian).toMatch(/\p{Script=Cyrillic}/u);
        }
        expect(network.getJournal().filter(entry => /^\/3\/movie\/\d+$/.test(entry.pathname || ""))).toEqual([]);
        expect(errors).toEqual([]);
    });
}

test("Editorial English synopses cover empty, non-English and failed TMDB responses", async ({page, context}) => {
    test.setTimeout(90000);
    const base = createCatalogHttpMock();
    const errors = [];
    const detailLoads = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const url = new URL(input.url);
        const id = Number(/^\/3\/movie\/(\d+)$/.exec(url.pathname)?.[1]);
        if (![389, 210479, 471498, 1580].includes(id)) return base.dispatch(input);
        if (url.searchParams.get("append_to_response")?.includes("credits")) detailLoads.push(id);
        const body = {id, adult: false, title: "", original_title: "", overview: "", credits: {crew: [], cast: []}};
        if (id === 389) body.translations = {translations: [{iso_639_1: "en", data: {overview: translated}}]};
        if (id === 471498) body.translations = {translations: [{iso_639_1: "ru", data: {overview: russianOnly}}]};
        return {status: id === 1580 ? 503 : 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
    }}});
    const ui = await boot(page, "en", true);
    await openCollection(ui, "single-location");
    await expect(card(ui.detail, 389)).toContainText(translated);
    const more = ui.detail.locator('#cl-films [data-act="more"]');
    for (const count of [11, 16]) {
        await more.click();
        await expect(ui.detail.locator('#cl-films [data-act="open"][data-id]')).toHaveCount(count);
    }
    for (const [id, synopsis] of [[389, translated], [210479, "During a single overnight drive"],
        [1580, "Two friends host a gathering"], [471498, oxygen]]) {
        await card(ui.detail, id).click();
        await expect.poll(() => detailLoads.includes(id)).toBe(true);
        await page.evaluate(id => filmDetails(id).catch(() => null), id);
        await expect(description(ui.detail, id)).toContainText(synopsis);
        if (id === 471498) await expect(description(ui.detail, id)).not.toContainText(russianOnly);
        await ui.detail.locator(`[data-selected-film="${id}"] [data-act="close-film"]`).click();
        await expect(description(ui.detail, id)).toHaveCount(0);
    }
    expect(errors).toEqual([]);
});
