"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const JULY = 992850;
const FESTIVAL = 992851;
const AUGUST = 992852;
const UNDATED = 992853;
const DAY = "2024-08-20";
const INITIAL_NOTE = "Фестивальный сеанс";
const UPDATED = "Фестивальный сеанс с обсуждением";

function movie(id, title, viewed, details = {}) {
    return {
        id, title, adult: false, release_date: "2020-06-01",
        watchedAt: `${viewed}T12:00:00.000Z`, ...details
    };
}

test("FT-06.11 Cinema diary uses saved viewing dates and combines day and category filters", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const july = movie(JULY, "Тихая пристань", "2024-07-10");
    const festival = movie(FESTIVAL, "Ночной фестиваль", "2024-06-10");
    const august = movie(AUGUST, "Маяк", "2024-08-20", {watchDate: DAY});
    const undated = movie(UNDATED, "По ту сторону", "2024-07-12", {watchDateUnknown: true});
    await page.addInitScript(({origin, films, noteFilm, day, noteText}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (localStorage.getItem("ft0611Initialized")) return;
        localStorage.setItem("watched", JSON.stringify(films));
        localStorage.setItem("seen", JSON.stringify(films.map(film => film.id)));
        localStorage.setItem("kgCinemaDiaryNotes", JSON.stringify({
            [noteFilm.id]: {film: noteFilm, text: noteText, date: day, rating: 5, festival: true, diary: true}
        }));
        localStorage.setItem("ft0611Initialized", "1");
    }, {origin: LOCAL_ORIGIN, films: [july, festival, august, undated], noteFilm: festival, day: DAY, noteText: INITIAL_NOTE});

    const diary = page.locator("#kg-diary[open]");
    const sheet = page.locator("#kg-viewing-note[open]");
    const month = diary.locator("input[type=month]");
    const day = value => diary.locator(`[data-day="${value}"]`);
    const filter = value => diary.locator(`[data-filter="${value}"]`);
    const tab = value => diary.locator(`[data-source="${value}"]`);
    const names = diary.locator("[data-entries] .kg-diary-film-name");
    const card = id => diary.locator(`[data-entries] article:has([data-film-select="${id}"])`);
    const monthly = diary.locator("[data-month-label]");
    const storage = () => page.evaluate(() => ({
        watched: JSON.parse(localStorage.getItem("watched")),
        notes: JSON.parse(localStorage.getItem("kgCinemaDiaryNotes"))
    }));

    async function openDiary() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.evaluate(() => window.KGStartDemoSession("", "MOVEN FT06 Diary"));
        await page.locator('#kg-profile[open] [data-profile-action="diary"]').click();
        await expect(diary.locator("#kg-diary-title")).toBeVisible();
    }

    async function selectMonth(value) {
        await month.fill(value);
        await month.press("Tab");
        await expect(month).toHaveValue(value);
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openDiary();
    await expect(diary.locator("[data-stat=watched]")).toHaveText("4");
    await expect(month).toHaveValue("2024-08");
    await expect(monthly).toContainText("август 2024");
    await expect(monthly).toContainText("· 2");
    await expect(card(UNDATED).locator("[data-date]")).toHaveText("Дата не указана");
    await expect(diary.locator("[data-entries] h2").last()).toHaveText("Без даты");
    await expect(card(FESTIVAL).locator("blockquote")).toHaveText(INITIAL_NOTE);
    console.log("PASS: The diary uses the saved note date and leaves an unknown date out of monthly counts");

    await diary.locator(".kg-diary-toggle").click();
    await expect(day(DAY)).toHaveAttribute("data-level", "2");
    await day(DAY).click();
    await expect(day(DAY)).toHaveAttribute("aria-pressed", "true");
    await expect(names).toHaveText([festival.title, august.title]);
    await filter("festival").click();
    await expect(names).toHaveText([festival.title]);
    await day("2024-08-21").click();
    await expect(diary.locator("[data-entries]")).toContainText("За выбранный период или по фильтру записей нет.");
    await day("2024-08-21").click();
    await expect(names).toHaveText([festival.title]);
    await filter("all").click();
    await selectMonth("2024-07");
    await expect(monthly).toHaveAttribute("aria-pressed", "true");
    await expect(names).toHaveText([july.title]);
    await selectMonth("2024-05");
    await expect(names).toHaveCount(0);
    await monthly.click();
    await expect(names).toHaveCount(4);
    console.log("PASS: Day and category filters combine, and month navigation recovers from empty results");

    const initial = await storage();
    await tab("notes").click();
    await expect(month).toBeHidden();
    await expect(names).toHaveText([festival.title]);
    await diary.locator(`[data-edit="${FESTIVAL}"]`).click();
    await expect(sheet.locator('input[name="date"]')).toHaveValue(DAY);
    await sheet.locator('textarea[name="text"]').fill(UPDATED);
    await sheet.locator('button[type="submit"]').click();
    await expect(sheet).toHaveCount(0);
    await expect(card(FESTIVAL).locator("blockquote")).toHaveText(UPDATED);
    await tab("watched").click();
    await expect(card(FESTIVAL).locator("blockquote")).toHaveText(UPDATED);
    const saved = await storage();
    expect(saved.watched).toEqual(initial.watched);
    expect(saved.notes[FESTIVAL]).toMatchObject({text: UPDATED, date: DAY, festival: true, rating: 5});
    console.log("PASS: Editing from diary notes refreshes both tabs and preserves the viewing mark");

    await page.reload({waitUntil: "domcontentloaded"});
    await openDiary();
    await expect(card(FESTIVAL).locator("blockquote")).toHaveText(UPDATED);
    await expect(month).toHaveValue("2024-08");
    await expect(monthly).toContainText("· 2");
    expect(await storage()).toEqual(saved);
    expect(errors).toEqual([]);
    console.log("PASS: Reload restores the updated diary note, date and month totals");
});
