"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const movie = {id: 985521, title: "Library Fixture Film", original_title: "Library Fixture Film", adult: false,
    media_type: "movie", release_date: "2020-06-02", original_language: "en", overview: ""};
const series = {id: 985522, name: "Library Fixture Series", original_name: "Library Fixture Series", adult: false,
    media_type: "tv", first_air_date: "2021-06-02", original_language: "en", overview: ""};
const overview = "The title details were loaded.";
const copy = {
    ru: {
        synopsis: "Не удалось загрузить описание.",
        bookmark: "Не удалось обновить закладки. Попробуйте ещё раз.",
        favorites: "Не удалось изменить список любимых."
    },
    en: {
        synopsis: "Could not load the synopsis.",
        bookmark: "Could not update bookmarks. Try again.",
        favorites: "Could not update your favorites."
    }
};

async function boot(page, context, locale) {
    const base = createCatalogHttpMock();
    const errors = [];
    let available = false;
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const {pathname, searchParams} = new URL(input.url);
        if (pathname.startsWith("/3/search/") && [movie.title, series.name].includes(searchParams.get("query"))) {
            const results = pathname === "/3/search/movie" && searchParams.get("query") === movie.title ? [movie]
                : pathname === "/3/search/tv" && searchParams.get("query") === series.name ? [series] : [];
            return {status: 200, headers: {"content-type": "application/json"},
                body: JSON.stringify({page: 1, total_pages: 1, total_results: results.length, results})};
        }
        if ([`/3/movie/${movie.id}`, `/3/tv/${series.id}`].includes(pathname)) {
            const title = pathname.includes("/tv/") ? series : movie;
            return {status: available ? 200 : 503, headers: {"content-type": "application/json"},
                body: JSON.stringify(available ? {...title, overview, seasons: [], credits: {cast: [], crew: []}}
                    : {status_message: "Fixture technical details"})};
        }
        return base.dispatch(input);
    }}});
    await page.addInitScript(({origin, locale}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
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

    return {
        errors, dialog, openTitle, setAvailable: value => { available = value; },
        synopsis: dialog.locator("[data-kg-film-description] p").first(),
        close: () => dialog.locator("[data-kg-film-back]").click()
    };
}

async function failStorageWrite(page, key) {
    await page.evaluate(key => {
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function (name, value) {
            if (this === localStorage && name === key) {
                Storage.prototype.setItem = write;
                throw new DOMException("Fixture storage technical details", "QuotaExceededError");
            }
            return write.call(this, name, value);
        };
    }, key);
}

for (const [locale, text] of Object.entries(copy)) {
    test(`Movie and series cards localize synopsis errors and recover in ${locale}`, async ({page, context}) => {
        const {openTitle, close, synopsis, setAvailable, errors} = await boot(page, context, locale);
        for (const title of [movie.title, series.name]) {
            setAvailable(false);
            await openTitle(title);
            await expect(synopsis).toHaveText(text.synopsis);
            await close();

            setAvailable(true);
            await openTitle(title);
            await expect(synopsis).toHaveText(overview);
            await close();
        }
        expect(errors).toEqual([]);
    });

    test(`Bookmark storage errors are localized and leave no partial writes in ${locale}`, async ({page, context}) => {
        const {openTitle, dialog, synopsis, setAvailable, errors} = await boot(page, context, locale);
        setAvailable(true);
        await openTitle(movie.title);
        await expect(synopsis).toHaveText(overview);
        const button = dialog.locator("[data-kg-bookmark]").first();
        const status = dialog.locator("[data-kg-bookmark-error]");
        const bookmarkStorage = () => page.evaluate(() => ({
            ids: localStorage.getItem("kgBookmarks"),
            metadata: localStorage.getItem("kgBookmarkFilms")
        }));
        const initial = await bookmarkStorage();

        for (const key of ["kgBookmarkFilms", "kgBookmarks"]) {
            await failStorageWrite(page, key);
            await button.click();
            await expect.soft(status).toHaveText(text.bookmark, {timeout: 1500});
            await expect.soft(button).toHaveAttribute("aria-pressed", "false", {timeout: 1500});
            expect.soft(await bookmarkStorage()).toEqual(initial);
        }

        await button.click();
        await expect(button).toHaveAttribute("aria-pressed", "true");
        await expect(status).toHaveCount(0);
        const saved = await bookmarkStorage();
        expect(JSON.parse(saved.ids)).toContain(movie.id);
        expect(JSON.parse(saved.metadata)[movie.id].title).toBe(movie.title);
        expect(errors).toEqual([]);
    });

    test(`Favorites report storage failures and allow a fresh attempt in ${locale}`, async ({page, context}) => {
        const {errors} = await boot(page, context, locale);
        await page.evaluate(film => {
            window.KGFavorites.toggle(film);
            window.KGFavorites.open();
        }, movie);

        const favorites = page.locator("#kg-favorites[open]");
        const button = favorites.locator(`[data-kg-favorite="${movie.id}"]`);
        const status = favorites.locator(":scope > [data-favorite-status]");
        await expect(button).toHaveAttribute("aria-pressed", "true");
        await failStorageWrite(page, "kgFavorites.v1");
        await button.click();
        await expect(status).toHaveText(text.favorites);
        await expect(button).toHaveAttribute("aria-pressed", "true");
        await button.click();
        await expect(button).toHaveCount(0);
        await expect(status).toHaveCount(0);
        expect(errors).toEqual([]);
    });
}
