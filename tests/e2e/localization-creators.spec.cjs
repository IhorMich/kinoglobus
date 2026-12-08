"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992790;
const TV_KEY = 1_000_000_000_000 + ID;
const MOVIE = {id: ID, title: "Прилив в тумане", media_type: "movie", adult: false};
const SERIES = {id: ID, name: "Окна над рекой", media_type: "tv", adult: false};
const EPISODE = {season_number: 1, episode_number: 1, name: "Первое окно"};

const DIRECTOR = {id: 993081, name: "Мира Вей", job: "Director"};
const WRITER = {id: 993082, name: "Леон Шельф", job: "Screenplay"};
const PRODUCER = {id: 993083, name: "Нора Волн", job: "Executive Producer"};
const CREATORS = [{id: 993089, name: "Ольга Русло"}, {id: 993088, name: "Семён Берег"}];
const SERIES_DIRECTOR = {id: 993086, name: "Регина Орбита", job: "Director"};
const EPISODE_DIRECTOR = {id: 993090, name: "Анна Ясень", job: "Director"};
const EPISODE_WRITER = {id: 993091, name: "Иван Иней", job: "Teleplay"};
const EPISODE_PRODUCER = {id: 993092, name: "Лина Луч", job: "Producer"};

const englishBiography = person => `${person.name} worked on the series.`;

function reply(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, {creators = CREATORS, language = "ru"} = {}) {
    const base = createCatalogHttpMock();
    const people = [DIRECTOR, WRITER, PRODUCER, ...CREATORS, SERIES_DIRECTOR,
        EPISODE_DIRECTOR, EPISODE_WRITER, EPISODE_PRODUCER];
    const byId = new Map(people.map(person => [person.id, person]));
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                const query = url.searchParams.get("query");
                if (url.pathname === "/3/search/movie" && query === MOVIE.title) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [MOVIE]});
                }
                if (url.pathname === "/3/search/tv" && query === SERIES.name) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [SERIES]});
                }
                if (url.pathname === `/3/movie/${ID}`) {
                    return reply({...MOVIE, credits: {cast: [], crew: [
                        DIRECTOR, DIRECTOR, WRITER, {...WRITER, job: "Writer"}, PRODUCER
                    ]}});
                }
                if (url.pathname === `/3/tv/${ID}`) {
                    return reply({...SERIES, created_by: creators,
                        seasons: [{season_number: 1, episode_count: 1}],
                        credits: {cast: [], crew: [SERIES_DIRECTOR]}});
                }
                if (url.pathname === `/3/tv/${ID}/season/1`) {
                    return reply({season_number: 1, episodes: [EPISODE]});
                }
                if (url.pathname === `/3/tv/${ID}/season/1/episode/1`) {
                    return reply({...EPISODE, credits: {cast: [], crew: [
                        EPISODE_DIRECTOR, EPISODE_DIRECTOR, EPISODE_WRITER,
                        {...EPISODE_WRITER, job: "Story"}, EPISODE_PRODUCER
                    ]}});
                }
                if (new RegExp(`^/3/(movie|tv)/${ID}/(videos|recommendations|similar)$`).test(url.pathname)) {
                    return reply({results: []});
                }
                const match = /^\/3\/person\/(\d+)(?:\/(images|combined_credits))?$/.exec(url.pathname);
                const person = match && byId.get(Number(match[1]));
                if (!person) return base.dispatch(input);
                if (match[2] === "images") return reply({id: person.id, profiles: []});
                if (match[2] === "combined_credits") return reply({id: person.id, cast: [], crew: []});
                const biography = url.searchParams.get("language") === "en-US"
                    ? englishBiography(person) : `Биография: ${person.name}`;
                return reply({id: person.id, name: person.name, adult: false,
                    biography, combined_credits: {cast: [], crew: []}});
            }
        }
    });
    await page.addInitScript(({origin, language}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(language));
    }, {origin: LOCAL_ORIGIN, language});
    const started = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(started.status()).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

    const modal = page.locator("#kg-person-modal");
    return {
        errors,
        async openTitle(name, id, type) {
            await page.locator("[data-kg-search-open]:visible").first().click();
            const search = page.locator("#kg-global-search");
            await search.locator('input[type="search"]').fill(name);
            const result = search.locator("[data-kgs-item]").and(
                search.getByRole("button", {name: language === "ru" ? `Открыть ${type} ${name}` : `Open TV series ${name}`, exact: true})
            );
            await expect(result).toHaveCount(1, {timeout: 15000});
            await result.click();
            return page.locator(`dialog.kg-film-dialog[open] [data-selected-film="${id}"]`);
        },
        async verifyProfile(button, person, role) {
            await button.click();
            await expect(modal).toBeVisible();
            await expect(modal).toHaveAttribute("data-person-id", String(person.id));
            await expect(modal.locator("[data-kg-person-bio-preview]")).toHaveText(language === "en" ? englishBiography(person) : `Биография: ${person.name}`);
            await expect(modal.locator("[data-kg-person-roles]")).toHaveText(role);
            await modal.locator("[data-kg-person-close]").click();
            await expect(modal).toHaveCount(0);
            await expect(button).toBeFocused();
        }
    };
}

async function exactCredits(buttons, entries) {
    await expect.poll(() => buttons.evaluateAll(items =>
        items.map(item => [Number(item.dataset.kgPersonId), item.dataset.kgPersonRole])
    )).toEqual(entries);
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


test("FT0904710 English creators and episode crew",
    async ({page,context}) => {

    test.setTimeout(90000);

    const ui = await setup(
        {page,context},{language:"en"}
    );

    const card = await ui.openTitle(
        SERIES.name,TV_KEY,"series"
    );

    await expect(card).toBeVisible();

    await expect(page.locator("html"))
        .toHaveAttribute("lang","en");

    const credits = card.locator(".kg-sd-creators");
    await expect(credits).toBeVisible();

    const buttons = credits.locator("[data-kg-person-id]");

    await expect.poll(() =>
        buttons.evaluateAll(nodes =>
            nodes.map(node=>Number(node.dataset.kgPersonId))
        )
    ).toEqual(CREATORS.map(person=>person.id));

    await localeAuditCapture(credits,"english-series-creators");

    await expect.soft(credits).toContainText("Creators");

    const modal = page.locator("#kg-person-modal");

    await buttons.first().click();

    await expect(modal).toHaveAttribute(
        "data-person-id",String(CREATORS[0].id)
    );

    await expect(modal.locator("[data-kg-person-title]"))
        .toHaveText(CREATORS[0].name);

    await expect(modal.locator("[data-kg-person-bio-preview]"))
        .toHaveText(englishBiography(CREATORS[0]));
    await expect(modal.locator("[data-kg-person-bio-preview]")).toHaveAttribute("lang","en");

    await localeAuditCapture(modal,"english-creator-profile");

    await expect(
        modal.getByText("Follow",{exact:true})
    ).toBeVisible();

    console.log("PASS: Localized creator follow action");

    await expect.soft(modal.locator("[data-kg-person-roles]"))
        .toHaveText("Creator");

    await modal.locator("[data-kg-person-close]").click();

    await expect(modal).toHaveCount(0);

    const opener = card.locator('[data-series-episode="1:1"]');

    await expect(opener).toBeVisible();
    await opener.click();

    const episode = page.locator("dialog.kg-episode-page[open]");

    await expect(episode).toBeVisible();

    const crew = episode.locator(".kg-ep-crew");

    for (const person of [EPISODE_DIRECTOR,EPISODE_WRITER]) {
        await expect(crew.locator(
            `[data-kg-person-id="${person.id}"]`
        )).toHaveCount(1);
    }

    await localeAuditCapture(episode,"english-episode");

    await expect(crew).toContainText(
        "Screenwriter" + ": " + EPISODE_WRITER.name
    );

    await expect(crew).not.toContainText("Сценарист");

    console.log("PASS: Localized episode writer role");

    const writer = crew.locator(
        `[data-kg-person-id="${EPISODE_WRITER.id}"]`
    );

    await writer.click();

    await expect(modal).toHaveAttribute(
        "data-person-id",String(EPISODE_WRITER.id)
    );

    await expect(modal.locator("[data-kg-person-title]"))
        .toHaveText(EPISODE_WRITER.name);

    await localeAuditCapture(modal,"english-episode-writer");

    await expect(
        modal.locator("[data-kg-person-roles]")
    ).toHaveText("Screenwriter");

    await expect(
        modal.getByText("Follow",{exact:true})
    ).toBeVisible();

    console.log("PASS: Localized writer profile role and follow action");

    await modal.locator("[data-kg-person-close]").click();

    await expect(modal).toHaveCount(0);

    await episode.locator("[data-ep-back]").click();

    await expect(episode).toHaveCount(0);
    await expect(card).toBeVisible();

    expect(ui.errors).toEqual([]);

    console.log("PASS: Creator and episode crew identities");
});
