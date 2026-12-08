"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 910001;
const OTHER = 992831;
const KEY = `film:${ID}`;
const OTHER_KEY = `film:${OTHER}`;
const STORAGE = "kgReviews.v1";
const VIEWING_DATE = "2024-08-15";
const OLD_BODY = "Сохранённая версия рецензии.";
const TEXT = "Новая редакция.";
const SPOILER = "Капитан возвращается.";
const TITLE = "Итоговая рецензия";
const TAG = "монтаж";

test("FT-06.09 Review editor restores formatted drafts after a failed save", async ({page, context}) => {
    test.setTimeout(90000);
    const mock = createCatalogHttpMock();
    const response = await mock.dispatch({
        url: `https://api.themoviedb.org/3/movie/${ID}?api_key=moven-test-key&language=ru-RU`,
        method: "GET", headers: {}
    });
    expect(response.status).toBe(200);
    const details = typeof response.body === "string" ? JSON.parse(response.body) : response.body;
    expect(details.id).toBe(ID);
    const film = {...details, watchedAt: `${VIEWING_DATE}T12:00:00.000Z`};
    const other = {id: OTHER, adult: false, title: "Независимый фильм", release_date: "2020-06-01"};
    const existing = (target, text) => ({
        film: target, note: {text, viewingDate: VIEWING_DATE, diary: true},
        updatedAt: `${VIEWING_DATE}T18:00:00.000Z`
    });
    const seed = {
        reviews: {[KEY]: existing(film, OLD_BODY), [OTHER_KEY]: existing(other, "Другая рецензия")},
        drafts: {}
    };
    await installHttpMock(context, {mock});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(({origin, film, seed, storage}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (localStorage.getItem("ft0609Initialized")) return;
        localStorage.setItem("watched", JSON.stringify([film]));
        localStorage.setItem("seen", JSON.stringify([film.id]));
        localStorage.setItem(storage, JSON.stringify(seed));
        localStorage.setItem("ft0609Initialized", "1");
    }, {origin: LOCAL_ORIGIN, film, seed, storage: STORAGE});

    const review = page.locator(`dialog.kg-film-dialog[open] [data-selected-film="${ID}"] [data-review-action]`);
    const editor = page.locator("#kg-review-editor[open]");
    const heading = editor.locator("#kg-re-heading");
    const body = editor.locator("#kg-re-body");
    const save = editor.locator('header button[type="submit"]');
    const fragment = editor.locator(".kg-re-fragment");
    const state = () => page.evaluate(storage => ({
        records: JSON.parse(localStorage.getItem(storage)),
        watched: JSON.parse(localStorage.getItem("watched")),
        viewingNotes: localStorage.getItem("kgCinemaDiaryNotes")
    }), STORAGE);

    async function openEditor() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.evaluate(film => { void window.KGFilmCard.openDialog(film); }, film);
        await review.click();
        await expect(editor.locator(".kg-re-film-info strong")).toHaveText(film.title);
        await expect(editor.locator('[name="viewingDate"]')).toHaveValue(VIEWING_DATE);
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openEditor();
    await expect(body).toHaveValue(OLD_BODY);
    const before = await state();

    await page.evaluate(storage => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
            if (this === localStorage && key === storage && window.ft0609BlockReviewWrites) {
                throw new DOMException("Test review write failure", "QuotaExceededError");
            }
            return original.call(this, key, value);
        };
        window.ft0609BlockReviewWrites = true;
    }, STORAGE);
    await heading.fill(TITLE);
    await body.fill(`${TEXT} ${SPOILER}`);
    await body.evaluate((input, start) => input.setSelectionRange(start, input.value.length), TEXT.length + 1);
    await editor.locator('[data-re-tool="spoiler"]').click();
    await expect(fragment.locator("p")).toHaveText(SPOILER);
    await expect(body).toHaveValue(`${TEXT} `);
    await body.evaluate((input, length) => input.setSelectionRange(0, length), TEXT.length);
    await editor.locator('[data-re-tool="bold"]').click();
    await expect(body).toHaveValue(`**${TEXT}** `);
    await editor.locator('input[name="tag"]').fill(TAG);
    await editor.locator("[data-re-add-tag]").click();
    await expect(editor.locator("[data-re-auto]")).toHaveText("Не удалось сохранить черновик.");
    expect(await state()).toEqual(before);
    console.log("PASS: Autosave failure leaves the prior review and unsaved formatting intact");

    await save.click();
    await expect(editor.locator("[data-re-status]")).toHaveText("Не удалось сохранить рецензию.");
    await expect(heading).toHaveValue(TITLE);
    await expect(fragment.locator("p")).toHaveText(SPOILER);
    expect(await state()).toEqual(before);
    await page.evaluate(() => { window.ft0609BlockReviewWrites = false; });
    await editor.locator("[data-re-draft]").click();
    await expect(editor).toHaveCount(0);
    const draft = await state();
    expect(draft.records.reviews).toEqual(before.records.reviews);
    expect(draft.records.drafts[KEY].note).toMatchObject({
        title: TITLE, text: `**${TEXT}**`, formatted: true, fragments: [SPOILER],
        tags: [TAG], viewingDate: VIEWING_DATE, shareCard: false
    });
    console.log("PASS: Failed explicit save preserves the old review and retry writes a separate draft");

    await page.reload({waitUntil: "domcontentloaded"});
    await openEditor();
    await expect(heading).toHaveValue(TITLE);
    await expect(body).toHaveValue(`**${TEXT}**`);
    await expect(fragment.locator("p")).toHaveText(SPOILER);
    await expect(editor.locator("[data-re-remove-tag]")).toContainText(TAG);
    await save.click();
    await expect(editor).toHaveCount(0);
    const saved = await state();
    expect(saved.records.drafts).toEqual({});
    expect(Object.keys(saved.records.reviews).sort()).toEqual([KEY, OTHER_KEY].sort());
    expect(saved.records.reviews[KEY].note).toEqual(draft.records.drafts[KEY].note);
    expect(saved.records.reviews[OTHER_KEY]).toEqual(before.records.reviews[OTHER_KEY]);
    expect(saved.watched).toEqual(before.watched);
    expect(saved.viewingNotes).toEqual(before.viewingNotes);
    console.log("PASS: Reload restores draft metadata and saving promotes it without duplicates or unrelated writes");

    await page.reload({waitUntil: "domcontentloaded"});
    await openEditor();
    await expect(body).toHaveValue(`**${TEXT}**`);
    await editor.locator("[data-re-back]").click();
    await expect(editor).toHaveCount(0);
    expect(await state()).toEqual(saved);
    expect(errors).toEqual([]);
    console.log("PASS: Reopening and closing the final review creates no new draft");
});
