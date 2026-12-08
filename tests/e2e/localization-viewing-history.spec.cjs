"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const MOVIE = {id: 992851, title: "Lighthouse Film", adult: false, runtime: 92, genre_ids: [18],
    watchedAt: "2026-01-15", vote_average: 7.5};
const SERIES = {id: 1_000_000_992_852, title: "Harbor Series", adult: false, genre_ids: [35],
    vote_average: 8};
const EPISODE = {id: 992853, episode_number: 1, season_number: 1, name: "First Light", runtime: 40};
const NOTE = "A fixture note with a spoiler.";

const labels = {
    ru: {
        profile: "История", history: "История просмотров", empty: "История просмотров пока пуста.",
        search: "Поиск в истории просмотров", placeholder: "Найти в истории…", noResults: "Ничего не найдено",
        categories: ["Все", "Фильмы", "Сериалы", "С заметками"], oldest: "Сначала старые", newest: "Сначала новые",
        undated: "Без даты", unknownDate: "Дата не указана", runtime: "2 ч 12 мин", loaded: "Показано 3 из 3",
        edit: "Редактировать запись", spoiler: "Показать спойлер", rating: "Личная оценка: 9",
        stats: "Статистика", statsTitle: "Статистика просмотров", notes: "Заметки", week: "7 дней", allTime: "Всё время",
        noActivity: "Пока нет просмотров с датой.", noGenres: "В записях пока нет жанров.", noRatings: "Пока нет личных оценок.",
        metrics: ["2,2 ч", "3", "9", "Дней подряд: 1"], weekMetrics: ["1,5 ч", "1", "9", "Дней подряд: 1"],
        breakdown: "Фильмы: 1 · Эпизоды: 1 · Сериалы: 1", genre: "Драма", periodDate: "январь 2026 г."
    },
    en: {
        profile: "History", history: "Viewing history", empty: "Viewing history is empty.",
        search: "Search viewing history", placeholder: "Search history…", noResults: "No results found",
        categories: ["All", "Films", "TV series", "With notes"], oldest: "Oldest first", newest: "Newest first",
        undated: "Undated", unknownDate: "Date unavailable", runtime: "2 h 12 min", loaded: "Showing 3 of 3",
        edit: "Edit entry", spoiler: "Show spoiler", rating: "Your rating: 9",
        stats: "Statistics", statsTitle: "Viewing statistics", notes: "Notes", week: "7 days", allTime: "All time",
        noActivity: "No dated viewings yet.", noGenres: "No genres in these entries yet.", noRatings: "No personal ratings yet.",
        metrics: ["2.2 h", "3", "9", "Consecutive days: 1"], weekMetrics: ["1.5 h", "1", "9", "Consecutive days: 1"],
        breakdown: "Films: 1 · Episodes: 1 · Series: 1", genre: "Drama", periodDate: "January 2026"
    }
};

async function assertEnglishUI(root) {
    const untranslated = await root.evaluate(element => {
        const attributes = ["aria-label", "alt", "title", "placeholder"];
        const visible = [...element.querySelectorAll(attributes.map(name => "[" + name + "]").join(","))]
            .filter(node => node.getClientRects().length && !node.closest('[aria-hidden="true"]'));
        return [element.innerText, ...visible.flatMap(node => attributes.map(name => node.getAttribute(name)))].filter(
            value => value && /[А-Яа-яЁё]/.test(value)
        );
    });
    expect(untranslated).toEqual([]);
}

for (const [locale, text] of Object.entries(labels)) {
    test(`Viewing history and statistics localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.clock.setFixedTime(new Date("2026-01-16T12:00:00+01:00"));
        await installHttpMock(context);
        await page.addInitScript(({origin, locale}) => {
            if (location.origin !== origin) return;
            localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
            localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
            localStorage.setItem("kgCinemaDiaryHideSpoilers", JSON.stringify(true));
            localStorage.setItem("kgGlobeQuality", "economy");
        }, {origin: LOCAL_ORIGIN, locale});

        const history = page.getByRole("dialog", {name: text.history, exact: true});
        const statistics = page.getByRole("dialog", {name: text.statsTitle, exact: true});
        const metrics = statistics.locator(".kg-vs-metrics > div > strong");
        const search = history.getByRole("searchbox", {name: text.search, exact: true});
        const items = history.locator("[data-vh-open]");
        const filter = key => history.locator(`[data-vh-filter="${key}"]`);
        const episodeKey = `${SERIES.id}:1:1`;
        const checkEnglish = async root => {
            if (locale === "en") await assertEnglishUI(root);
        };
        async function expectFilterCounts(counts) {
            for (const [i, key] of ["all", "film", "series", "notes"].entries()) {
                await expect(filter(key)).toHaveAccessibleName(`${text.categories[i]} ${counts[i]}`);
            }
        }
        async function openHistory(response) {
            expect(response.status()).toBe(200);
            await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
            await expect(page.locator("html")).toHaveAttribute("lang", locale);
            await page.evaluate(() => window.KGStartDemoSession("", "MOVEN Localization"));
            const open = page.locator('#kg-profile[open] [data-profile-action="history"]');
            await expect(open).toContainText(text.profile);
            await open.click();
            await expect(history).toBeVisible();
        }
        async function openStatistics() {
            await history.getByRole("button", {name: text.stats, exact: true}).click();
            await expect(statistics).toBeVisible();
        }

        await openHistory(await page.goto("/", {waitUntil: "domcontentloaded"}));
        await expect(search).toHaveAttribute("placeholder", text.placeholder);
        await expect(history.getByText(text.empty, {exact: true})).toBeVisible();
        await expect(history.locator("[data-vh-total]")).toHaveText("0");
        await expect(history.locator("[data-vh-runtime]")).toHaveText("—");
        await expectFilterCounts([0, 0, 0, 0]);
        await checkEnglish(history);
        await openStatistics();
        await expect(metrics).toHaveText(["—", "0", "—", "—"]);
        for (const message of [text.noActivity, text.noGenres, text.noRatings]) {
            await expect(statistics.getByText(message, {exact: true})).toBeVisible();
        }
        await checkEnglish(statistics);

        await page.evaluate(({movie, series, episode, note}) => {
            const rawId = window.KGSeries.rawId(series.id);
            const data = {
                watched: [movie],
                seen: [movie.id],
                kgCinemaDiaryNotes: {[movie.id]: {film: movie, date: movie.watchedAt, rating: 4.5, text: note, spoiler: true}},
                "kgSeries.watched": {[series.id]: {...series, watchDateUnknown: true}},
                [`kgSeries.episodes.v1.${rawId}`]: ["1:1"],
                [`kgSeries.episodeNotes.v1.${rawId}`]: {"1:1": {series, episode, season: 1, date: "2024-08-03", diary: false}}
            };
            for (const [key, value] of Object.entries(data)) localStorage.setItem(key, JSON.stringify(value));
        }, {movie: MOVIE, series: SERIES, episode: EPISODE, note: NOTE});
        await openHistory(await page.reload({waitUntil: "domcontentloaded"}));

        await expect(history.locator("[data-vh-total]")).toHaveText("3");
        await expect(history.locator("[data-vh-runtime]")).toHaveText(text.runtime);
        await expect(history.locator("[data-vh-page-count]")).toHaveText(text.loaded);
        await expectFilterCounts([3, 1, 2, 1]);
        await expect(items).toHaveCount(3);
        await expect(items.first()).toHaveAttribute("data-vh-open", String(MOVIE.id));
        await expect(items.last()).toHaveAttribute("data-vh-open", String(SERIES.id));
        await expect(items.last()).toContainText(text.unknownDate);
        await expect(history.getByRole("heading", {name: text.undated, exact: true})).toBeVisible();
        await expect(history.getByRole("heading", {name: text.periodDate, exact: true})).toBeVisible();
        await expect(history.getByRole("button", {name: text.edit, exact: true})).toHaveCount(3);
        await expect(items.first().locator(".kg-vh-score")).toHaveAttribute("aria-label", text.rating);
        await history.getByRole("button", {name: text.newest, exact: true}).click();
        await expect(history.getByRole("button", {name: text.oldest, exact: true})).toBeVisible();
        await expect(items.first()).toHaveAttribute("data-vh-open", episodeKey);
        await checkEnglish(history);

        await filter("series").click();
        await expect(items).toHaveCount(2);
        await history.getByRole("button", {name: "2024", exact: true}).click();
        await expect(items).toHaveCount(1);
        await expect(items.first()).toHaveAttribute("data-vh-open", episodeKey);
        await search.fill("missing film title");
        await expect(history.getByText(text.noResults, {exact: true})).toBeVisible();
        await search.fill(EPISODE.name.toLowerCase());
        await expect(items.first()).toContainText(EPISODE.name);
        await search.fill("");
        await history.locator('[data-vh-year=""]').click();

        await openStatistics();
        await expect(statistics.locator('[data-vs-period="all"]')).toHaveAccessibleName(text.allTime);
        await expect(metrics).toHaveText(text.metrics);
        await expect(statistics.locator(".kg-vs-metrics")).toContainText(text.breakdown);
        await expect(statistics.locator(".kg-vs-genres").getByRole("progressbar", {name: text.genre, exact: true})).toBeVisible();
        await checkEnglish(statistics);
        await statistics.getByRole("button", {name: text.week, exact: true}).click();
        await expect(metrics).toHaveText(text.weekMetrics);
        await checkEnglish(statistics);
        await statistics.getByRole("button", {name: text.notes, exact: true}).click();
        await expect(statistics).toHaveCount(0);
        await expect(filter("notes")).toHaveAttribute("aria-pressed", "true");
        await expect(items).toHaveCount(1);
        await expect(items.first()).toHaveAttribute("data-vh-open", String(MOVIE.id));
        const spoiler = history.locator("details.kg-vh-quote");
        await expect(spoiler.locator("p")).toBeHidden();
        await spoiler.getByText(text.spoiler, {exact: true}).click();
        await expect(spoiler.getByText(NOTE, {exact: true})).toBeVisible();
        expect(errors).toEqual([]);
    });
}
