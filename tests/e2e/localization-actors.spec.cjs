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
            localStorage.setItem("kgInterfaceLanguage", JSON.stringify("en"));
            localStorage.setItem("kgFilmLanguage", JSON.stringify(englishFilmData ? "en" : "ru"));
        }, {origin: LOCAL_ORIGIN, englishFilmData});
        const started = await page.goto("/", {waitUntil: "domcontentloaded"});
        expect(started.status()).toBe(200);
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.locator("[data-kg-search-open]:visible").first().click();

        const search = page.locator("#kg-global-search");
        await search.locator('input[type="search"]').fill(SOURCE.title);
        const result = search.locator("[data-kgs-item]").and(
            search.getByRole("button", {name: "Open film: " + SOURCE.title, exact: true})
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


async function localeAuditCapture(locator,name) {
    await expect(locator).toBeVisible();

    const evidence = await locator.evaluate(root => {
        const visible = el => {
            if (!el.getClientRects().length) return false;

            for (let node=el;node;node=node.parentElement) {
                const style = getComputedStyle(node);

                if (node.hidden ||
                    style.display === "none" ||
                    style.visibility === "hidden") return false;
            }

            return true;
        };

        const text = root.innerText;

        const attributes = [
            root,
            ...root.querySelectorAll(
                "[title],[aria-label],[placeholder],[alt]"
            )
        ].filter(visible).flatMap(element =>
            ["title","aria-label","placeholder","alt"]
                .filter(name => element.getAttribute(name))
                .map(name => ({
                    tag:element.tagName,
                    name,
                    value:element.getAttribute(name)
                }))
        );

        return {text,attributes};
    });

    await test.info().attach(name,{
        body:JSON.stringify(evidence,null,2),
        contentType:"application/json"
    });

    console.log("SCREEN:",name);

    for (const value of evidence.text.split("\n")
        .map(item=>item.trim()).filter(Boolean)) {

        console.log("VISIBLE_TEXT:",JSON.stringify(value));
    }

    for (const item of evidence.attributes) {
        console.log(
            "VISIBLE_ATTRIBUTE:",
            JSON.stringify(item)
        );
    }

    const candidates = [
        ...evidence.text.split("\n"),
        ...evidence.attributes.map(item=>item.value)
    ].filter(value=>/[А-Яа-яЁё]/.test(value));

    for (const value of candidates) {
        console.log(
            "PEOPLE_CYRILLIC_CANDIDATE:",
            JSON.stringify({screen:name,value})
        );
    }
}


test("FT0904710 English actor profile and filmography",
    async ({page,context}) => {

    test.setTimeout(90000);

    const ui = await setup(
        {page,context},{englishFilmData:true}
    );

    await expect(page.locator("html"))
        .toHaveAttribute("lang","en");

    await expect(page.locator("dialog.kg-film-dialog[open] [data-film-part=cast]")
        .getByText("Cast: 2", {exact: true})).toBeVisible();
    const opener = ui.actor(ACTOR_A.id);
    await opener.click();

    await expect(ui.modal).toHaveAttribute(
        "data-person-id",String(ACTOR_A.id)
    );

    await expect(ui.modal.locator("[data-kg-person-title]"))
        .toHaveText(ACTOR_A.name);

    await expect(ui.modal.locator("[data-kg-person-bio-preview]"))
        .toHaveText(ENGLISH_BIO);

    await exactWorks(ui.works,[TV_KEY,WORK_ID]);

    await localeAuditCapture(ui.modal,"english-actor-profile");
    await expect(
        ui.modal.getByText("Follow", {exact:true})
    ).toBeVisible();

    await expect(
        ui.modal.getByText("Отслеживать", {exact:true})
    ).toHaveCount(0);

    console.log("PASS: Localized person follow action");


    const filter = ui.modal.locator(
        '[data-kg-person-media-filter="tv"]'
    );

    await filter.click();

    await exactWorks(ui.works,[TV_KEY]);

    await expect(
        ui.modal.getByText("Follow",{exact:true})
    ).toBeVisible();

    await localeAuditCapture(
        ui.modal,"english-actor-tv-filter"
    );

    await expect(
        ui.modal.locator("[data-kg-person-bio-preview]")
    ).toHaveAttribute("lang","en");

    expect(ui.requests).toEqual(expect.arrayContaining([
        {
            id:ACTOR_A.id,
            kind:"person",
            language:"en-US",
            append:"combined_credits"
        }
    ]));

    console.log("PASS: English person request and biography language");

    console.log(
        "PERSON_REQUESTS:",
        JSON.stringify(ui.requests)
    );

    await ui.closeProfile(opener);

    expect(ui.errors).toEqual([]);

    console.log("PASS: Actor biography and filmography identities");
});
