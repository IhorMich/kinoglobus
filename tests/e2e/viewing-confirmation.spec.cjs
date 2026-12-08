"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 910001;
const NOTES = "kgCinemaDiaryNotes";

test("FT-06.05 Viewing confirmation recovers from a storage error without inventing a date", async ({page, context}) => {
    test.setTimeout(90000);
    const mock = createCatalogHttpMock();
    const response = await mock.dispatch({
        url: `https://api.themoviedb.org/3/movie/${ID}?api_key=moven-test-key&language=ru-RU`,
        method: "GET", headers: {}
    });
    expect(response.status).toBe(200);
    const film = typeof response.body === "string" ? JSON.parse(response.body) : response.body;
    expect(film.id).toBe(ID);
    expect(film.adult).toBe(false);
    await installHttpMock(context, {mock});

    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(({origin, film}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (localStorage.getItem("ft0605Initialized")) return;
        localStorage.setItem("kgBookmarks", JSON.stringify([film.id]));
        localStorage.setItem("kgBookmarkFilms", JSON.stringify({[film.id]: film}));
        localStorage.setItem("ft0605Initialized", "1");
    }, {origin: LOCAL_ORIGIN, film});

    const watched = page.locator(`dialog.kg-film-dialog[open] [data-film-watched="${ID}"]`);
    const sheet = page.locator("#kg-viewing-note[open]");
    const date = sheet.locator('input[name="date"]');
    const unknown = sheet.locator('input[name="dateUnknown"]');
    const submit = sheet.locator('button[type="submit"]');
    const state = () => page.evaluate(notesKey => {
        const read = (key, fallback) => JSON.parse(localStorage.getItem(key)) ?? fallback;
        return {
            watched: read("watched", []), seen: read("seen", []),
            notes: read(notesKey, {}), bookmarks: read("kgBookmarks", []),
            details: read("kgBookmarkFilms", {})
        };
    }, NOTES);

    async function openCard() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.evaluate(film => { void window.KGFilmCard.openDialog(film); }, film);
        await expect(watched).toBeEnabled();
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openCard();
    await expect(watched).toHaveAttribute("aria-pressed", "false");
    const before = await state();
    expect(before.bookmarks).toEqual([ID]);
    expect(before.watched).toEqual([]);
    expect(before.notes).toEqual({});

    await watched.click();
    await expect(sheet.locator("#kg-vn-title")).toContainText(film.title);
    await sheet.locator('[data-date-preset="release"]').click();
    await expect(date).toHaveValue(film.release_date);
    await unknown.check();
    await expect(date).toBeDisabled();
    await expect(sheet.locator('input[name="timeKnown"]')).toBeDisabled();
    await expect(submit).toContainText("Подтвердить без даты");
    expect(await state()).toEqual(before);
    console.log("PASS: Confirmation offers the release date and allows an unknown date without writing a record");

    await page.evaluate(notesKey => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
            if (this === localStorage && key === notesKey) {
                Storage.prototype.setItem = original;
                throw new DOMException("Test diary write failure", "QuotaExceededError");
            }
            return original.call(this, key, value);
        };
    }, NOTES);
    await submit.click();
    await expect(sheet.locator("[data-note-status]")).toContainText("Не удалось сохранить запись");
    await expect(submit).toBeEnabled();
    await expect(unknown).toBeChecked();
    await expect(watched).toHaveAttribute("aria-pressed", "false");
    expect(await state()).toEqual(before);
    console.log("PASS: A failed diary write preserves the form, watched state and bookmark");

    await submit.click();
    await expect(sheet).toHaveCount(0);
    await expect(watched).toHaveAttribute("aria-pressed", "true");
    const saved = await state();
    expect(saved.watched).toHaveLength(1);
    expect(saved.watched[0]).toMatchObject({
        id: ID, watchDateUnknown: true, watchedAt: null, watchDate: "",
        watchTime: "", watchTimeKnown: false
    });
    expect(saved.seen).toEqual([ID]);
    expect(Object.keys(saved.notes)).toEqual([String(ID)]);
    expect(saved.notes[ID]).toMatchObject({
        film: {id: ID}, date: "", dateUnknown: true,
        time: "", timeKnown: false, completedAt: null
    });
    expect(saved.bookmarks).toEqual([]);
    expect(saved.details[ID]).toBeUndefined();
    console.log("PASS: Retrying the same form saves exactly one undated viewing and removes the completed bookmark");

    await page.reload({waitUntil: "domcontentloaded"});
    await openCard();
    await expect(watched).toHaveAttribute("aria-pressed", "true");
    expect(await state()).toEqual(saved);
    expect(errors).toEqual([]);
    console.log("PASS: Reload restores the confirmed viewing without inventing a date or time");
});
