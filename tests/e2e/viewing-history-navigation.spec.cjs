"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const NEWEST = 992780;
const OLDEST = 992781;
const UNDATED = 992782;
const NOTE = "Первая запись о фильме";
const UPDATED = "Заметка обновлена из истории";

function movie(id, title, watchedAt, details = {}) {
    return {
        id, title, watchedAt, adult: false, release_date: "2020-06-01",
        runtime: 60, ...details
    };
}

test("FT-06.06 Viewing history combines search, filters, sorting and pagination", async ({page, context}) => {
    test.setTimeout(90000);
    const newest = movie(NEWEST, "Ёлки на берегу", "2026-01-15", {original_title: "Winter at the Shore"});
    const oldest = movie(OLDEST, "Тихая бухта", "2023-08-03");
    const undated = movie(UNDATED, "Ночной маяк", null, {runtime: 0, watchDateUnknown: true});
    const middle = Array.from({length: 11}, (_, index) =>
        movie(992790 + index, `Архивный фильм ${index + 1}`, `2024-02-${String(index + 1).padStart(2, "0")}`)
    );
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(({origin, films, noteFilm, noteText}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (localStorage.getItem("ft0606Initialized")) return;
        localStorage.setItem("watched", JSON.stringify(films));
        localStorage.setItem("seen", JSON.stringify(films.map(film => film.id)));
        localStorage.setItem("kgCinemaDiaryNotes", JSON.stringify({
            [noteFilm.id]: {film: noteFilm, text: noteText, date: noteFilm.watchedAt, diary: true}
        }));
        localStorage.setItem("ft0606Initialized", "1");
    }, {origin: LOCAL_ORIGIN, films: [newest, oldest, undated, ...middle], noteFilm: newest, noteText: NOTE});

    const history = page.locator("#kg-viewing-history[open]");
    const rows = history.locator("[data-vh-open]");
    const row = id => history.locator(`[data-vh-open="${id}"]`);
    const filter = type => history.locator(`[data-vh-filter="${type}"]`);
    const year = value => history.locator(`[data-vh-year="${value}"]`);
    const search = history.getByRole("searchbox");
    const form = page.locator("#kg-viewing-note[open]");

    async function openHistory() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.evaluate(() => window.KGStartDemoSession("", "MOVEN FT06 History"));
        await page.locator('#kg-profile[open] [data-profile-action="history"]').click();
        await expect(history.getByRole("heading", {name: "История просмотров", exact: true})).toBeVisible();
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openHistory();
    await expect(history.locator("[data-vh-total]")).toHaveText("14");
    await expect(history.locator("[data-vh-runtime]")).toHaveText("13 ч");
    await expect(rows).toHaveCount(12);
    await expect(rows.first()).toHaveAttribute("data-vh-open", String(NEWEST));
    await expect(history.locator("[data-vh-page-count]")).toHaveText("Показано 12 из 14");
    await history.locator(".kg-vh-main").evaluate(main => { main.scrollTop = main.scrollHeight; });
    await expect(rows).toHaveCount(14);
    await expect(history.locator("[data-vh-page-percent]")).toHaveText("100%");
    await expect(rows.nth(12)).toHaveAttribute("data-vh-open", String(OLDEST));
    await expect(rows.last()).toHaveAttribute("data-vh-open", String(UNDATED));
    await expect(history.locator(".kg-vh-month").last().getByRole("heading")).toHaveText("Без даты");
    await expect(row(UNDATED)).toContainText("Дата не указана");
    console.log("PASS: The full count, known runtime, pagination and undated group agree");

    await history.locator("[data-vh-sort]").click();
    await expect(history.locator("[data-vh-sort]")).toContainText("Сначала старые");
    await expect(rows.first()).toHaveAttribute("data-vh-open", String(OLDEST));
    await year("2024").click();
    await expect(year("2024")).toHaveAttribute("aria-pressed", "true");
    await expect(rows).toHaveCount(11);
    await expect(rows.first()).toHaveAttribute("data-vh-open", String(middle[0].id));
    await expect(rows.last()).toHaveAttribute("data-vh-open", String(middle[10].id));
    await search.fill("елки");
    await expect(history.locator(".kg-vh-empty")).toHaveText("Ничего не найдено");
    await expect(history.locator("[data-vh-total]")).toHaveText("14");
    await year("").click();
    await expect(rows).toHaveCount(1);
    await expect(row(NEWEST)).toBeVisible();
    await search.fill("WINTER AT THE SHORE");
    await expect(rows).toHaveCount(1);
    await expect(row(NEWEST)).toBeVisible();
    console.log("PASS: Sort, year and normalized title search compose and allow recovery from zero matches");

    await search.fill("");
    await filter("notes").click();
    await expect(rows).toHaveCount(1);
    await expect(history.locator(".kg-vh-quote span").last()).toHaveText(NOTE);
    await history.locator(`[data-vh-edit="${NEWEST}"]`).click();
    await expect(form.locator('textarea[name="text"]')).toHaveValue(NOTE);
    await form.locator('textarea[name="text"]').fill(UPDATED);
    await form.locator('button[type="submit"]').click();
    await expect(form).toHaveCount(0);
    await expect(filter("notes")).toHaveAttribute("aria-pressed", "true");
    await expect(history.locator(".kg-vh-quote span").last()).toHaveText(UPDATED);
    await expect(rows).toHaveCount(1);
    console.log("PASS: Editing from history refreshes the open notes filter and preserves the viewing row");

    await page.reload({waitUntil: "domcontentloaded"});
    await openHistory();
    await expect(filter("all")).toHaveAttribute("aria-pressed", "true");
    await expect(history.locator("[data-vh-total]")).toHaveText("14");
    await expect(rows).toHaveCount(12);
    await filter("notes").click();
    await expect(rows).toHaveCount(1);
    await expect(history.locator(".kg-vh-quote span").last()).toHaveText(UPDATED);
    expect(errors).toEqual([]);
    console.log("PASS: Reload restores persisted history and the edited note with fresh navigation state");
});
