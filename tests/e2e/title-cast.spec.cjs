"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992780;
const TV_KEY = 1_000_000_000_000 + ID;
const MOVIE = {id: ID, title: "Зимний меридиан", media_type: "movie", adult: false};
const SERIES = {id: ID, name: "Острова за горизонтом", media_type: "tv", adult: false};
const FILM_CAST = Array.from({length: 12}, (_, index) => ({
    id: 993001 + index, name: `Актёр фильма ${index + 1}`, character: `Герой ${index + 1}`, order: index
}));
const SERIES_CAST = [
    {id: 993021, name: "Нина Маяк", roles: [{character: "Капитан"}], total_episode_count: 7, order: 0},
    {id: 993022, name: "Эрик Берег", roles: [{character: "Геолог"}], total_episode_count: 3, order: 1}
];
const GUEST = {id: 993032, name: "Лена Ветра", character: "Гостья"};
const EPISODE_ACTOR = {id: 993031, name: "Мила Туман", character: "Проводница"};
const EPISODE = {season_number: 1, episode_number: 1, name: "Встреча на острове"};

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, {rejectPersonOnce = null} = {}) {
    const base = createCatalogHttpMock();
    const actors = new Map([...FILM_CAST, ...SERIES_CAST, GUEST, EPISODE_ACTOR].map(actor => [actor.id, actor]));
    const outcomes = [];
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
                    return reply({...MOVIE, credits: {cast: FILM_CAST, crew: []}});
                }
                if (url.pathname === `/3/tv/${ID}`) {
                    return reply({...SERIES, seasons: [{season_number: 1, episode_count: 1}],
                        credits: {cast: [FILM_CAST[0]], crew: []},
                        aggregate_credits: {cast: [...SERIES_CAST].reverse(), crew: []}});
                }
                if (url.pathname === `/3/tv/${ID}/season/1`) {
                    return reply({season_number: 1, episodes: [EPISODE]});
                }
                if (url.pathname === `/3/tv/${ID}/season/1/episode/1`) {
                    return reply({...EPISODE, credits: {
                        cast: [EPISODE_ACTOR], guest_stars: [EPISODE_ACTOR, GUEST], crew: []
                    }});
                }
                if (new RegExp(`^/3/(movie|tv)/${ID}/(videos|recommendations|similar)$`).test(url.pathname)) {
                    return reply({results: []});
                }
                const person = /^\/3\/person\/(\d+)(?:\/(images|combined_credits))?$/.exec(url.pathname);
                const actor = person && actors.get(Number(person[1]));
                if (!actor) return base.dispatch(input);
                if (person[2] === "images") return reply({id: actor.id, profiles: []});
                if (person[2] === "combined_credits") return reply({id: actor.id, cast: [], crew: []});
                const isProfileRequest = url.searchParams.get("language") === "ru-RU";
                if (isProfileRequest && rejectPersonOnce === actor.id) {
                    rejectPersonOnce = null;
                    outcomes.push({id: actor.id, status: 503});
                    return reply({status_message: "Test outage"}, 503);
                }
                if (isProfileRequest) outcomes.push({id: actor.id, status: 200});
                return reply({id: actor.id, name: actor.name, adult: false, known_for_department: "Acting",
                    biography: `Биография: ${actor.name}`, combined_credits: {cast: [], crew: []}});
            }
        }
    });
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
    }, LOCAL_ORIGIN);
    const started = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(started.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

    const modal = page.locator("#kg-person-modal");
    return {
        outcomes, errors, modal,
        async openTitle(name, id, type) {
            await page.locator("[data-kg-search-open]:visible").first().click();
            const search = page.locator("#kg-global-search");
            await search.locator('input[type="search"]').fill(name);
            const result = search.locator("[data-kgs-item]").and(
                search.getByRole("button", {name: `Открыть ${type} ${name}`, exact: true})
            );
            await expect(result).toHaveCount(1, {timeout: 15000});
            await result.click();
            return page.locator(`dialog.kg-film-dialog[open] [data-selected-film="${id}"]`);
        },
        async openActor(button, id) {
            await button.click();
            await expect(modal).toBeVisible();
            await expect(modal).toHaveAttribute("data-person-id", String(id));
        },
        async closeActor(button) {
            await modal.locator("[data-kg-person-close]").click();
            await expect(modal).toHaveCount(0);
            await expect(button).toBeFocused();
        }
    };
}

function cast(card) {
    return card.locator('[data-film-part="cast"] [data-kg-person-role="Актёр"]');
}

async function exactActorIds(buttons, actors) {
    await expect.poll(() => buttons.evaluateAll(items =>
        items.map(item => Number(item.dataset.kgPersonId))
    )).toEqual(actors.map(actor => actor.id));
}

test("FT-05.08 Movie cast expands and the exact actor profile recovers on reopening", async ({page, context}) => {
    test.setTimeout(75000);
    const last = FILM_CAST.at(-1);
    const ui = await setup({page, context}, {rejectPersonOnce: last.id});
    const card = await ui.openTitle(MOVIE.title, ID, "фильм");
    const actors = cast(card);
    const toggle = card.locator("[data-kg-cast-toggle]");
    await exactActorIds(actors, FILM_CAST.slice(0, 10));
    await expect(card.getByText("12 актёров", {exact: true})).toBeVisible();
    await expect(toggle).toHaveText("Показать всех (12)");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await exactActorIds(actors, FILM_CAST);
    const opener = actors.filter({hasText: last.name});
    await expect(opener).toContainText(last.character);
    await expect(opener.locator(".kg-cast-avatar")).toHaveText("person");
    pass("Movie cast preserves exact order, roles and portrait fallback in both views");

    await ui.openActor(opener, last.id);
    await expect(ui.modal.locator("[data-kg-person-films]")).toContainText("Не удалось загрузить профиль");
    await ui.closeActor(opener);
    await ui.openActor(opener, last.id);
    await expect(ui.modal.locator("[data-kg-person-bio-preview]")).toHaveText(`Биография: ${last.name}`);
    expect(ui.outcomes.filter(item => item.id === last.id)).toEqual([
        {id: last.id, status: 503}, {id: last.id, status: 200}
    ]);
    await ui.closeActor(opener);
    pass("Reopening after a 503 loads the same actor profile and returns focus to the cast card");

    await toggle.focus();
    await page.keyboard.press("Enter");
    await exactActorIds(actors, FILM_CAST.slice(0, 10));
    await expect(toggle).toBeFocused();
    expect(ui.errors).toEqual([]);
    pass("Collapsing restores the original ten actors and keeps keyboard focus");
});

test("FT-05.08 Series and episode cast preserve roles and guest identity", async ({page, context}) => {
    test.setTimeout(75000);
    const ui = await setup({page, context});
    const card = await ui.openTitle(SERIES.name, TV_KEY, "сериал");
    const actors = cast(card);
    await exactActorIds(actors, SERIES_CAST);
    await expect(actors.first()).toContainText("Капитан");
    await expect(actors.first()).toContainText("7 эп.");
    await expect(actors.last()).toContainText("Геолог");
    await expect(actors.last()).toContainText("3 эп.");
    pass("Series displays ordered aggregate credits and episode counts");

    const opener = card.locator('[data-series-episode="1:1"]');
    await opener.click();
    const episode = page.locator("dialog.kg-episode-page[open]");
    const episodeActors = episode.locator('.kg-ep-person[data-kg-person-role="Актёр"]');
    await exactActorIds(episodeActors, [EPISODE_ACTOR, GUEST]);
    await expect(episodeActors.first()).toContainText(EPISODE_ACTOR.character);
    const guest = episodeActors.last();
    await expect(guest).toContainText(GUEST.character);
    pass("Episode shows episode actors and guests once each, without series cast leaking in");

    await ui.openActor(guest, GUEST.id);
    await expect(ui.modal.locator("[data-kg-person-bio-preview]")).toHaveText(`Биография: ${GUEST.name}`);
    await ui.closeActor(guest);
    await episode.locator("[data-ep-back]").click();
    await expect(episode).toHaveCount(0);
    await expect(opener).toBeFocused();
    await exactActorIds(actors, SERIES_CAST);
    expect(ui.errors).toEqual([]);
    pass("Guest opens the right profile and Back restores the episode row and series cast");
});
