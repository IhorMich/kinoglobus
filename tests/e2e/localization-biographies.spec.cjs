"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const directorIds = [525, 137427, 7467, 7399];
const actorIds = [2037, 3894, 6193, 5064];
const missingId = 987613;
const translatedId = 987614;
const russianIntro = "Режиссёр начинал в театре и позднее стал снимать кино.";
const englishIntro = "The actor began on stage before working in television.";
const russianBio = Array(8).fill(russianIntro).join("\n\n");
const englishBio = Array(8).fill(englishIntro).join("\n\n");

function reply(data, status = 200) {
    return {status, headers: {"content-type": "application/json"}, body: JSON.stringify(data)};
}

async function setup(page, context, locale, biography) {
    const base = createCatalogHttpMock();
    const requests = [];
    await installHttpMock(context, {mock: {async dispatch(input) {
        const url = new URL(input.url);
        const [, idAsText, suffix] = /^\/3\/person\/(\d+)(?:\/(images|combined_credits))?$/.exec(url.pathname) || [];
        const id = Number(idAsText);
        if (![...directorIds, ...actorIds, missingId, translatedId].includes(id)) return base.dispatch(input);
        if (suffix === "images") return reply({id, profiles: []});
        if (suffix === "combined_credits") return reply({id, cast: [], crew: []});
        const lang = url.searchParams.get("language");
        requests.push({id, lang});
        const text = await biography(id, lang);
        if (text === null) return reply({}, 503);
        return reply({id, name: "Biography Fixture", adult: false, biography: text, combined_credits: {cast: [], crew: []}});
    }}});
    await page.addInitScript(({origin, locale}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
        localStorage.setItem("kgFilmLanguage", JSON.stringify(locale === "en" ? "ru" : "en"));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, locale});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    return requests;
}

for (const config of [
    {locale: "en", language: "ru", requestLocale: "ru-RU", tab: "directors", ids: directorIds,
        heading: "Biography in Russian", intro: russianIntro, bio: russianBio},
    {locale: "ru", language: "en", requestLocale: "en-US", tab: "actors", ids: actorIds,
        heading: "Биография на английском", intro: englishIntro, bio: englishBio}
]) {
    test(`Hall ${config.tab} show a labeled biography fallback in ${config.locale}`, async ({page, context}) => {
        let releaseBiography;
        const pendingBiography = new Promise(resolve => { releaseBiography = resolve; });
        const requests = await setup(page, context, config.locale, (id, lang) =>
            config.ids.includes(id) && lang === config.requestLocale ? pendingBiography : "  ");
        await page.locator('[data-view="hall"]:visible').click();
        const hall = page.locator("#kg-hall-of-fame");
        if (config.tab === "actors") await hall.locator('[data-hof-tab="actors"]').click();
        const feature = hall.locator("[data-hof-spotlight]");
        const link = feature.locator("[data-hof-person]");
        try {
            await expect(link).toBeVisible();
            await expect(feature.locator("[data-hof-biography]")).toBeEmpty();
        } finally {
            releaseBiography(config.bio);
        }
        const id = Number(await link.getAttribute("data-hof-person"));
        expect(config.ids).toContain(id);

        const excerpt = feature.locator(`p[lang="${config.language}"]`);
        await expect(excerpt).toHaveText(config.intro);
        await expect(feature.getByText(config.heading, {exact: true})).toBeVisible();
        await link.click();
        const profile = page.locator("#kg-person-modal");
        await expect(profile).toHaveAttribute("data-person-id", String(id));
        await expect(profile.locator(".kgpi-person-bio h2")).toHaveText(config.heading);
        const preview = profile.locator("[data-kg-person-bio-preview]");
        await expect(preview).toHaveAttribute("lang", config.language);
        await expect(preview).toContainText(config.intro);
        await profile.locator("[data-kg-person-bio-details] summary").click();
        const full = profile.locator("[data-kg-person-bio-full]");
        await expect(full).toBeVisible();
        await expect(full).toHaveAttribute("lang", config.language);
        await expect(full).toHaveText(config.bio);
        expect(requests.filter(row => row.id === id && row.lang === config.requestLocale)).toHaveLength(1);
    });
}

test("Biography fallback retries an outage while preserving a preferred translation", async ({page, context}) => {
    let alternateCalls = 0;
    const requests = await setup(page, context, "en", (id, lang) => {
        if (id === translatedId) return lang === "en-US" ? englishIntro : russianIntro;
        if (id !== missingId || lang !== "ru-RU") return "";
        return ++alternateCalls === 1 ? null : russianIntro;
    });
    const profile = page.locator("#kg-person-modal");
    const open = id => page.evaluate(id => { void window.KGOpenPersonProfile(id, "Biography Fixture", "Актёр"); }, id);
    const close = () => profile.locator("[data-kg-person-close]").click();

    await open(translatedId);
    await expect(profile.locator("[data-kg-person-bio-preview]")).toHaveText(englishIntro);
    await expect(profile.locator(".kgpi-person-bio h2")).toHaveText("Biography");
    expect(requests.filter(row => row.id === translatedId).map(row => row.lang)).toEqual(["en-US"]);
    await close();

    const failed = page.waitForResponse(response =>
        new URL(response.url()).pathname === `/3/person/${missingId}` && response.status() === 503);
    await open(missingId);
    await failed;
    await expect(profile.locator(".kgpi-person-bio")).toBeHidden();
    await close();
    await open(missingId);
    await expect(profile.locator("[data-kg-person-bio-preview]")).toHaveText(russianIntro);
    expect(alternateCalls).toBe(2);
});
