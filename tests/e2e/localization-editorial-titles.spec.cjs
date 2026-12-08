"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const titles = {
    "single-location": [
        [389, "12 Angry Men"], [210479, "Locke"], [486947, "The Guilty", "Den skyldige"],
        [1580, "Rope"], [26388, "Buried"], [13363, "The Man from Earth"], [431, "Cube"],
        [1817, "Phone Booth"], [29917, "Exam"], [220289, "Coherence"], [72113, "Carnage"],
        [56831, "The Sunset Limited"], [799876, "The Outfit"], [807196, "Boiling Point"],
        [471498, "Oxygen", "Oxygène"], [509585, "7500"], [23963, "Pontypool"],
        [333371, "10 Cloverfield Lane"], [993, "Sleuth"], [381341, "Perfect Strangers", "Perfetti sconosciuti"]
    ],
    "one-last-job": [
        [11371, "The Score"], [11826, "Sexy Beast"], [13963, "The Last Waltz"],
        [9526, "A Prairie Home Companion"], [33, "Unforgiven"], [339403, "Baby Driver"], [11524, "Thief"],
        [934, "Rififi", "Du rififi chez les hommes"], [16958, "The Asphalt Jungle"], [11088, "Heist"],
        [4836, "Layer Cake"], [6075, "Carlito's Way"], [576, "The Wild Bunch"], [10835, "The Killer", "喋血雙雄"],
        [263115, "Logan"], [12584, "The Shootist"], [27579, "The American"], [23168, "The Town"],
        [6016, "The Good Thief"], [949, "Heat"]
    ]
};

async function boot(page, language, withKey = false) {
    await page.addInitScript(({origin, language, withKey}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(language === "ru" ? "ru" : "en"));
        localStorage.setItem("kgFilmLanguage", JSON.stringify(language));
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

const catalogCard = (catalog, group) => catalog.locator(`#cat-grid > [data-t="${group}"]`);
const card = (detail, id) => detail.locator(`#cl-films [data-act="open"][data-id="${id}"]`);
const title = (detail, id) => card(detail, id).locator("h4");

for (const language of ["en", "original", "ru"]) {
    test(`Editorial movie titles without a TMDB key in ${language}`, async ({page, context}) => {
        test.setTimeout(90000);
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        const network = await installHttpMock(context);
        const {catalog, detail} = await boot(page, language);
        const russian = await page.evaluate(() => Object.fromEntries(window.KGCuratedCollections.flatMap(group =>
            group.films.map(film => [film.id, film.title])
        )));
        for (const [group, fixtures] of Object.entries(titles)) {
            const expected = fixtures.map(([id, en, original]) =>
                [id, language === "ru" ? russian[id] : language === "original" ? original || en : en]);
            const tile = catalogCard(catalog, group);
            await expect(tile.locator(".kg-catalog-preview li")).toHaveText(expected.slice(0, 3).map(([, name]) => name));
            await tile.locator(".kg-catalog-title button").click();
            await expect(detail).toBeVisible();
            const cards = detail.locator('#cl-films [data-act="open"][data-id]');
            const more = detail.locator('#cl-films [data-act="more"]');
            await expect(cards).toHaveCount(6);
            for (const count of [11, 16, 20]) {
                await more.click();
                await expect(cards).toHaveCount(count);
            }
            const rendered = await cards.evaluateAll(nodes => nodes.map(node =>
                [Number(node.dataset.id), node.querySelector("h4").textContent]
            ));
            expect(rendered.sort((a, b) => a[0] - b[0])).toEqual(expected.sort((a, b) => a[0] - b[0]));
            const representative = group === "single-location" ? 486947 : 10835;
            await card(detail, representative).click();
            await expect(detail.locator(`[data-selected-film="${representative}"] [data-kg-film-title]`))
                .toHaveText(expected.find(([id]) => id === representative)[1]);
            await detail.locator('button[data-act="back"]').click();
            await expect(catalog).toBeVisible();
        }
        expect(network.getJournal().filter(entry => /^\/3\/movie\/\d+$/.test(entry.pathname || ""))).toEqual([]);
        expect(errors).toEqual([]);
    });
}

test("Editorial titles keep localized snapshots when TMDB has no title or fails", async ({page, context}) => {
    test.setTimeout(90000);
    const base = createCatalogHttpMock();
    const ids = new Set(titles["single-location"].map(([id]) => id));
    const requested = new Set();
    await installHttpMock(context, {mock: {dispatch(input) {
        const url = new URL(input.url);
        const id = Number(/^\/3\/movie\/(\d+)$/.exec(url.pathname)?.[1]);
        if (!ids.has(id)) return base.dispatch(input);
        requested.add(id);
        const body = id === 389
            ? {id, adult: false, title: "Catalog title from TMDB", original_title: "12 Angry Men", original_language: "en",
                translations: {translations: [{iso_639_1: "en", data: {title: "Verified English title"}}]}}
            : id === 471498
                ? {id, adult: false, title: "Oxygène", original_title: "Oxygène", original_language: "fr",
                    overview: "Original-only title fixture."}
                : {id, adult: false, title: "", original_title: "", overview: "Controlled TMDB overview."};
        return {status: id === 1580 ? 503 : 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
    }}});
    const {catalog, detail} = await boot(page, "en", true);
    await catalogCard(catalog, "single-location").locator(".kg-catalog-title button").click();
    await expect.poll(() => requested.size).toBe(ids.size);
    await expect(title(detail, 389)).toHaveText("Verified English title");
    await expect(title(detail, 486947)).toHaveText("The Guilty");
    await expect(title(detail, 1580)).toHaveText("Rope");
    for (const count of [11, 16]) {
        await detail.locator('#cl-films [data-act="more"]').click();
        await expect(detail.locator('#cl-films [data-act="open"][data-id]')).toHaveCount(count);
    }
    await expect(title(detail, 471498)).toHaveText("Oxygen");
    await card(detail, 471498).click();
    const selected = detail.locator('[data-selected-film="471498"]');
    await expect(selected.locator("[data-kg-film-description]")).toContainText("Original-only title fixture.");
    await expect(selected.locator("[data-kg-film-title]")).toHaveText("Oxygen");
});
