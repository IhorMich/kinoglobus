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
                return reply({id: person.id, name: person.name, adult: false,
                    biography: `Биография: ${person.name}`, combined_credits: {cast: [], crew: []}});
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
            await expect(modal.locator("[data-kg-person-bio-preview]")).toHaveText(`Биография: ${person.name}`);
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

test("FT-05.09 Film credits identify the director, screenwriter and producer", async ({page, context}) => {
    const ui = await setup({page, context});
    const card = await ui.openTitle(MOVIE.title, ID, "фильм");
    const facts = card.locator('[data-film-part="facts"]');
    const directors = facts.locator("[data-kg-person-id]");
    await exactCredits(directors, [[DIRECTOR.id, "Режиссёр"]]);
    const screenplay = facts.getByText("Сценарий", {exact: true}).locator("..");
    await expect.poll(() => screenplay.evaluate(row =>
        Array.from(row.childNodes).slice(1).map(node => node.textContent).join("").trim()
    )).toBe(WRITER.name);
    const producers = card.locator('[data-film-part="producers"] [data-kg-person-id]');
    await exactCredits(producers, [[PRODUCER.id, "Исполнительный продюсер"]]);
    pass("Film displays the exact crew credits without duplicate directors or writers");
    await ui.verifyProfile(producers, PRODUCER, "Исполнительный продюсер");
    await ui.verifyProfile(directors, DIRECTOR, "Режиссёр");
    expect(ui.errors).toEqual([]);
    pass("Both film crew links open the right profiles and restore focus");
});

test("FT-05.09 Series creators and episode crew keep their distinct identities", async ({page, context}) => {
    const ui = await setup({page, context});
    const card = await ui.openTitle(SERIES.name, TV_KEY, "сериал");
    const credits = card.locator(".kg-sd-creators");
    await expect(credits).toContainText("Создатели");
    const creators = credits.locator("[data-kg-person-id]");
    await exactCredits(creators, CREATORS.map(person => [person.id, "Создатель"]));
    await ui.verifyProfile(creators.first(), CREATORS[0], "Создатель");
    pass("Series credits preserve creator order and open the correct profile with its creator role");

    const opener = card.locator('[data-series-episode="1:1"]');
    await opener.click();
    const episode = page.locator("dialog.kg-episode-page[open]");
    const crew = episode.locator(".kg-ep-crew [data-kg-person-id]");
    await exactCredits(crew, [
        [EPISODE_DIRECTOR.id, "Режиссёр"],
        [EPISODE_WRITER.id, "Сценарист"],
        [EPISODE_PRODUCER.id, "Продюсер"],
    ]);
    await ui.verifyProfile(crew.nth(1), EPISODE_WRITER, "Сценарист");
    await episode.locator("[data-ep-back]").click();
    await expect(episode).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(ui.errors).toEqual([]);
    pass("Episode keeps separate crew roles, deduplicates credits and returns to the original row");
});

test("FT-05.09 Missing series creators leave correctly labelled director credits", async ({page, context}) => {
    const ui = await setup({page, context}, {creators: [], language: "en"});
    const card = await ui.openTitle(SERIES.name, TV_KEY, "series");
    const credits = card.locator(".kg-sd-creators");
    await expect(credits).toContainText("Directors");
    const directors = credits.locator("[data-kg-person-id]");
    await exactCredits(directors, [[SERIES_DIRECTOR.id, "Режиссёр"]]);
    await ui.verifyProfile(directors, SERIES_DIRECTOR, "Director");
    expect(ui.errors).toEqual([]);
    pass("Without creators, the English series card and profile identify the fallback as director");
});
