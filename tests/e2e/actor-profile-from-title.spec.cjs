"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const SOURCE = {id: 992810, title: "Тени маяка", media_type: "movie", adult: false};
const WORK_ID = 992811;
const TV_KEY = 1_000_000_000_000 + WORK_ID;
const FILM = {id: WORK_ID, title: "Polar Light", media_type: "movie", adult: false, release_date: "2020-03-01"};
const SERIES = {id: WORK_ID, name: "Northern Passage", media_type: "tv", adult: false, first_air_date: "2022-01-03"};
const ACTOR_A = {id: 993110, name: "Лада Маяк", character: "Механик"};
const ACTOR_B = {id: 993111, name: "Оскар Волна", character: "Штурман"};
const ENGLISH_BIO = "Lada Mayak was trained in theatre and appeared in both feature films and television dramas.";
const B_BIO = "Оскар Волна сыграл штурмана в фильме «Тени маяка».";

function reply(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, {holdFirstProfile = false, englishFilmData = false} = {}) {
    const base = createCatalogHttpMock();
    const requests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    let releaseProfile = () => {};
    const profileGate = holdFirstProfile ? new Promise(resolve => { releaseProfile = resolve; }) : null;

    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                const language = url.searchParams.get("language");
                if (url.pathname === "/3/search/movie" && url.searchParams.get("query") === SOURCE.title) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [SOURCE]});
                }
                if (url.pathname === `/3/movie/${SOURCE.id}`) {
                    return reply({...SOURCE, credits: {cast: [ACTOR_A, ACTOR_B], crew: []}});
                }
                if (url.pathname === `/3/movie/${WORK_ID}`) return reply(FILM);
                if (url.pathname === `/3/tv/${WORK_ID}`) return reply({...SERIES, seasons: []});
                if (/^\/3\/(movie|tv)\/99281[01]\/(videos|recommendations|similar)$/.test(url.pathname)) {
                    return reply({results: []});
                }
                const match = /^\/3\/person\/(99311[01])(?:\/(images|combined_credits))?$/.exec(url.pathname);
                if (!match) return base.dispatch(input);
                const actor = Number(match[1]) === ACTOR_A.id ? ACTOR_A : ACTOR_B;
                if (match[2] === "images") return reply({id: actor.id, profiles: []});
                const movieCredit = {...FILM, character: "The keeper"};
                const credits = {
                    cast: [movieCredit, movieCredit, {...SERIES, character: "The guide"},
                        {...FILM, id: 992813, adult: true}],
                    crew: [{...FILM, job: "Producer"}],
                };
                const combined = actor.id === ACTOR_A.id ? credits : {cast: [], crew: []};
                if (match[2] === "combined_credits") {
                    requests.push({id: actor.id, kind: "credits", language});
                    return reply({id: actor.id, ...combined});
                }
                const append = url.searchParams.get("append_to_response");
                requests.push({id: actor.id, kind: "person", language, append});
                if (actor.id === ACTOR_A.id && language === "ru-RU" && profileGate) await profileGate;
                return reply({
                    id: actor.id, name: actor.name, adult: false, known_for_department: "Acting",
                    biography: actor.id === ACTOR_A.id ? (language === "en-US" ? ENGLISH_BIO : "") : B_BIO,
                    ...(append === "combined_credits" ? {combined_credits: combined} : {}),
                });
            }
        }
    });
    try {
        await page.addInitScript(({origin, englishFilmData}) => {
            if (location.origin !== origin) return;
            localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
            localStorage.setItem("kgInterfaceLanguage", JSON.stringify("ru"));
            localStorage.setItem("kgFilmLanguage", JSON.stringify(englishFilmData ? "en" : "ru"));
        }, {origin: LOCAL_ORIGIN, englishFilmData});
        const started = await page.goto("/", {waitUntil: "domcontentloaded"});
        expect(started.status()).toBe(200);
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.locator("[data-kg-search-open]:visible").first().click();

        const search = page.locator("#kg-global-search");
        await search.locator('input[type="search"]').fill(SOURCE.title);
        const result = search.locator("[data-kgs-item]").and(
            search.getByRole("button", {name: "Открыть фильм " + SOURCE.title, exact: true})
        );
        await expect(result).toHaveCount(1, {timeout: 15000});
        await result.click();
        const card = page.locator(`dialog.kg-film-dialog[open] [data-selected-film="${SOURCE.id}"]`);
        const modal = page.locator("#kg-person-modal");
        return {
            requests, releaseProfile, errors, modal,
            actor: id => card.locator(`[data-film-part="cast"] [data-kg-person-id="${id}"]`),
            works: modal.locator("[data-kg-person-film-open]"),
            async closeProfile(opener) {
                await modal.locator("[data-kg-person-close]").click();
                await expect(modal).toHaveCount(0);
                await expect(opener).toBeFocused();
            }
        };
    } catch (error) {
        releaseProfile();
        throw error;
    }
}

async function exactWorks(works, ids) {
    await expect.poll(() => works.evaluateAll(nodes => nodes.map(node =>
        Number(node.dataset.kgPersonFilmOpen)
    ))).toEqual(ids);
}

test("FT-05.10 Actor profile loads localized credits and returns from a TV work", async ({page, context}) => {
    test.setTimeout(75000);
    const ui = await setup({page, context}, {englishFilmData: true});
    const opener = ui.actor(ACTOR_A.id);
    await opener.click();
    await expect(ui.modal).toHaveAttribute("data-person-id", String(ACTOR_A.id));
    await expect(ui.modal.locator("[data-kg-person-title]")).toHaveText(ACTOR_A.name);
    await expect(ui.modal.locator("[data-kg-person-bio-preview]")).toHaveText(ENGLISH_BIO);
    await expect(ui.modal.locator("[data-kg-person-bio-preview]")).toHaveAttribute("lang", "en");
    expect(ui.requests).toEqual(expect.arrayContaining([
        {id: ACTOR_A.id, kind: "person", language: "ru-RU", append: null},
        {id: ACTOR_A.id, kind: "person", language: "en-US", append: null},
        {id: ACTOR_A.id, kind: "credits", language: "en-US"},
    ]));
    pass("Actor profile uses separate profile and film languages and identifies its English biography fallback");

    await exactWorks(ui.works, [TV_KEY, WORK_ID]);
    await expect(ui.modal.locator("[data-kg-person-count]")).toHaveText("2");
    const movieWork = ui.works.filter({hasText: FILM.title});
    await expect(movieWork).toContainText("The keeper");
    await expect(movieWork).toContainText("Продюсер");
    const mediaFilter = ui.modal.locator('[data-kg-person-media-filter="tv"]');
    await mediaFilter.click();
    await exactWorks(ui.works, [TV_KEY]);
    pass("Filmography merges duplicate movie credits and keeps the TV work with the same raw ID separate");

    const tvWork = ui.works.filter({hasText: SERIES.name});
    await tvWork.click();
    const nested = page.locator("dialog.kg-film-dialog[open]").filter({
        has: page.locator(`[data-selected-film="${TV_KEY}"]`),
    });
    await expect(nested.locator("[data-kg-film-title]")).toHaveText(SERIES.name);
    await nested.locator("[data-kg-film-back]").click();
    await expect(nested).toHaveCount(0);
    await expect(mediaFilter).toHaveAttribute("aria-pressed", "true");
    await expect(tvWork).toBeFocused();
    await ui.closeProfile(opener);
    expect(ui.errors).toEqual([]);
    pass("Returning from the series restores the actor profile filter and the original movie cast button");
});

test("FT-05.10 A late actor response cannot replace the next open profile", async ({page, context}) => {
    test.setTimeout(75000);
    const ui = await setup({page, context}, {holdFirstProfile: true});
    const first = ui.actor(ACTOR_A.id);
    const second = ui.actor(ACTOR_B.id);
    try {
        await first.click();
        await expect(ui.modal).toHaveAttribute("data-person-id", String(ACTOR_A.id));
        await expect.poll(() => ui.requests.filter(item =>
            item.id === ACTOR_A.id && item.language === "ru-RU"
        ).length).toBe(1);
        await expect(ui.modal.locator("[data-kg-person-films]")).toContainText("Загружаем фильмографию");
        await ui.closeProfile(first);

        await second.click();
        await expect(ui.modal).toHaveAttribute("data-person-id", String(ACTOR_B.id));
        await expect(ui.modal.locator("[data-kg-person-bio-preview]")).toHaveText(B_BIO);
        await expect(ui.modal.locator("[data-kg-person-films]")).toHaveText("Ничего не найдено");
        const response = page.waitForResponse(item =>
            new URL(item.url()).pathname === `/3/person/${ACTOR_A.id}`
        );
        ui.releaseProfile();
        await (await response).finished();
        await expect(ui.modal).toHaveAttribute("data-person-id", String(ACTOR_B.id));
        await expect(ui.modal.locator("[data-kg-person-bio-preview]")).toHaveText(B_BIO);
        await exactWorks(ui.works, []);
        await ui.closeProfile(second);
        pass("A delayed response from a closed profile leaves the next actor and empty filmography intact");

        await first.click();
        await expect(ui.modal).toHaveAttribute("data-person-id", String(ACTOR_A.id));
        await exactWorks(ui.works, [TV_KEY, WORK_ID]);
        const originalRequests = ui.requests.filter(item => item.id === ACTOR_A.id && item.language === "ru-RU");
        expect(originalRequests).toHaveLength(1);
        await ui.closeProfile(first);
        expect(ui.errors).toEqual([]);
        pass("Reopening the first actor uses the cached profile and restores the correct cast button");
    } finally {
        ui.releaseProfile();
    }
});
