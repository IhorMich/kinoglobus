"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const ID = 992820;
const OTHER = 992821;
const NOTES = "kgCinemaDiaryNotes";
const DRAFTS = "kgCinemaDiaryDrafts";
const TEXT = "В финале <em>поворот</em>.";
const UPDATED = "Заметка после повторного сохранения";
const OTHER_TEXT = "Независимая заметка";

test("FT-06.08 Personal viewing notes preserve drafts, spoilers and independent records", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const film = {
        id: ID, title: "Тени гавани", adult: false, release_date: "2020-06-01",
        watchDate: "2024-08-15", vote_average: 7.2, runtime: 95
    };
    const other = {...film, id: OTHER, title: "Северный ветер"};
    await page.addInitScript(({origin, film, other, otherText, notesKey}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (localStorage.getItem("ft0608Initialized")) return;
        localStorage.setItem("watched", JSON.stringify([film, other]));
        localStorage.setItem("seen", JSON.stringify([film.id, other.id]));
        localStorage.setItem("kgCinemaDiaryHideSpoilers", "true");
        localStorage.setItem(notesKey, JSON.stringify({
            [other.id]: {film: other, text: otherText, date: other.watchDate, diary: true}
        }));
        localStorage.setItem("ft0608Initialized", "1");
    }, {origin: LOCAL_ORIGIN, film, other, otherText: OTHER_TEXT, notesKey: NOTES});

    const history = page.locator("#kg-viewing-history[open]");
    const sheet = page.locator("#kg-viewing-note[open]");
    const editor = sheet.locator('textarea[name="text"]');
    const spoiler = sheet.locator('input[name="spoiler"]');
    const tags = sheet.locator('input[name="tags"]');
    const submit = sheet.locator('button[type="submit"]');
    const confirmation = page.locator("dialog.kg-confirm-dialog[open]");
    const row = id => history.locator(`[data-vh-open="${id}"]`);
    const card = id => history.locator(`.kg-vh-card:has([data-vh-open="${id}"])`);
    const quote = id => card(id).locator(".kg-vh-quote");
    const edit = id => history.locator(`[data-vh-edit="${id}"]`).click();
    const filter = type => history.locator(`[data-vh-filter="${type}"]`);
    const state = () => page.evaluate(({notes, drafts}) => {
        const read = (key, fallback) => JSON.parse(localStorage.getItem(key)) ?? fallback;
        return {notes: read(notes, {}), drafts: read(drafts, {}), watched: read("watched", [])};
    }, {notes: NOTES, drafts: DRAFTS});

    async function openHistory() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.evaluate(() => window.KGStartDemoSession("", "MOVEN FT06 Notes"));
        await page.locator('#kg-profile[open] [data-profile-action="history"]').click();
        await expect(history.locator("[data-vh-total]")).toHaveText("2");
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openHistory();
    const initial = await state();
    expect(initial.notes[ID]).toBeUndefined();
    await expect(quote(OTHER).locator("span").last()).toHaveText(OTHER_TEXT);

    await edit(ID);
    await expect(editor).toHaveValue("");
    await editor.fill(TEXT);
    await spoiler.check();
    await sheet.locator("[data-tags-toggle]").click();
    await tags.fill("#море, ночь, море");
    await sheet.locator(".kg-vn-extra summary").click();
    await sheet.locator("[data-draft]").click();
    await expect(sheet.locator("[data-note-status]")).toHaveText("Черновик сохранён.");
    await sheet.locator(".kg-vn-close").click();
    await expect(sheet).toHaveCount(0);
    await filter("notes").click();
    await expect(row(ID)).toHaveCount(0);
    await expect(row(OTHER)).toBeVisible();
    const draft = await state();
    expect(draft.notes).toEqual(initial.notes);
    expect(draft.drafts[ID]).toMatchObject({text: TEXT, spoiler: true, tags: ["море", "ночь"]});
    console.log("PASS: A private draft is kept separately and stays out of confirmed history");

    await page.reload({waitUntil: "domcontentloaded"});
    await openHistory();
    await edit(ID);
    await expect(editor).toHaveValue(TEXT);
    await expect(spoiler).toBeChecked();
    await expect(tags).toHaveValue("море, ночь");
    await submit.click();
    await expect(sheet).toHaveCount(0);
    await filter("notes").click();
    await expect(row(ID)).toBeVisible();
    await expect(quote(ID).locator("p")).toBeHidden();
    await quote(ID).getByText("Показать спойлер", {exact: true}).click();
    await expect(quote(ID).locator("p")).toHaveText(TEXT);
    await expect(quote(ID).locator("em")).toHaveCount(0);
    const saved = await state();
    expect(saved.drafts[ID]).toBeUndefined();
    expect(saved.notes[ID]).toMatchObject({text: TEXT, date: film.watchDate, spoiler: true, tags: ["море", "ночь"]});
    console.log("PASS: Reload restores draft fields, publishing clears the draft and the spoiler reveals literal text");

    await edit(ID);
    await editor.fill(UPDATED);
    const failNextNoteWrite = () => page.evaluate(notesKey => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
            if (this === localStorage && key === notesKey) {
                Storage.prototype.setItem = original;
                throw new DOMException("Test note write failure", "QuotaExceededError");
            }
            return original.call(this, key, value);
        };
    }, NOTES);
    await failNextNoteWrite();
    await submit.click();
    await expect(sheet.locator("[data-note-status]")).toContainText("Не удалось сохранить запись");
    await expect(editor).toHaveValue(UPDATED);
    expect(await state()).toEqual(saved);
    await submit.click();
    await expect(sheet).toHaveCount(0);
    await expect(filter("notes")).toHaveAttribute("aria-pressed", "true");
    await expect(quote(ID).locator("p")).toBeHidden();
    await quote(ID).getByText("Показать спойлер", {exact: true}).click();
    await expect(quote(ID).locator("p")).toHaveText(UPDATED);
    console.log("PASS: Failed editing keeps the original note and retry refreshes the same history view");

    await edit(ID);
    await sheet.locator("[data-delete]").click();
    await expect(confirmation).toContainText("Удалить заметку?");
    await confirmation.locator("[data-removal-cancel]").click();
    await expect(editor).toHaveValue(UPDATED);
    expect((await state()).notes[ID].text).toBe(UPDATED);
    await sheet.locator("[data-delete]").click();
    await expect(confirmation).toBeVisible();
    expect(await page.evaluate(() => window.KGHandleBack())).toBe(true);
    await expect(confirmation).toHaveCount(0);
    await expect(editor).toHaveValue(UPDATED);
    const beforeDelete = await state();

    await sheet.locator("[data-delete]").click();
    await failNextNoteWrite();
    await confirmation.locator("[data-removal-confirm]").click();
    await expect(confirmation).toHaveCount(0);
    await expect(sheet.locator("[data-note-status]")).toHaveText("Не удалось сохранить изменения.");
    await expect(editor).toHaveValue(UPDATED);
    expect(await state()).toEqual(beforeDelete);

    await sheet.locator("[data-delete]").click();
    await confirmation.locator("[data-removal-confirm]").click();
    await expect(sheet).toHaveCount(0);
    await expect(row(ID)).toHaveCount(0);
    await expect(row(OTHER)).toBeVisible();
    const removed = await state();
    expect(removed.notes).toEqual(initial.notes);
    expect(removed.watched).toEqual(initial.watched);
    console.log("PASS: Deleting requires confirmation and leaves the viewing mark and the unrelated note");

    await page.reload({waitUntil: "domcontentloaded"});
    await openHistory();
    await expect(row(ID)).toBeVisible();
    await expect(quote(ID)).toHaveCount(0);
    await expect(quote(OTHER).locator("span").last()).toHaveText(OTHER_TEXT);
    expect(await state()).toEqual(removed);
    expect(errors).toEqual([]);
    console.log("PASS: Reload preserves the deletion and both viewing records without JavaScript errors");
});
