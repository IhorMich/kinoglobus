"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const penguin = {
    id: 194764,
    ru: "Освальд Кобблпот начинает кровавую битву за власть на тёмных улицах разрушенного Готэма после падения криминальной империи Фальконе.",
    en: "Oswald Cobblepot begins a bloody battle for power on the dark streets of a devastated Gotham after the fall of Falcone's criminal empire."
};
const liveSynopsis = "An English synopsis supplied by TMDB.";

async function openSeriesHub(page, {locale, media, withKey = false}) {
    await page.addInitScript(({origin, locale, media, withKey}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
        localStorage.setItem("kgFilmLanguage", JSON.stringify(media));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (withKey) localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
    }, {origin: LOCAL_ORIGIN, locale, media, withKey});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await page.locator("#kg-mode-series").click();
    return page.locator("#kg-series-hub");
}

const heroDescription = hub => hub.locator("[data-sh-hero] .kg-sh-synopsis");
const cardDescription = page => page.locator("dialog.kg-film-dialog [data-kg-film-description] p").first();

for (const [locale, media, expected] of [["en", "ru", penguin.ru], ["ru", "en", penguin.en], ["ru", "original", penguin.en]]) {
    test(`Series reference overview without a TMDB key follows media language ${media}`, async ({page, context}) => {
        const network = await installHttpMock(context);
        const hub = await openSeriesHub(page, {locale, media});
        await expect(heroDescription(hub)).toHaveText(expected);
        await hub.locator("[data-sh-hero] .kg-sh-primary").click();
        await expect(cardDescription(page)).toHaveText(expected);
        expect(network.getJournal().filter(entry => /^\/3\/tv\/\d+$/.test(entry.pathname || ""))).toEqual([]);
    });
}

for (const [name, id, catalogText, expected] of [
    ["blank catalog overview uses the local description", penguin.id, "   ", penguin.en],
    ["localized catalog overview takes precedence", penguin.id, liveSynopsis, liveSynopsis],
    ["other series keep the generic placeholder", 94997, "", "Open the card to learn more about the series."]
]) {
    test(name, async ({page, context}) => {
        const base = createCatalogHttpMock();
        const title = "Series from the catalog fixture";
        const detail = {
            id, name: title, original_name: title, original_language: "en", adult: false,
            first_air_date: "2024-09-19", backdrop_path: "/series-backdrop.jpg", genre_ids: [18],
            vote_average: 8.5, vote_count: 600, overview: catalogText, networks: [{id: 49, name: "HBO"}],
            number_of_seasons: 1, number_of_episodes: 8, seasons: [],
            translations: {translations: []}, credits: {cast: [], crew: []}
        };
        const detailRequests = [];
        await installHttpMock(context, {mock: {dispatch(input) {
            const url = new URL(input.url);
            let result;
            if (url.pathname === "/3/discover/tv") {
                result = {page: 1, total_pages: 1, total_results: 1, results: [detail]};
            } else if (url.pathname === `/3/tv/${id}`) {
                detailRequests.push(url.searchParams.get("append_to_response") || "");
                result = detail;
            } else {
                return base.dispatch(input);
            }
            return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(result)};
        }}});
        const hub = await openSeriesHub(page, {locale: "en", media: "en", withKey: true});
        await expect(hub.locator("[data-sh-hero] h2")).toHaveText(title, {timeout: 30000});
        await expect(heroDescription(hub)).toHaveText(expected);
        if (id !== penguin.id) return;
        await hub.locator("[data-sh-hero] .kg-sh-primary").click();
        await expect.poll(() => detailRequests.some(query => query.includes("credits"))).toBe(true);
        await page.evaluate(id => filmDetails(window.KGSeries.normalize({id}).id), id);
        await expect(cardDescription(page)).toHaveText(expected);
    });
}
