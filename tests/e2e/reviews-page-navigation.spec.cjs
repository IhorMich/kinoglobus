"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const ID = 992840;
const SERIES_ID = 1000000000000 + ID;
const DRAFT_ID = ID + 2;
const KEY = "kgReviews.v1";
const EPISODE_TITLE = "Морской журнал";
const EPISODE_TEXT = "**Сильная сцена** с <em>поворотом</em>.";
const FRAGMENT = "Решение капитана";
const DRAFT_TITLE = "Письма из порта";
const DRAFT_TEXT = "Черновик готов к сохранению.";

function movie(id, title, details = {}) {
    return {id, title, adult: false, release_date: "2020-06-01", ...details};
}

function review(film, updatedAt, note) {
    return {film, updatedAt, note};
}

test("FT-06.10 Reviews page filters and reads saved reviews separately from drafts", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const film = movie(ID, "Ёлки на берегу", {original_title: "Winter Shore"});
    const oldFilm = movie(ID + 1, "Тихая бухта");
    const draftFilm = movie(DRAFT_ID, DRAFT_TITLE);
    const series = movie(SERIES_ID, EPISODE_TITLE, {media_type: "tv"});
    const episode = {episode_number: 1, name: "Отплытие"};
    const seed = {
        reviews: {
            [`film:${ID}`]: review(film, "2024-06-05T12:00:00Z", {text: "Рецензия на фильм", rating: 4}),
            [`film:${oldFilm.id}`]: review(oldFilm, "2023-02-01T12:00:00Z", {text: "Ранняя рецензия"}),
            [`series:${SERIES_ID}`]: review(series, "2025-03-08T12:00:00Z", {text: "Рецензия на сериал", rating: 3}),
            [`episode:${SERIES_ID}:1:1`]: review({...series, _episodeLog: {series, episode, season: 1}},
                "2026-03-04T12:00:00Z", {text: EPISODE_TEXT, rating: 5, spoiler: true, formatted: true, fragments: [FRAGMENT]})
        },
        drafts: {
            [`film:${DRAFT_ID}`]: review(draftFilm, "2026-06-03T12:00:00Z", {text: DRAFT_TEXT})
        }
    };
    await page.addInitScript(({origin, seed, storage}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (localStorage.getItem("ft0610Initialized")) return;
        localStorage.setItem("kgCinemaDiaryHideSpoilers", "true");
        localStorage.setItem(storage, JSON.stringify(seed));
        localStorage.setItem("ft0610Initialized", "1");
    }, {origin: LOCAL_ORIGIN, seed, storage: KEY});

    const list = page.locator("#kg-reviews[open]");
    const reader = page.locator("#kg-review-reader[open]");
    const editor = page.locator("#kg-review-editor[open]");
    const entries = list.locator("[data-rv-list] .kg-rv-preview-open");
    const subjects = entries.locator(".kg-rv-meta > strong");
    const filter = type => list.locator(`[data-rv-filter="${type}"]`);
    const search = list.getByRole("searchbox", {name: "Поиск по рецензиям"});
    const records = () => page.evaluate(storage => JSON.parse(localStorage.getItem(storage)), KEY);

    async function openReviews() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.evaluate(() => window.KGStartDemoSession("", "MOVEN FT06 Reviews"));
        await page.locator('#kg-profile[open] [data-profile-action="notes"]').click();
        await expect(list.getByRole("heading", {name: "Мои рецензии", exact: true})).toBeVisible();
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openReviews();
    await expect(list.locator("[data-rv-total]")).toHaveText("4");
    await expect(list.locator("[data-rv-average]")).toHaveText("★ 8");
    await expect(list.locator("[data-rv-episodes]")).toHaveText("1");
    await expect(list.locator("[data-rv-drafts]")).toContainText(DRAFT_TITLE);
    await list.locator("[data-rv-all]").click();
    await expect(filter("all").locator("small")).toHaveText("5");
    await expect(filter("drafts").locator("small")).toHaveText("1");
    await expect(entries).toHaveCount(5);
    console.log("PASS: The full list separates drafts, saved counts, episode counts and average rating");

    await filter("films").click();
    await expect(subjects).toHaveText([film.title, oldFilm.title]);
    await list.locator("[data-rv-sort]").click();
    await expect(subjects).toHaveText([oldFilm.title, film.title]);
    await search.fill("ЕЛКИ");
    await expect(subjects).toHaveText([film.title]);
    await filter("episodes").click();
    await expect(list.locator(".kg-rv-empty")).toHaveText("Ничего не найдено");
    await search.fill(episode.name.toUpperCase());
    await expect(subjects).toHaveText([EPISODE_TITLE]);
    console.log("PASS: Media filters, date sorting and normalized search compose and recover from no matches");

    const opener = list.getByRole("button", {name: `Читать рецензию: ${EPISODE_TITLE}`, exact: true});
    await expect(opener).toContainText("Текст будет скрыт до раскрытия спойлера.");
    await expect(opener).not.toContainText("Сильная сцена");
    await opener.click();
    await expect(reader.locator(".kg-rv-body")).toBeHidden();
    await reader.getByText("Показать спойлер", {exact: true}).click();
    await expect(reader.locator(".kg-rv-body b")).toHaveText("Сильная сцена");
    await expect(reader.locator(".kg-rv-body")).toHaveText("Сильная сцена с <em>поворотом</em>.");
    await expect(reader.locator(".kg-rv-body em")).toHaveCount(0);
    await expect(reader.locator(".kg-re-fragment p")).toBeHidden();
    await reader.getByText("Скрытый фрагмент", {exact: true}).click();
    await expect(reader.locator(".kg-re-fragment p")).toHaveText(FRAGMENT);
    await reader.locator("[data-rv-reader-back]").click();
    await expect(reader).toHaveCount(0);
    await expect(opener).toBeFocused();
    console.log("PASS: The episode reader masks spoilers, renders only supported formatting and returns focus to its card");

    await search.fill("");
    await expect(search).toHaveValue("");
    await filter("drafts").click();
    await expect(subjects).toHaveText([DRAFT_TITLE]);
    await entries.click();
    await expect(editor.locator("#kg-re-body")).toHaveValue(DRAFT_TEXT);
    await editor.locator('header button[type="submit"]').click();
    await expect(editor).toHaveCount(0);
    await expect(list.locator(".kg-rv-empty")).toHaveText("У вас пока нет черновиков.");
    await expect(filter("drafts")).toHaveAttribute("aria-pressed", "true");
    await expect(list.locator("[data-rv-total]")).toHaveText("5");
    const saved = await records();
    expect(saved.drafts).toEqual({});
    expect(saved.reviews[`film:${DRAFT_ID}`].note.text).toBe(DRAFT_TEXT);
    for (const [id, record] of Object.entries(seed.reviews)) expect(saved.reviews[id]).toEqual(record);
    console.log("PASS: Saving from the draft filter refreshes the open collection without affecting existing reviews");

    await page.reload({waitUntil: "domcontentloaded"});
    await openReviews();
    await expect(list.locator("[data-rv-total]")).toHaveText("5");
    await search.fill(DRAFT_TITLE);
    await expect(subjects).toHaveText([DRAFT_TITLE]);
    await list.getByRole("button", {name: `Читать рецензию: ${DRAFT_TITLE}`, exact: true}).click();
    await expect(reader.locator(".kg-rv-body")).toHaveText(DRAFT_TEXT);
    expect(await records()).toEqual(saved);
    expect(errors).toEqual([]);
    console.log("PASS: Reload keeps the promoted review readable and leaves no draft behind");
});
