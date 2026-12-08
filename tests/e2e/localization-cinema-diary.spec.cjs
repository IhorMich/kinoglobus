"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const DATE = "2024-08-20";
const FILM = {id: 992861, title: "Lighthouse Film", adult: false, release_date: "2020-06-01",
    watchedAt: `${DATE}T12:00:00Z`, cc: "PL", runtime: 92, genre_ids: [18]};
const NOTE = "The final scene changes the story.";
const UPDATED_NOTE = "The final scene changes the whole story.";
const REVIEW = "A quiet story with a strong ending.";
const UPDATED_REVIEW = "A quiet story with a surprising ending.";
const REVIEW_KEY = `film:${FILM.id}`;

const labels = {
    ru: {
        diaryTitle: "Кинодневник & История", month: "август 2024 г.", festival: "Фестивальные (1)",
        screening: "Фестивальный показ", rewatch: "Повторный просмотр", country: "Польша", vibe: "Ночная меланхолия",
        editEntry: "Редактировать запись", showSpoiler: "Показать спойлер", note: "Заметка", rating: "Оценка 9 из 10",
        unknownDate: "Не помню дату", confirmUnknown: "Подтвердить без даты", tags: "Теги через запятую",
        additional: "Дополнительно", draft: "Сохранить как личный черновик", draftSaved: "Черновик сохранён.",
        saved: "Запись сохранена.", reviews: "Мои рецензии", search: "Поиск по рецензиям",
        searchPlaceholder: "Поиск по рецензиям и названиям…", read: "Читать рецензию: Lighthouse Film",
        editReview: "Редактировать рецензию", format: "Формат", audio: "Звуковая дорожка",
        text: "Текст рецензии", bold: "Жирный", newTag: "Новый тег", addTag: "Добавить тег",
        yourRating: "Ваша оценка", save: "Сохранить рецензию"
    },
    en: {
        diaryTitle: "Cinema diary & History", month: "August 2024", festival: "Festival screenings (1)",
        screening: "Festival screening", rewatch: "Rewatch", country: "Poland", vibe: "Nighttime melancholy",
        editEntry: "Edit entry", showSpoiler: "Show spoiler", note: "Note", rating: "Rating 9 out of 10",
        unknownDate: "I don't remember the date", confirmUnknown: "Confirm without date", tags: "Tags separated by commas",
        additional: "Additional options", draft: "Save as a private draft", draftSaved: "Draft saved.",
        saved: "Entry saved.", reviews: "My reviews", search: "Search reviews",
        searchPlaceholder: "Search reviews and titles…", read: "Read review of Lighthouse Film",
        editReview: "Edit review", format: "Format", audio: "Audio track",
        text: "Review text", bold: "Bold", newTag: "New tag", addTag: "Add tag",
        yourRating: "Your rating", save: "Save review"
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

async function setup({page, context, locale, action}) {
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context);
    await page.addInitScript(({origin, locale, film, note, review, key, date, seedReview}) => {
        if (location.origin !== origin) return;
        const data = {
            tmdbKey: "moven-test-key", kgInterfaceLanguage: locale, kgCinemaDiaryHideSpoilers: true,
            watched: [film], seen: [film.id],
            kgCinemaDiaryNotes: {[film.id]: {film, text: note, date, rating: 4, tags: ["ending"],
                vibe: "Ночная меланхолия", festival: true, rewatch: true, spoiler: true}},
            "kgReviews.v1": {reviews: seedReview ? {[key]: {
                film, note: {text: review, rating: 4, viewingDate: date, diary: true},
                updatedAt: `${date}T13:00:00Z`
            }} : {}, drafts: {}}
        };
        for (const [key, value] of Object.entries(data)) localStorage.setItem(key, JSON.stringify(value));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, locale, film: FILM, note: NOTE, review: REVIEW, key: REVIEW_KEY, date: DATE, seedReview: action === "notes"});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await page.evaluate(() => window.KGStartDemoSession("", "MOVEN Localization"));
    await page.locator(`#kg-profile[open] [data-profile-action="${action}"]`).click();
    return errors;
}

for (const [locale, text] of Object.entries(labels)) {
    test(`Cinema diary and note localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const errors = await setup({page, context, locale, action: "diary"});
        const diary = page.getByRole("dialog", {name: text.diaryTitle, exact: true});
        await expect(diary.locator("[data-month-label]")).toHaveText(`${text.month} · 1`);
        await expect(diary.locator("[data-stat=watched]")).toHaveText("1");
        await expect(diary.locator("[data-stat=rating]")).toHaveText("4");
        await expect(diary.locator("[data-stat=notes]")).toHaveText("1");
        await expect(diary.getByRole("progressbar", {name: text.country, exact: true})).toBeVisible();
        await diary.getByRole("button", {name: text.festival, exact: true}).click();
        const card = diary.locator(`[data-entries] article:has([data-film-select="${FILM.id}"])`);
        await expect(card).toBeVisible();
        await expect(card.locator("[data-tags]")).toHaveText(`${text.screening} · ${text.rewatch}`);
        await expect(card.locator("[data-note-extra]")).toHaveText(`${text.vibe} · #ending`);
        await expect(card.getByText(NOTE, {exact: true})).toBeHidden();
        await card.getByText(text.showSpoiler, {exact: true}).click();
        await expect(card.getByText(NOTE, {exact: true})).toBeVisible();
        if (locale === "en") await assertEnglishUI(diary);

        await card.getByRole("button", {name: text.editEntry, exact: true}).click();
        const editor = page.getByRole("dialog", {name: FILM.title, exact: true});
        const note = editor.getByRole("textbox", {name: text.note, exact: true});
        await expect(note).toHaveValue(NOTE);
        const unknown = editor.getByRole("checkbox", {name: text.unknownDate, exact: true});
        await unknown.check();
        await expect(editor.getByRole("button", {name: text.confirmUnknown, exact: true})).toBeVisible();
        await unknown.uncheck();
        await expect(editor.locator('[name="date"]')).toHaveValue(DATE);
        await editor.getByRole("button", {name: text.rating, exact: true}).click();
        await expect(editor.locator(".kg-vn-score-label [data-score]")).toHaveText("9");
        const tags = editor.getByRole("textbox", {name: text.tags, exact: true});
        await expect(tags).toHaveValue("ending");
        await tags.fill("ending, editing");
        await note.fill(UPDATED_NOTE);
        await editor.getByText(text.additional, {exact: true}).click();
        await expect(editor.getByRole("checkbox", {name: text.screening, exact: true})).toBeChecked();
        if (locale === "en") await assertEnglishUI(editor);
        await editor.getByRole("button", {name: text.draft, exact: true}).click();
        await expect(editor.getByRole("status")).toHaveText(text.draftSaved);
        await editor.locator('button[type="submit"]').click();
        await expect(editor).toHaveCount(0);
        await expect(diary.getByRole("status")).toHaveText(text.saved);
        await expect(card.locator("[data-note-extra]")).toHaveText(`${text.vibe} · #ending · #editing`);
        await expect(diary.locator("[data-stat=rating]")).toHaveText(locale === "en" ? "4.5" : "4,5");
        const stored = await page.evaluate(id => ({
            note: JSON.parse(localStorage.getItem("kgCinemaDiaryNotes"))[id],
            drafts: JSON.parse(localStorage.getItem("kgCinemaDiaryDrafts"))
        }), FILM.id);
        expect(stored.note).toMatchObject({text: UPDATED_NOTE, rating: 4.5, tags: ["ending", "editing"], date: DATE, spoiler: true});
        expect(stored.drafts).toEqual({});
        expect(errors).toEqual([]);
    });

    test(`Review reader and editor localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const errors = await setup({page, context, locale, action: "notes"});
        const reviews = page.getByRole("dialog", {name: text.reviews, exact: true});
        const search = reviews.getByRole("searchbox", {name: text.search, exact: true});
        await expect(search).toHaveAttribute("placeholder", text.searchPlaceholder);
        await expect(reviews.locator("[data-rv-total]")).toHaveText("1");
        await expect(reviews.locator("[data-rv-average]")).toHaveText("★ 8");
        await search.fill("lighthouse");
        const read = reviews.getByRole("button", {name: text.read, exact: true});
        await expect(read).toBeVisible();
        if (locale === "en") await assertEnglishUI(reviews);
        await read.click();
        const reader = page.locator("#kg-review-reader[open]");
        await expect(reader.locator(".kg-rv-body")).toHaveText(REVIEW);
        if (locale === "en") await assertEnglishUI(reader);
        await reader.getByRole("button", {name: text.editReview, exact: true}).click();

        const editor = page.getByRole("dialog", {name: text.editReview, exact: true});
        const format = editor.getByRole("textbox", {name: text.format, exact: true});
        await expect(format).toBeVisible();
        const audio = editor.getByRole("textbox", {name: text.audio, exact: true});
        const body = editor.getByRole("textbox", {name: text.text, exact: true});
        await expect(body).toHaveValue(REVIEW);
        const rating = editor.getByRole("slider", {name: text.yourRating, exact: true});
        await expect(rating).toHaveValue("8");
        await rating.press("End");
        await rating.press("ArrowLeft");
        await rating.press("ArrowLeft");
        await expect(rating).toHaveValue("9");
        await format.fill("Cinema");
        await audio.fill("Original audio");
        await body.fill(UPDATED_REVIEW);
        await body.evaluate(input => input.setSelectionRange(0, 7));
        await editor.getByRole("button", {name: text.bold, exact: true}).click();
        await expect(body).toHaveValue("**A quiet** story with a surprising ending.");
        await editor.getByRole("textbox", {name: text.newTag, exact: true}).fill("montage");
        await editor.getByRole("button", {name: text.addTag, exact: true}).click();
        await expect(editor.locator('[data-re-remove-tag="montage"]')).toHaveAccessibleName("#montage");
        if (locale === "en") await assertEnglishUI(editor);
        await editor.getByRole("button", {name: text.save, exact: true}).click();
        await expect(editor).toHaveCount(0);
        if (!(await reader.isVisible())) await read.click();
        await expect(reader.locator(".kg-rv-body b")).toHaveText("A quiet");
        await expect(reader.locator(".kg-rv-body")).toHaveText(UPDATED_REVIEW);
        const state = await page.evaluate(() => JSON.parse(localStorage.getItem("kgReviews.v1")));
        expect(state.reviews[REVIEW_KEY].note).toMatchObject({
            rating: 4.5, formatted: true, tags: ["montage"], viewingDate: DATE, viewFormat: "Cinema", audio: "Original audio"
        });
        expect(state.drafts).toEqual({});
        expect(errors).toEqual([]);
    });
}
