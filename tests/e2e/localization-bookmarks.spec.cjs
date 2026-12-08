"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const MOVIE = {id: 992841, title: "Lighthouse Film", adult: false, runtime: 92, genre_ids: [18],
    savedAt: "2026-02-02T12:00:00Z"};
const SERIES = {id: 992842, title: "Harbor Series", adult: false, runtime: 48, number_of_seasons: 1,
    number_of_episodes: 4, genres: ["Комедия"]};
const SERIES_ID = 1_000_000_000_000 + SERIES.id;

const labels = {
    ru: {
        heading: "Закладки", watchlist: "Буду смотреть", search: "Поиск в закладках", placeholder: "Искать в закладках…",
        empty: "В закладках пока нет фильмов и сериалов.", noResults: "Ничего не найдено",
        categories: ["Все", "Фильмы", "Сериалы"], sort: "Сортировка", options: ["По дате добавления", "По рейтингу", "По названию"],
        list: "Список", grid: "Плитки", allServices: "Все сервисы", drama: "Драма", comedy: "Комедия",
        runtime: "Известный хронометраж: 284 мин", random: "Случайный выбор",
        started: "Смотрю", notStarted: "Не начато", progress: "1 из 4 серий",
        mark: "Отметить просмотр", resume: "Продолжить просмотр", unknownDate: "Дата добавления неизвестна",
        added: "Добавлено", removeButton: "Убрать из закладок", removal: "Убрать из закладок?", cancel: "Отмена", remove: "Убрать"
    },
    en: {
        heading: "Bookmarks", watchlist: "Watchlist", search: "Search bookmarks", placeholder: "Search bookmarks…",
        empty: "No movies or series bookmarked yet.", noResults: "No results found",
        categories: ["All", "Films", "TV series"], sort: "Sort", options: ["Date added", "Rating", "Title"],
        list: "List", grid: "Grid", allServices: "All services", drama: "Drama", comedy: "Comedy",
        runtime: "Known runtime: 284 min", random: "Random pick",
        started: "Watching", notStarted: "Not started", progress: "1 of 4 episodes",
        mark: "Log viewing", resume: "Continue watching", unknownDate: "Date added unknown",
        added: "Added", removeButton: "Remove bookmark", removal: "Remove from bookmarks?", cancel: "Cancel", remove: "Remove"
    }
};

async function assertEnglishUI(root) {
    const untranslated = await root.evaluate(element => {
        const labels = [...element.querySelectorAll("[aria-label],[alt],[title],[placeholder],option")]
            .filter(node => node.tagName === "OPTION" || (node.getClientRects().length && !node.closest('[aria-hidden="true"]')));
        return [element.innerText, ...labels.flatMap(node => node.tagName === "OPTION"
            ? [node.textContent] : ["aria-label", "alt", "title", "placeholder"].map(name => node.getAttribute(name)))].filter(
            value => value && /[А-Яа-яЁё]/.test(value)
        );
    });
    expect(untranslated).toEqual([]);
}

function reply(body) {
    return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

for (const [locale, text] of Object.entries(labels)) {
    test(`Bookmarks localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        const catalog = createCatalogHttpMock();
        await installHttpMock(context, {mock: {dispatch(input) {
            switch (new URL(input.url).pathname) {
                case `/3/movie/${MOVIE.id}`:
                    return reply({...MOVIE, genres: [{id: 18, name: "Драма"}]});
                case `/3/tv/${SERIES.id}`:
                    return reply({...SERIES, name: SERIES.title, genres: [{id: 35, name: "Комедия"}]});
                case `/3/tv/${SERIES.id}/watch/providers`:
                    return reply({results: {PL: {flatrate: [{provider_id: 15, provider_name: "Hulu"}]}}});
                case `/3/movie/${MOVIE.id}/watch/providers`:
                    return reply({results: {}});
                default:
                    return catalog.dispatch(input);
            }
        }}});
        await page.addInitScript(({origin, locale}) => {
            if (location.origin !== origin) return;
            for (const [key, value] of Object.entries({tmdbKey: "moven-test-key", kgInterfaceLanguage: locale, kgWatchRegion: "PL"})) {
                localStorage.setItem(key, JSON.stringify(value));
            }
            localStorage.setItem("kgGlobeQuality", "economy");
        }, {origin: LOCAL_ORIGIN, locale});

        const response = await page.goto("/", {waitUntil: "domcontentloaded"});
        expect(response.status()).toBe(200);
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await page.evaluate(() => window.KGStartDemoSession("", "MOVEN Localization"));

        const open = page.locator('#kg-profile[open] [data-profile-action="bookmarks"]');
        const queue = page.getByRole("dialog", {name: text.heading, exact: true});
        const list = queue.locator("[data-bp-items]");
        const rows = list.locator(".kg-bp-card");
        const search = queue.getByRole("searchbox", {name: text.search, exact: true});
        const checkEnglish = async root => {
            if (locale === "en") await assertEnglishUI(root);
        };
        async function expectCategoryCounts(counts) {
            for (const [i, key] of ["all", "film", "series"].entries()) {
                await expect(queue.locator(`[data-bp-tab="${key}"]`)).toHaveAccessibleName(`${text.categories[i]} ${counts[i]}`);
            }
        }

        await expect(open).toContainText(text.heading);
        await open.click();
        await expect(queue.getByRole("heading", {name: text.watchlist, exact: true})).toBeVisible();
        await expect(search).toHaveAttribute("placeholder", text.placeholder);
        await expect(queue.getByText(text.empty, {exact: true})).toBeVisible();
        await expectCategoryCounts([0, 0, 0]);
        await expect(queue.locator("[data-bp-summary]")).toBeHidden();
        await checkEnglish(queue);
        await queue.locator("[data-bp-back]").click();
        await expect(queue).toHaveCount(0);

        await page.evaluate(({movie, series, seriesId}) => {
            const saved = {
                kgBookmarks: [movie.id],
                kgBookmarkFilms: {[movie.id]: movie},
                "kgSeries.bookmarks": {[seriesId]: {...series, id: seriesId}},
                [`kgSeries.episodes.v1.${series.id}`]: ["1:1"]
            };
            for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, JSON.stringify(value));
        }, {movie: MOVIE, series: SERIES, seriesId: SERIES_ID});
        await open.click();
        await expect(queue.getByRole("button", {name: "Hulu", exact: true})).toBeVisible();
        await expectCategoryCounts([2, 1, 1]);
        await expect(queue.locator("[data-bp-runtime]")).toHaveText(text.runtime);
        await expect(queue.getByRole("button", {name: text.random, exact: true})).toBeVisible();

        const movie = rows.filter({has: page.getByRole("button", {name: MOVIE.title, exact: true})});
        const series = rows.filter({has: page.getByRole("button", {name: SERIES.title, exact: true})});
        await expect(movie.locator(".kg-favorites-tags")).toHaveText(text.drama);
        await expect(series.locator(".kg-favorites-tags")).toHaveText(text.comedy);
        await expect(movie.getByText(text.notStarted, {exact: true})).toBeVisible();
        const date = await page.evaluate(({locale, date}) =>
            new Intl.DateTimeFormat(locale, {day: "numeric", month: "short", year: "numeric"}).format(new Date(date)),
        {locale, date: MOVIE.savedAt});
        await expect(movie.locator("[data-bp-added]")).toHaveText(`${text.added} ${date}`);
        await expect(movie.getByRole("button", {name: text.mark, exact: true})).toBeVisible();
        await expect(series.getByText(text.started, {exact: true})).toBeVisible();
        await expect(series.getByText(text.progress, {exact: true})).toBeVisible();
        await expect(series.getByRole("progressbar")).toHaveAttribute("value", "25");
        await expect(series.locator("[data-bp-added]")).toHaveText(text.unknownDate);
        await expect(series.getByRole("button", {name: text.resume, exact: true})).toBeVisible();
        await checkEnglish(queue);

        await queue.getByRole("button", {name: "Hulu", exact: true}).click();
        await expect(rows).toHaveCount(1);
        await expect(series).toBeVisible();
        await queue.getByRole("button", {name: text.allServices, exact: true}).click();
        await search.fill("no match");
        await expect(queue.getByText(text.noResults, {exact: true})).toBeVisible();
        await search.fill("lighthouse");
        await expect(rows).toHaveCount(1);
        await expect(movie).toBeVisible();
        await search.fill("");
        const sort = queue.getByRole("combobox", {name: text.sort, exact: true});
        await expect(sort.getByRole("option")).toHaveText(text.options);
        await sort.selectOption({label: text.options[2]});
        await expect(rows.first()).toContainText(SERIES.title);
        await queue.getByRole("button", {name: text.grid, exact: true}).click();
        await expect(list).toHaveAttribute("data-layout", "grid");
        await queue.getByRole("button", {name: text.list, exact: true}).click();
        await expect(list).toHaveAttribute("data-layout", "list");

        const remove = series.getByRole("button", {name: text.removeButton, exact: true});
        const removal = page.getByRole("dialog", {name: text.removal, exact: true});
        await remove.click();
        await expect(removal.getByText(SERIES.title, {exact: true})).toBeVisible();
        await checkEnglish(removal);
        await removal.getByRole("button", {name: text.cancel, exact: true}).click();
        await expect(rows).toHaveCount(2);
        await expect(remove).toBeFocused();
        await remove.click();
        await removal.getByRole("button", {name: text.remove, exact: true}).click();
        await expect(removal).toHaveCount(0);
        await expect(rows).toHaveCount(1);
        await expect(movie).toBeVisible();
        await expectCategoryCounts([1, 1, 0]);
        expect(errors).toEqual([]);
    });
}
