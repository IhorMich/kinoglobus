"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992630;
const SERIES_ID = 1_000_000_000_000 + ID;
const QUERY = "Картографы";
const FILM_TITLE = QUERY + " — фильм";
const TV_PATH = `/3/tv/${ID}`;
const FILM_PATH = `/3/movie/${ID}`;
const SYNOPSIS = "Команда картографов исследует неизвестные острова. Старая карта приводит их к городу, которого нет в архивах. Каждый герой видит на карте свой путь и пытается понять, почему они пересеклись.";

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, values, searchCountries = []) {
    const base = createCatalogHttpMock();
    const requests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const tvHit = {
        id: ID, adult: false, media_type: "tv", name: QUERY, original_name: "The Cartographers",
        original_language: "en", overview: "", origin_country: searchCountries, first_air_date: ""
    };
    const movieHit = {
        id: ID, adult: false, media_type: "movie", title: FILM_TITLE, original_title: "A Cartographer Film",
        original_language: "en", overview: "Описание фильма с таким же номером TMDB.", release_date: "1985-01-01"
    };
    const series = {...tvHit, ...values};
    const movie = {...movieHit, genres: [{id: 18, name: "Драма"}]};
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                const fixture = body => ({
                    status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)
                });
                if (url.searchParams.get("query") === QUERY) {
                    const hits = {"/3/search/tv": [tvHit], "/3/search/movie": [movieHit], "/3/search/person": []};
                    if (Object.hasOwn(hits, url.pathname)) {
                        return fixture({page: 1, total_pages: 1, total_results: hits[url.pathname].length, results: hits[url.pathname]});
                    }
                }
                if (url.pathname === TV_PATH || url.pathname === FILM_PATH) {
                    requests.push({
                        path: url.pathname,
                        append: (url.searchParams.get("append_to_response") || "").split(",")
                    });
                    return fixture(url.pathname === TV_PATH ? series : movie);
                }
                if ([TV_PATH + "/videos", FILM_PATH + "/videos"].includes(url.pathname)) {
                    return fixture({id: ID, results: []});
                }
                if (url.pathname === TV_PATH + "/season/1") {
                    return fixture({id: 992631, season_number: 1, episodes: []});
                }
                return base.dispatch(input);
            }
        }
    });
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
    }, LOCAL_ORIGIN);

    const response = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator("[data-kg-search-open]:visible").first().click();

    const search = page.locator("#kg-global-search");
    await search.locator('input[type="search"]').fill(QUERY);
    const dialog = page.locator("dialog.kg-film-dialog[open]");
    const find = name => search.locator("[data-kgs-item]").and(search.getByRole("button", {name, exact: true}));
    async function open(name, id) {
        const opener = find(name);
        await expect(opener).toHaveCount(1, {timeout: 15000});
        await opener.click();
        const card = dialog.locator(`.kg-film-detail[data-selected-film="${id}"]`);
        await expect(card).toBeVisible();
        return card;
    }
    return {
        async openSeries() {
            const card = await open("Открыть сериал " + QUERY, SERIES_ID);
            await expect(card).toHaveClass(/kg-series-detail/);
            await expect(card.locator("[data-series-trailer]")).toHaveText("Трейлер не найден");
            return card;
        },
        openMovie: () => open("Открыть фильм " + FILM_TITLE, ID),
        async back() {
            await dialog.locator("[data-kg-film-back]").click();
            await expect(dialog).toHaveCount(0);
            await expect(search).toBeVisible();
        },
        requests, errors
    };
}

function meta(card) {
    return card.locator(".kg-sd-meta");
}

function countries(card) {
    return meta(card).locator("[data-kg-film-country]");
}

async function expectCountries(page, card, codes) {
    const labels = await page.evaluate(regionCodes => {
        const names = new Intl.DisplayNames([document.documentElement.lang], {type: "region"});
        return regionCodes.map(code => names.of(code));
    }, codes);
    const buttons = countries(card);
    await expect(buttons).toHaveText(labels);
    await expect.poll(() => buttons.evaluateAll(items =>
        items.map(item => item.dataset.kgFilmCountry)
    )).toEqual(codes);
}

test("FT-05.03.1 Ongoing series metadata and expandable synopsis stay separate from a movie sharing its TMDB ID", async ({page, context}) => {
    const ui = await setup({page, context}, {
        first_air_date: "2020-03-04", last_air_date: "2024-06-07", in_production: true, status: "Returning Series",
        origin_country: ["GB"],
        production_countries: ["US", "CA", "US"].map(iso_3166_1 => ({iso_3166_1})),
        number_of_seasons: 3, number_of_episodes: 12, seasons: [{season_number: 1, episode_count: 4}],
        vote_average: 8.4, vote_count: 240,
        genres: [{id: 18, name: "Драма"}, {id: 9648, name: "Детектив"}],
        content_ratings: {results: [{iso_3166_1: "US", rating: "TV-14"}, {iso_3166_1: "RU", rating: "16+"}]},
        overview: SYNOPSIS, backdrop_path: "/ft0503-backdrop.jpg", poster_path: "/ft0503-poster.jpg"
    });
    const card = await ui.openSeries();
    await expect(card.locator("[data-kg-film-title]")).toHaveText(QUERY);
    await expect(card.locator(".kg-sd-original")).toHaveText("The Cartographers");
    await expect(meta(card).locator("span")).toHaveText("Сериал");
    await expect(meta(card).locator("small")).toContainText("2020–…");
    await expect(meta(card).locator("small")).toContainText("3 сезона");
    await expectCountries(page, card, ["US", "CA"]);
    await expect(card.locator(".kg-sd-badges > span")).toHaveText(["8,4 TMDB", "16+"]);
    await expect(card.locator(".kg-sd-hero > img")).toHaveAttribute("src", "https://image.tmdb.org/t/p/w780/ft0503-backdrop.jpg");
    await expect(card.locator(".kg-sd-genres")).toHaveText("Драма · Детектив");
    const detail = ui.requests.find(request => request.path === TV_PATH);
    expect(detail.append).toEqual(expect.arrayContaining(["content_ratings", "credits", "aggregate_credits", "translations"]));
    expect(detail.append).not.toContain("release_dates");
    expect(ui.requests.filter(request => request.path === FILM_PATH)).toHaveLength(0);
    pass("TV endpoint hydrates exact title, dates, status, countries, season count, ratings, art and genres");

    const synopsis = card.locator("[data-kg-film-description] > p").first();
    const toggle = card.locator("[data-series-expand]");
    await expect(synopsis).toHaveText(SYNOPSIS);
    await expect(synopsis).toHaveClass("is-clamped");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveText("Свернуть");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(synopsis).not.toHaveClass(/is-clamped/);
    await expect(synopsis).toHaveText(SYNOPSIS);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(synopsis).toHaveClass("is-clamped");
    pass("Synopsis expands and collapses with the same full text and matching accessibility state");

    await ui.back();
    const film = await ui.openMovie();
    await expect(film).not.toHaveClass(/kg-series-detail/);
    await expect(film.locator("[data-kg-film-title]")).toHaveText(FILM_TITLE);
    await expect(film.locator("[data-kg-film-description] > p")).toHaveText("Описание фильма с таким же номером TMDB.");
    expect(ui.requests.filter(request => request.path === FILM_PATH).length).toBeGreaterThan(0);
    await ui.back();
    const reopened = await ui.openSeries();
    await expect(reopened.locator("[data-kg-film-title]")).toHaveText(QUERY);
    await expect(reopened.locator("[data-kg-film-description] > p").first()).toHaveText(SYNOPSIS);
    expect(ui.errors).toEqual([]);
    pass("A movie with the same numeric TMDB ID and reopening the series keep both identities and descriptions isolated");
});

test("FT-05.03.1 Ended series falls back to unique countries of origin from full TV details", async ({page, context}) => {
    const ui = await setup({page, context}, {
        first_air_date: "2017-01-02", last_air_date: "2019-04-05", in_production: false, status: "Ended",
        production_countries: [], origin_country: ["JP", "JP", "KR"], number_of_seasons: 2,
        content_ratings: {results: [{iso_3166_1: "US", rating: "TV-PG"}]}
    });
    const card = await ui.openSeries();
    await expect(meta(card).locator("span")).toHaveText("Завершён");
    await expect(meta(card).locator("small")).toContainText("2017–2019");
    await expect(meta(card).locator("small")).toContainText("2 сезона");
    await expect(card.locator(".kg-sd-badges > span")).toHaveText(["TV-PG"]);
    await expectCountries(page, card, ["JP", "KR"]);
    expect(ui.errors).toEqual([]);
    pass("Ended dates and TV-PG are shown, with deduplicated countries of origin as a fallback");
});

test("FT-05.03.1 Sparse ongoing series does not invent a date range, countries or ratings", async ({page, context}) => {
    const ui = await setup({page, context}, {
        status: "In Production", in_production: true, first_air_date: "", last_air_date: "",
        vote_average: 0, content_ratings: {results: []}
    });
    const card = await ui.openSeries();
    await expect(card.locator("[data-kg-film-title]")).toHaveText(QUERY);
    await expect(card.locator(".kg-sd-badges > span")).toHaveCount(0);
    await expect(countries(card)).toHaveCount(0);
    await expect(card.locator("[data-kg-film-description] > p").first()).toHaveText("Описание пока недоступно.");
    await expect(card.locator("[data-series-trailer]")).toBeDisabled();
    await expect(meta(card).locator("small")).toHaveText("");
    expect(ui.errors).toEqual([]);
    pass("Sparse metadata does not show invented dates, countries, ratings or available trailer");
});

test("FT-05.03.1 An incomplete TV detail response preserves the country from search", async ({page, context}) => {
    const ui = await setup({page, context}, {
        status: "Ended", first_air_date: "2022-01-01", last_air_date: "2022-12-10",
        production_countries: [], origin_country: undefined
    }, ["FR"]);
    const card = await ui.openSeries();
    await expect(meta(card).locator("small")).toContainText("2022");
    await expect(meta(card).locator("small")).not.toContainText("2022–2022");
    await expectCountries(page, card, ["FR"]);
    expect(ui.errors).toEqual([]);
    pass("An empty details payload does not erase the country from search results");
});
