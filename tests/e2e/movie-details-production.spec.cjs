"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 910001;
const TITLE = "Итальянский фронтир";
const TRAILER = {key: "ft0502-production", name: "Официальный трейлер", type: "Trailer", site: "YouTube", official: true, iso_639_1: "ru"};
const EMPTY_FACTS = {
    production_companies: [], credits: {crew: [], cast: []},
    release_date: "", original_language: "", budget: 0, revenue: undefined
};

function releases(country, ...certifications) {
    return {iso_3166_1: country, release_dates: certifications.map(certification => ({certification}))};
}

function credit(id, name, job) {
    return {id, name, job};
}

function pass(message) {
    console.log("PASS:", message);
}

async function openMovie({page, context}, details, language = "ru") {
    const base = createCatalogHttpMock();
    const detailRequests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                const response = await base.dispatch(input);
                const append = (url.searchParams.get("append_to_response") || "").split(",");
                if (url.pathname === `/3/movie/${ID}` && response.status === 200 && append.includes("release_dates")) {
                    detailRequests.push({language: url.searchParams.get("language"), append});
                    const body = typeof response.body === "string" ? JSON.parse(response.body) : response.body;
                    return {...response, body: JSON.stringify({...body, ...details})};
                }
                if (url.pathname === `/3/movie/${ID}/videos`) {
                    return {...response, status: 200, body: JSON.stringify({id: ID, results: [TRAILER]})};
                }
                return response;
            }
        }
    });
    await page.route(/^https:\/\/www\.youtube-nocookie\.com\/embed\/ft0502-production\?/, route =>
        route.fulfill({contentType: "text/html", body: "<title>Mock player</title>"})
    );
    await page.addInitScript(({origin, language}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(language));
        localStorage.setItem("kgFilmLanguage", JSON.stringify("ru"));
    }, {origin: LOCAL_ORIGIN, language});

    const response = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(response.status()).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator("[data-kg-search-open]:visible").first().click();

    const search = page.locator("#kg-global-search");
    await search.locator('input[type="search"]').fill(TITLE);
    const name = language === "en" ? "Open film: " + TITLE : "Открыть фильм " + TITLE;
    const opener = search.locator("[data-kgs-item]").and(search.getByRole("button", {name, exact: true}));
    await expect(opener).toHaveCount(1, {timeout: 15000});
    await opener.click();

    const card = page.locator(`dialog.kg-film-dialog[open] [data-selected-film="${ID}"]`);
    const facts = card.locator('[data-film-part="facts"]');
    await expect(facts).toBeVisible();
    const trailer = card.locator("[data-kg-film-trailer]");
    await expect(trailer).toHaveAttribute("data-video-key", TRAILER.key);
    expect(detailRequests).toHaveLength(1);
    expect(detailRequests[0].language).toBe("ru-RU");
    expect(detailRequests[0].append).toEqual(expect.arrayContaining(["credits", "release_dates"]));
    return {
        card, facts, trailer, errors,
        badge: trailer.locator("[data-kg-film-preview] > span"),
        fact: label => facts.getByText(label, {exact: true}).locator("..")
    };
}

async function expectFact(ui, label, expected) {
    await expect.poll(() => ui.fact(label).evaluate(row =>
        Array.from(row.childNodes).slice(1).map(node => node.textContent).join("").trim().replace(/\s+/g, " ")
    )).toEqual(expected);
}

test("FT-05.02.3 Exact production facts, credits and preferred RU age rating", async ({page, context}) => {
    const director = credit(920111, "Анна <Режиссёр>", "Director");
    const producer = credit(920121, "Первый продюсер", "Executive Producer");
    const producers = [
        producer,
        ...Array.from({length: 8}, (_, i) => credit(920122 + i, `Продюсер ${i + 2}`, "Producer"))
    ];
    const ui = await openMovie({page, context}, {
        release_date: "1973-06-07", original_language: "it", budget: 1250000, revenue: 8600000,
        production_companies: [{name: ""}, ...["Студия A", "Студия B", "Студия C", "Студия D"].map(name => ({name}))],
        credits: {cast: [], crew: [
            director, director, credit(920112, "Второй режиссёр", "Director"),
            credit(920131, "Мария Сценарий", "Screenplay"),
            credit(920131, "Мария Сценарий", "Writer"),
            credit(920132, "Автор B", "Writer"), credit(920133, "Автор C", "Writer"),
            credit(920134, "Автор D", "Writer"), producer, ...producers
        ]},
        release_dates: {results: [releases("DE", "12"), releases("US", "PG-13"), releases("RU", "", " 16+ ", "18+")]}
    });
    await expect(ui.facts.getByText("Факты производства", {exact: true})).toBeVisible();
    await expectFact(ui, "Выход", "7 июня 1973 г.");
    await expectFact(ui, "Язык оригинала", expect.stringMatching(/^итальянский$/iu));
    await expectFact(ui, "Бюджет", "1 250 000 $");
    await expectFact(ui, "Мировые сборы", "8 600 000 $");
    await expectFact(ui, "Сценарий", "Мария Сценарий, Автор B, Автор C");
    await expectFact(ui, "Студии", "Студия A, Студия B, Студия C");
    pass("Exact production values, Russian date, original language, USD figures, writer and studio limits");

    const directors = ui.fact("Режиссёр").locator("[data-kg-person-id]");
    await expect(directors).toHaveText([director.name, "Второй режиссёр"]);
    await expect(directors.first()).toHaveAttribute("data-kg-person-id", String(director.id));
    const producerLinks = ui.card.locator('[data-film-part="producers"] [data-kg-person-id]');
    await expect(producerLinks).toHaveText(producers.slice(0, 8).map(person => person.name));
    await expect(producerLinks.first()).toHaveAttribute("data-kg-person-role", "Исполнительный продюсер");
    pass("Director and producer identities, roles, deduplication and display limits");

    await expect(ui.badge).toHaveText("16+");
    await expect(ui.badge).toBeVisible();
    await ui.trailer.locator('[data-trailer-action="play"]').click();
    await expect(ui.trailer.locator("iframe")).toBeVisible();
    await expect(ui.badge).toBeHidden();
    const close = ui.card.locator('[data-trailer-action="close"]');
    await close.evaluate(button => button.scrollIntoView({block: "center", behavior: "instant"}));
    await close.click({trial: true});
    await close.click();
    await expect(ui.trailer.locator("iframe")).toHaveCount(0);
    await expect(ui.badge).toBeVisible();
    await expect(ui.badge).toHaveText("16+");
    expect(ui.errors).toEqual([]);
    pass("RU age rating ignores blank entries, wins over alternatives and returns after closing the trailer");
});

test("FT-05.02.3 Missing production values and US age-rating fallback in English", async ({page, context}) => {
    const ui = await openMovie({page, context}, {
        ...EMPTY_FACTS,
        release_dates: {results: [releases("DE", "12"), releases("RU", "  "), releases("US", "PG-13")]}
    }, "en");
    await expect(ui.facts.getByText("Production facts", {exact: true})).toBeVisible();
    await expectFact(ui, "Director", "—");
    await expectFact(ui, "Release date", "—");
    await expectFact(ui, "Budget", "No data");
    await expectFact(ui, "Worldwide box office", "No data");
    await expect(ui.facts.getByText(/^(Original language|Screenplay|Studios)$/)).toHaveCount(0);
    await expect(ui.card.locator('[data-film-part="producers"]')).toBeHidden();
    await expect(ui.badge).toBeVisible();
    await expect(ui.badge).toHaveText("PG-13");
    expect(ui.errors).toEqual([]);
    pass("English fallbacks for missing production data and US certification when RU is blank");
});

for (const {title, rows, expected} of [
    {title: "First available rating outside RU and US", rows: [releases("RU"), releases("US", ""), releases("DE", ""), releases("GB", " 15 "), releases("FR", "12")], expected: "15"},
    {title: "Missing age-rating block", rows: undefined, expected: null}
]) {
    test("FT-05.02.3 " + title, async ({page, context}) => {
        const ui = await openMovie({page, context}, {...EMPTY_FACTS, release_dates: rows && {results: rows}});
        if (expected) {
            await expect(ui.badge).toBeVisible();
            await expect(ui.badge).toHaveText(expected);
        } else {
            await expect(ui.badge).toHaveCount(0);
        }
        expect(ui.errors).toEqual([]);
        pass(title);
    });
}

test("FT-05.02.3 An impossible release date uses the visible fallback", async ({page, context}) => {
    const ui = await openMovie({page, context}, {...EMPTY_FACTS, release_date: "2024-02-31"});
    await expectFact(ui, "Выход", "—");
    await expectFact(ui, "Бюджет", "Нет данных");
    expect(ui.errors).toEqual([]);
    pass("An impossible date cannot be rendered as a different calendar day");
});
