"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

test.use({timezoneId: "America/Los_Angeles"});

const date = "2024-01-02";
const movie = {
    id: 986521, title: "Movie Format Fixture", original_title: "Movie Format Fixture",
    adult: false, media_type: "movie", release_date: date, vote_average: 8.4, vote_count: 1250
};
const series = {
    id: 986522, name: "Series Format Fixture", original_name: "Series Format Fixture",
    adult: false, media_type: "tv", first_air_date: date, vote_average: 8.4, vote_count: 950,
    number_of_seasons: 21, number_of_episodes: 21, seasons: [{season_number: 1, episode_count: 2}]
};
const expected = {
    ru: {rating: "8,4 TMDB", votes: "(1,3 тыс.)", seasons: "21 сезон", episodes: "21 серия", globe: "★ 8,4 · 21 оценка"},
    en: {rating: "8.4 TMDB", votes: "(1.3K)", seasons: "21 seasons", episodes: "21 episodes", globe: "★ 8.4 · 21 votes"}
};

const reply = data => ({status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(data)});

async function boot(page, context, locale) {
    const base = createCatalogHttpMock();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const {pathname, searchParams} = new URL(input.url);
        if (pathname.startsWith("/3/search/") && [movie.title, series.name].includes(searchParams.get("query"))) {
            const results = pathname === "/3/search/movie" && searchParams.get("query") === movie.title ? [movie]
                : pathname === "/3/search/tv" && searchParams.get("query") === series.name ? [series] : [];
            return reply({page: 1, total_pages: 1, total_results: results.length, results});
        }
        if (pathname === `/3/movie/${movie.id}`) return reply({...movie, runtime: 92, credits: {cast: [], crew: []}});
        if (pathname === `/3/tv/${series.id}`) return reply({...series, credits: {cast: [], crew: []}});
        if (pathname === `/3/tv/${series.id}/season/1`) return reply({
            id: 986523, season_number: 1,
            episodes: [
                {id: 986524, season_number: 1, episode_number: 1, name: "First episode", air_date: date},
                {id: 986525, season_number: 1, episode_number: 2, name: "Second episode", air_date: "2024-02-31"}
            ]
        });
        return base.dispatch(input);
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

    const dialog = page.locator("dialog.kg-film-dialog[open]");
    async function openTitle(title) {
        const search = page.locator("#kg-global-search");
        if (!(await search.isVisible())) await page.locator("[data-kg-search-open]:visible").first().click();
        await search.locator('input[type="search"]').fill(title);
        await search.locator("[data-kgs-item]").filter({hasText: title}).click();
        await expect(dialog.locator("[data-kg-film-title]")).toHaveText(title);
    }

    return {errors, dialog, openTitle, close: () => dialog.locator("[data-kg-film-back]").click()};
}

for (const [locale, text] of Object.entries(expected)) {
    test(`Title ratings, counts and dates follow the ${locale} interface locale`, async ({page, context}) => {
        const {dialog, openTitle, close, errors} = await boot(page, context, locale);
        const dateText = new Intl.DateTimeFormat(locale, {
            day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
        }).format(new Date(date + "T00:00:00Z"));

        await openTitle(movie.title);
        const badge = dialog.locator("[data-kg-film-rating]");
        await expect.soft(badge).toContainText(text.rating, {timeout: 2000});
        await expect.soft(badge).toContainText(text.votes, {timeout: 2000});
        await expect(dialog.locator("[data-film-part=facts]").getByText(dateText, {exact: true})).toBeVisible();
        await close();

        await openTitle(series.name);
        await expect.soft(dialog.locator(".kg-sd-badges > span").first()).toHaveText(text.rating, {timeout: 2000});
        await expect.soft(dialog.locator(".kg-sd-meta small")).toContainText(text.seasons, {timeout: 2000});
        await expect.soft(dialog.locator(".kg-sd-section-heading")).toContainText(text.episodes, {timeout: 2000});
        const episodeDates = dialog.locator(".kg-sd-episode time");
        await expect(episodeDates.first()).toHaveText(dateText);
        await expect(episodeDates.last()).toHaveText(locale === "en" ? "Date to be announced" : "Дата пока неизвестна");

        expect.soft(await page.evaluate(() => {
            paintRating(21, 8.4);
            return document.getElementById("rating").textContent;
        })).toBe(text.globe);

        const counts = [1,2,4,5,11,12,14,21,22,25,101];

        const words = locale === "ru"
            ? ["оценка","оценки","оценки","оценок","оценок",
               "оценок","оценок","оценка","оценки","оценок","оценка"]
            : counts.map(n=>n===1?"vote":"votes");

        const actual = await page.evaluate(counts=>{
            return counts.map(count=>{
                paintRating(count,8.4);
                return document.getElementById("rating").textContent;
            });
        },counts);

        const rating = locale === "ru" ? "8,4" : "8.4";

        expect(actual).toEqual(
            counts.map((count,i)=>
                `★ ${rating} · ${count} ${words[i]}`
            )
        );

        expect(await page.evaluate(()=>{
            paintRating(0,0);
            return document.getElementById("rating").textContent;
        })).toBe(locale==="ru"?"Нет оценки":"No rating");

        console.log("PLURAL_BOUNDARIES_PASS:",
            JSON.stringify({locale,counts:counts.length}));

        console.log("NO_RATING_PASS:",locale);

        expect(errors).toEqual([]);
    });
}
