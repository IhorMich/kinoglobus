"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const MOVIE = {id: 992810, title: "Lighthouse Film", media_type: "movie", runtime: 92, director: "Ana Reed"};
const SERIES = {id: 1000000992810, title: "Lighthouse Series", media_type: "tv", number_of_seasons: 2, director: "Jo Reed"};

const copy = {
    ru: {
        heading: "Любимые", empty: "Пока нет любимых", emptyPeople: "Пока нет любимых персон",
        emptySection: "В этом разделе пока пусто", categories: ["Все", "Фильмы", "Сериалы", "Персоны"],
        drama: "Драма", minutes: "92 мин", seasons: "Сезонов: 2", sort: "Сортировка", sortOptions: ["По дате добавления", "По рейтингу", "По названию"],
        watch: "Смотреть", remove: "Убрать из любимых",
        list: "Список", grid: "Плитки"
    },
    en: {
        heading: "Favorites", empty: "No favorites yet", emptyPeople: "No favorite people yet",
        emptySection: "Nothing in this section yet", categories: ["All", "Films", "TV series", "People"],
        drama: "Drama", minutes: "92 min", seasons: "Seasons: 2", sort: "Sort", sortOptions: ["Date added", "Rating", "Title"],
        watch: "Watch", remove: "Remove from favorites",
        list: "List", grid: "Grid"
    }
};

async function assertEnglishUI(root) {
    const candidates = await root.evaluate(element => {
        const labels = [...element.querySelectorAll("[aria-label],[alt],[title],option")].filter(
            node => node.tagName === "OPTION" || (node.getClientRects().length && !node.closest('[aria-hidden="true"]'))
        );
        return [element.innerText, ...labels.flatMap(node => node.tagName === "OPTION"
            ? [node.textContent] : ["aria-label", "alt", "title"].map(name => node.getAttribute(name)))].filter(
            value => value && /[А-Яа-яЁё]/.test(value)
        );
    });
    expect(candidates).toEqual([]);
}

for (const [locale, text] of Object.entries(copy)) {
    test(`Favorites localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await installHttpMock(context);
        await page.addInitScript(({origin, locale}) => {
            if (location.origin !== origin) return;
            localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
            localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
            localStorage.setItem("kgGlobeQuality", "economy");
        }, {origin: LOCAL_ORIGIN, locale});

        const response = await page.goto("/", {waitUntil: "domcontentloaded"});
        expect(response.status()).toBe(200);
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await page.evaluate(() => window.KGStartDemoSession("", "MOVEN Localization"));

        const profile = page.locator("#kg-profile[open]");
        const open = profile.locator('[data-profile-action="favorites"]');
        const favorites = page.locator("#kg-favorites[open]");
        const filter = key => favorites.locator(`[data-favorites-filter="${key}"]`);
        const rows = favorites.locator(".kg-favorites-row");
        async function expectCategoryCounts(counts) {
            for (const [i, key] of ["all", "films", "series", "people"].entries()) {
                await expect(filter(key)).toHaveAccessibleName(text.categories[i] + " " + counts[i]);
            }
        }
        await open.click();
        await expect(favorites).toHaveAccessibleName(text.heading);
        await expectCategoryCounts([0, 0, 0, 0]);
        await expect(favorites.getByRole("heading", {name: text.empty, exact: true})).toBeVisible();
        await expect(favorites.locator("[data-favorites-random]")).toBeDisabled();
        if (locale === "en") await assertEnglishUI(favorites);
        await filter("people").click();
        await expect(favorites.getByRole("heading", {name: text.emptyPeople, exact: true})).toBeVisible();
        if (locale === "en") await assertEnglishUI(favorites);
        await favorites.locator("[data-favorites-back]").click();
        await expect(favorites).toHaveCount(0);
        console.log("PASS: Localized categories and both empty library states");

        const records = [MOVIE, SERIES].map(item => ({...item, adult: false, genres: ["Драма"],
            backdrop_path: "/fixture-library.jpg", overview: "Controlled library synopsis."}));
        await page.evaluate(items => localStorage.setItem("kgFavorites.v1",
            JSON.stringify(Object.fromEntries(items.map(item => [item.id, item])))), records);
        await open.click();
        await expect(rows).toHaveCount(2);
        await expectCategoryCounts([2, 1, 1, 0]);
        await expect(favorites.getByRole("button", {name: text.list, exact: true})).toBeVisible();
        await favorites.getByRole("button", {name: text.grid, exact: true}).click();
        await expect(favorites.locator(".kg-favorites-list")).toHaveAttribute("data-layout", "grid");
        await favorites.getByRole("button", {name: text.list, exact: true}).click();
        await expect(favorites.locator(".kg-favorites-list")).toHaveAttribute("data-layout", "list");
        const sort = favorites.getByRole("combobox", {name: text.sort, exact: true});
        await expect(sort.getByRole("option")).toHaveText(text.sortOptions);
        await sort.selectOption({label: text.sortOptions[2]});

        await filter("series").click();
        await expect(rows).toHaveCount(1);
        await expect(rows.getByRole("button", {name: SERIES.title, exact: true})).toBeVisible();
        await expect(rows.getByText(text.seasons, {exact: true})).toBeVisible();
        await expect(rows.getByRole("button", {name: text.watch, exact: true})).toBeVisible();
        await expect(favorites.getByRole("button", {name: text.drama, exact: true})).toBeVisible();
        if (locale === "en") await assertEnglishUI(favorites);
        await filter("films").click();
        await expect(rows).toHaveCount(1);
        await expect(rows.getByRole("button", {name: MOVIE.title, exact: true})).toBeVisible();
        await expect(rows.getByText(text.minutes, {exact: true})).toBeVisible();
        await expect(rows.getByRole("button", {name: text.watch, exact: true})).toBeVisible();
        if (locale === "en") await assertEnglishUI(favorites);

        await rows.getByRole("button", {name: text.remove, exact: true}).click();
        await expect(favorites.getByRole("heading", {name: text.emptySection, exact: true})).toBeVisible();
        await expect(favorites.locator("[data-favorites-movies]")).toHaveText("0");
        await expect(favorites.locator("[data-favorites-series]")).toHaveText("1");
        await filter("series").click();
        await expect(rows.getByRole("button", {name: SERIES.title, exact: true})).toBeVisible();
        expect(errors).toEqual([]);
        console.log("PASS: Localized saved film and series, counters, layout, sorting and removal");
    });
}
