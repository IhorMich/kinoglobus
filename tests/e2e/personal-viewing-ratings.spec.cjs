"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const ID = 992810;
const SERIES_ID = 1000000000000 + ID;
const EPISODE_KEY = `${SERIES_ID}:1:1`;
const NOTES = "kgCinemaDiaryNotes";
const EPISODE_NOTES = `kgSeries.episodeNotes.v1.${ID}`;

test("FT-06.07 Personal scores stay independent and restore catalog scores when cleared", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const film = {
        id: ID, title: "Зимний рейс", adult: false, release_date: "2020-06-01",
        watchDate: "2024-08-15", watchedAt: "2024-08-15T17:30:00.000Z",
        watchTime: "19:30", watchTimeKnown: true, vote_average: 7.2, runtime: 95
    };
    const series = {
        id: SERIES_ID, title: "Морской журнал", adult: false, release_date: "2021-08-01",
        vote_average: 6.4
    };
    const episode = {episode_number: 1, name: "Отплытие", vote_average: 8.3, runtime: 40};
    await page.addInitScript(({origin, film, series, episode, episodeNotes}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (localStorage.getItem("ft0607Initialized")) return;
        localStorage.setItem("watched", JSON.stringify([film]));
        localStorage.setItem("seen", JSON.stringify([film.id]));
        localStorage.setItem(`kgSeries.episodes.v1.${film.id}`, JSON.stringify(["1:1"]));
        localStorage.setItem(episodeNotes, JSON.stringify({
            "1:1": {series, episode, season: 1, rating: 3.5, date: "2024-09-10", text: "Запись об эпизоде", diary: true}
        }));
        localStorage.setItem("ft0607Initialized", "1");
    }, {origin: LOCAL_ORIGIN, film, series, episode, episodeNotes: EPISODE_NOTES});

    const history = page.locator("#kg-viewing-history[open]");
    const sheet = page.locator("#kg-viewing-note[open]");
    const star = value => sheet.getByRole("button", {name: `Оценка ${value} из 10`, exact: true});
    const submit = sheet.locator('button[type="submit"]');
    const score = id => history.locator(`[data-vh-open="${id}"] .kg-vh-score`);
    const edit = id => history.locator(`[data-vh-edit="${id}"]`).click();
    const state = () => page.evaluate(({notes, episodeNotes}) => ({
        film: JSON.parse(localStorage.getItem(notes)),
        episode: JSON.parse(localStorage.getItem(episodeNotes)),
        watched: JSON.parse(localStorage.getItem("watched"))
    }), {notes: NOTES, episodeNotes: EPISODE_NOTES});

    async function openHistory() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.evaluate(() => window.KGStartDemoSession("", "MOVEN FT06 Ratings"));
        await page.locator('#kg-profile[open] [data-profile-action="history"]').click();
        await expect(history.locator("[data-vh-open]")).toHaveCount(2);
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openHistory();
    await expect(score(ID)).toHaveAttribute("aria-label", "Рейтинг TMDb: 7,2");
    await expect(score(EPISODE_KEY)).toHaveAttribute("aria-label", "Личная оценка: 7");
    const initial = await state();
    await edit(ID);
    await expect(sheet.locator('input[name="date"]')).toHaveValue(film.watchDate);
    await expect(star(9)).toHaveAttribute("aria-pressed", "false");
    await star(9).click();
    await expect(star(9)).toHaveAttribute("aria-pressed", "true");
    await expect(sheet.locator("[data-rating-word]")).toHaveText("Отлично");
    expect(await state()).toEqual(initial);
    await sheet.locator(".kg-vn-close").click();
    await expect(sheet).toHaveCount(0);
    await expect(score(ID)).toHaveAttribute("aria-label", "Рейтинг TMDb: 7,2");
    console.log("PASS: Rating selection stays in the editor until saved and cancellation preserves the catalog rating");

    await edit(ID);
    await expect(star(9)).toHaveAttribute("aria-pressed", "false");
    await star(9).click();
    await page.evaluate(notesKey => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
            if (this === localStorage && key === notesKey) {
                Storage.prototype.setItem = original;
                throw new DOMException("Test rating write failure", "QuotaExceededError");
            }
            return original.call(this, key, value);
        };
    }, NOTES);
    await submit.click();
    await expect(sheet.locator("[data-note-status]")).toContainText("Не удалось сохранить запись");
    await expect(star(9)).toHaveAttribute("aria-pressed", "true");
    await expect(score(ID)).toHaveAttribute("aria-label", "Рейтинг TMDb: 7,2");
    expect(await state()).toEqual(initial);
    await submit.click();
    await expect(sheet).toHaveCount(0);
    await expect(score(ID)).toHaveAttribute("aria-label", "Личная оценка: 9");
    await expect(score(EPISODE_KEY)).toHaveAttribute("aria-label", "Личная оценка: 7");
    expect((await state()).film[ID]).toMatchObject({
        rating: 4.5, date: film.watchDate, time: film.watchTime, timeKnown: true,
        completedAt: film.watchedAt
    });
    console.log("PASS: A failed film rating write leaves the old history intact and retry stores 9 out of 10 as 4.5");

    await edit(EPISODE_KEY);
    await expect(star(7)).toHaveAttribute("aria-pressed", "true");
    await star(7).click();
    await expect(star(7)).toHaveAttribute("aria-pressed", "false");
    await submit.click();
    await expect(sheet).toHaveCount(0);
    await expect(score(EPISODE_KEY)).toHaveAttribute("aria-label", "Рейтинг TMDb: 8,3");
    await expect(score(ID)).toHaveAttribute("aria-label", "Личная оценка: 9");
    const saved = await state();
    expect(saved.episode["1:1"]).toMatchObject({rating: 0, text: "Запись об эпизоде"});
    expect(saved.watched).toEqual(initial.watched);
    console.log("PASS: Clearing only the episode rating restores its own TMDb score and preserves both records");

    await page.reload({waitUntil: "domcontentloaded"});
    await openHistory();
    await expect(score(ID)).toHaveAttribute("aria-label", "Личная оценка: 9");
    await expect(score(EPISODE_KEY)).toHaveAttribute("aria-label", "Рейтинг TMDb: 8,3");
    expect(await state()).toEqual(saved);
    expect(errors).toEqual([]);
    console.log("PASS: Reload restores the updated film rating and cleared episode rating independently");
});
