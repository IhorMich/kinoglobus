"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const QUERY = "Le signal du port";
const TITLES = {"en-US": "Harbor Signal", "ru-RU": "Сигнал гавани"};

const COPY = {
    ru: {
        settings: "Настройки", home: "Новинки в качестве", movieCollections: "Тематические коллекции",
        tvTab: "Сериалы", tvHome: "Топ лучших сериалов", tvCollections: "Тематические коллекции сериалов",
        journey: "Путешествие", atlas: "Атлас кинолокаций", oscars: "Оскар 2007",
        hall: "Зал славы", movieMood: "Кино под твоё настроение", tvMood: "Сериалы под твоё настроение",
        history: "История просмотров", bookmarks: "Закладки", favorites: "Любимые",
        search: "Результаты поиска", closeSearch: "Закрыть поиск",
        openFilm: title => `Открыть фильм ${title}`
    },
    en: {
        settings: "Settings", home: "New digital releases", movieCollections: "Themed collections",
        tvTab: "TV series", tvHome: "Top TV series", tvCollections: "Themed series collections",
        journey: "Journey", atlas: "Film location atlas", oscars: "Oscars 2007",
        hall: "Hall of Fame", movieMood: "Films for your mood", tvMood: "Series for your mood",
        history: "Viewing history", bookmarks: "Bookmarks", favorites: "Favorites",
        search: "Search results", closeSearch: "Close search",
        openFilm: title => `Open film: ${title}`
    }
};

async function waitForLocale(page, locale) {
    await expect(page.locator("#kg-mode-films")).toBeAttached();
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
}

async function switchTo(page, from, to, filmPreference) {
    const opener = page.locator('[data-path="nastrojki"]').filter({visible: true});
    await expect(opener).toHaveAccessibleName(COPY[from].settings);
    await opener.click();
    const settings = page.locator("#settings[open]");
    await expect(settings.locator("#kgs-film-language")).toHaveValue(filmPreference);
    const selector = settings.locator("#kgs-language");
    await expect(selector).toHaveValue(from);
    await Promise.all([page.waitForEvent("domcontentloaded"), selector.selectOption(to)]);
    await waitForLocale(page, to);
}

for (const filmPreference of ["auto", "ru", "en", "original"]) {
    test(`FT-09.04.9 Language switches across sections with media preference ${filmPreference}`, async ({page, context}) => {
        test.setTimeout(120000);
        const errors = [];
        const searchLocales = [];
        page.on("pageerror", error => errors.push(error.message));
        const catalog = createCatalogHttpMock();
        await installHttpMock(context, {mock: {
            async dispatch(input) {
                const {pathname, searchParams} = new URL(input.url);
                if (pathname !== "/3/search/movie" || searchParams.get("query") !== QUERY) {
                    return catalog.dispatch(input);
                }

                const language = searchParams.get("language");
                searchLocales.push(language);
                return {
                    status: 200,
                    headers: {"content-type": "application/json", "cache-control": "no-store"},
                    body: JSON.stringify({
                        page: 1, total_pages: 1, total_results: 1,
                        results: [{id: 994810, title: TITLES[language], original_title: QUERY, original_language: "fr",
                            release_date: "2024-06-05", vote_average: 8.4, adult: false, genre_ids: [18]}]
                    })
                };
            }
        }});
        await page.emulateMedia({reducedMotion: "reduce"});
        await page.addInitScript(({origin, film}) => {
            if (location.origin !== origin) return;
            if (!sessionStorage.getItem("ft09049-seeded")) {
                localStorage.setItem("kgFilmLanguage", JSON.stringify(film));
                sessionStorage.setItem("ft09049-seeded", "1");
            }
            localStorage.setItem("kgGlobeQuality", "economy");
            localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        }, {origin: LOCAL_ORIGIN, film: filmPreference});

        const nav = page.locator("body > nav.kg-bottom-nav");
        const movieTab = page.locator("#kg-mode-films");
        const tvTab = page.locator("#kg-mode-series");

        async function checkSections(locale) {
            const labels = COPY[locale];
            const mediaLanguage = filmPreference === "auto" ? locale : filmPreference;
            const mediaLocale = mediaLanguage === "en" ? "en-US" : "ru-RU";
            const title = mediaLanguage === "original" ? QUERY : TITLES[mediaLocale];
            await movieTab.click();
            await expect(page.locator("#view-films").getByRole("heading", {name: labels.home, exact: true})).toBeVisible();

            await nav.locator('[data-view="journey"]').click();
            const journey = page.locator("#journey");
            const journeyNav = journey.locator(".kg-dialog-bottom-nav");
            await expect(journeyNav.locator('[data-view="journey"]')).toHaveAccessibleName(labels.journey);
            await expect(journey.getByRole("heading", {name: labels.atlas, exact: false}).first()).toBeVisible();

            await journeyNav.locator('[data-view="hall"]').click();
            const hall = page.locator("#kg-hall-of-fame");
            await expect(hall.locator("#kg-hof-title")).toHaveText(labels.hall);
            await hall.locator('.kg-dialog-bottom-nav [data-view="collections"]').click();
            await expect(page.locator("#view-collections").getByRole("heading", {
                name: labels.movieCollections, exact: true
            })).toBeVisible();
            await page.locator('[data-collection-route="mood"]:visible').click();
            const mood = page.locator("#view-mood");
            await expect(mood.getByRole("heading", {name: labels.movieMood, exact: true})).toBeVisible();
            await page.locator('[data-collection-route="oscar"]:visible').click();
            await expect(page.locator("#view-oscar").getByText(labels.oscars, {exact: true}).first()).toBeVisible();

            await nav.locator('[data-view="home"]').click();
            await expect(tvTab).toHaveAccessibleName(labels.tvTab);
            await tvTab.click();
            await expect(tvTab).toHaveAttribute("aria-selected", "true");
            await expect(page.locator("#kg-series-hub").getByRole("heading", {
                name: labels.tvHome, exact: true
            })).toBeVisible();
            await nav.locator('[data-view="collections"]').click();
            await expect(page.locator("#view-series-collections").getByRole("heading", {
                name: labels.tvCollections, exact: true
            })).toBeVisible();

            await page.locator('[data-collection-route="series-mood"]:visible').click();
            await expect(mood.getByRole("heading", {name: labels.tvMood, exact: true})).toBeVisible();

            const offset = searchLocales.length;
            await page.locator("[data-kg-search-open]:visible").first().click();
            const search = page.locator("#kg-global-search");
            await search.locator('input[type="search"]').fill(QUERY);
            await expect(search.getByRole("heading", {name: labels.search, exact: true})).toBeVisible();
            const result = search.getByRole("button", {name: labels.openFilm(title), exact: true});
            await expect(result.locator(".kgs-result-title")).toHaveText(title);
            await expect(result.locator(".kgs-rating")).toContainText(locale === "en" ? "★ 8.4" : "★ 8,4");
            expect(searchLocales.slice(offset)).toEqual([mediaLocale]);
            await search.getByRole("button", {name: labels.closeSearch, exact: true}).click();
            await expect(search).toBeHidden();
            console.log(`PASS: ${locale} navigation, collections, Vibe, Oscars, Hall, Journey and search with TMDB ${mediaLocale}`);
        }

        expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
        await waitForLocale(page, "ru");
        await checkSections("ru");
        await switchTo(page, "ru", "en", filmPreference);
        await checkSections("en");
        expect((await page.reload({waitUntil: "domcontentloaded"})).status()).toBe(200);
        await waitForLocale(page, "en");
        await switchTo(page, "en", "ru", filmPreference);
        await checkSections("ru");
        expect(errors).toEqual([]);
    });
}

test("FT-09.04.9 Viewing history, bookmarks and favorites survive both language changes", async ({page, context}) => {
    test.setTimeout(120000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context);
    await page.emulateMedia({reducedMotion: "reduce"});

    const watched = {id: 994821, title: "Тихая бухта", adult: false, watchedAt: "2025-01-15", runtime: 92};
    const bookmarked = {id: 994822, title: "Последний причал", adult: false};
    const favorite = {id: 994823, title: "Маяк на скале", adult: false, media_type: "movie"};
    const saved = {
        watched: [watched],
        seen: [watched.id],
        kgBookmarks: [bookmarked.id],
        kgBookmarkFilms: {[bookmarked.id]: bookmarked},
        "kgFavorites.v1": {[favorite.id]: favorite}
    };
    await page.addInitScript(({origin, entries}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgGlobeQuality", "economy");
        if (sessionStorage.getItem("ft09049-library-seeded")) return;
        for (const [key, value] of Object.entries(entries)) {
            localStorage.setItem(key, JSON.stringify(value));
        }
        sessionStorage.setItem("ft09049-library-seeded", "1");
    }, {origin: LOCAL_ORIGIN, entries: saved});

    async function checkLibrary(locale) {
        const labels = COPY[locale];
        expect(await page.evaluate(keys => Object.fromEntries(
            keys.map(key => [key, JSON.parse(localStorage.getItem(key))])
        ), Object.keys(saved))).toEqual(saved);

        await page.evaluate(() => window.KGStartDemoSession("", "MOVEN Language Switch"));
        const profile = page.locator("#kg-profile[open]");
        await expect(profile.getByText("MOVEN Language Switch", {exact: true})).toBeVisible();

        for (const [action, film, back] of [
            ["favorites", favorite, "[data-favorites-back]"],
            ["bookmarks", bookmarked, "[data-bp-back]"],
            ["history", watched, "[data-vh-close]"]
        ]) {
            await profile.locator(`[data-profile-action="${action}"]`).click();
            const section = page.getByRole("dialog", {name: labels[action], exact: true});
            await expect(section.getByText(film.title, {exact: true})).toBeVisible();
            await section.locator(back).click();
            await expect(section).toBeHidden();
        }
        await profile.locator("[data-profile-back]").click();
        await expect(profile).toHaveCount(0);
        console.log(`PASS: ${locale} viewing history, bookmarks and favorites preserve all three saved titles`);
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await waitForLocale(page, "ru");
    await checkLibrary("ru");
    await switchTo(page, "ru", "en", "auto");
    await checkLibrary("en");
    await switchTo(page, "en", "ru", "auto");
    await checkLibrary("ru");
    expect(errors).toEqual([]);
});
