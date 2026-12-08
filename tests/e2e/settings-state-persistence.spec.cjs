"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

const watched = {id: 910001, title: "Итальянский фронтир", adult: false, cc: "IT",
    countries: ["IT"], watchDate: "2026-01-03"};
const bookmark = {id: 910002, title: "Закладка для проверки", adult: false};
const records = {
    tmdbKey: API_KEY,
    watched: [watched],
    seen: [watched.id],
    visited: {IT: 1},
    lastCC: "IT",
    kgBookmarks: [bookmark.id],
    kgBookmarkFilms: {[bookmark.id]: bookmark}
};
const changed = {theme: "steel", region: "PL", subtitles: "off", volume: "37",
    haptics: "false", graphics: "balanced", reel: "projection", reelSound: "off", mode: "surprise"};
const defaults = {theme: "midnight", region: "auto", subtitles: "auto", volume: "100",
    haptics: "true", graphics: "maximum", reel: "35mm", reelSound: "auto", mode: "filters"};

async function openSettings(page) {
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await page.locator('[data-path="nastrojki"]:visible').first().click();
    const settings = page.locator("#settings[open]");
    await expect(settings.locator("#kgs-title")).toBeVisible();
    return settings;
}

async function expectSettings(page, settings, values) {
    await expect(page.locator("html")).toHaveAttribute("data-kg-theme", values.theme);
    await expect(settings.locator(`[data-kgs-theme="${values.theme}"]`)).toHaveAttribute("aria-pressed", "true");
    await expect(settings.locator("#kgs-watch-region")).toHaveValue(values.region);
    await expect(settings.locator("#kgs-trailer-subtitles")).toHaveValue(values.subtitles);
    await expect(settings.locator("#kgs-volume")).toHaveValue(values.volume);
    await expect(settings.locator("[data-kgs-fx]")).toHaveAttribute("aria-checked", values.haptics);
    await expect(settings.locator(`[data-kgs-graphics="${values.graphics}"]`)).toHaveAttribute("aria-checked", "true");
    await expect(settings.locator(`[data-kgs-reel-style="${values.reel}"]`)).toHaveAttribute("aria-checked", "true");
    await expect(settings.locator("[data-kgs-reel-sound-select]")).toHaveValue(values.reelSound);
    await expect(settings.locator(`[data-kgs-mode="${values.mode}"]`)).toHaveAttribute("aria-pressed", "true");
}

async function reset(page, settings, accept) {
    const confirmation = page.waitForEvent("dialog");
    const click = settings.locator("[data-kgs-reset]").click();
    const dialog = await confirmation;
    const type = dialog.type();
    const message = dialog.message();
    if (accept) await dialog.accept();
    else await dialog.dismiss();
    await click;
    expect(type).toBe("confirm");
    expect(message).toBe("Вернуть настройки к значениям по умолчанию? История, закладки и ключ TMDB сохранятся.");
}

function readRecords(page) {
    return page.evaluate(keys => Object.fromEntries(keys.map(key =>
        [key, JSON.parse(localStorage.getItem(key))]
    )), Object.keys(records));
}

test("FT-09.10 settings survive closing the page and reset leaves saved records intact", async ({page, context}) => {
    test.setTimeout(120000);
    const errors = [];
    context.on("weberror", error => errors.push(error.error().message));
    await installHttpMock(context);
    await context.addInitScript(({origin, records}) => {
        if (location.origin !== origin || localStorage.getItem("ft0910Initialized")) return;
        for (const [key, value] of Object.entries(records)) {
            localStorage.setItem(key, JSON.stringify(value));
        }
        localStorage.setItem("kgGlobeQuality", "economy");
        localStorage.setItem("ft0910Initialized", "true");
    }, {origin: LOCAL_ORIGIN, records});

    await page.emulateMedia({reducedMotion: "reduce"});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    const initial = await openSettings(page);
    const before = await readRecords(page);
    expect(before).toEqual(records);
    await initial.locator('[data-kgs-theme="steel"]').click();
    await initial.locator("#kgs-watch-region").selectOption("PL");
    await initial.locator("#kgs-trailer-subtitles").selectOption("off");
    await initial.locator("#kgs-volume").fill("37");
    await initial.locator("[data-kgs-fx]").click();
    await initial.locator('[data-kgs-graphics="balanced"]').click();
    await initial.locator('[data-kgs-reel-style="projection"]').click();
    await initial.locator("[data-kgs-reel-sound-select]").selectOption("off");
    await initial.locator('[data-kgs-surprise="find"]').click();
    await expectSettings(page, initial, changed);
    await expect(initial.locator('[data-kgs-surprise="find"]')).toHaveAttribute("aria-pressed", "true");
    await page.close();

    const reopened = await context.newPage();
    await reopened.emulateMedia({reducedMotion: "reduce"});
    expect((await reopened.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    const saved = await openSettings(reopened);
    await expectSettings(reopened, saved, changed);
    await expect(saved.locator('[data-kgs-surprise="find"]')).toHaveAttribute("aria-pressed", "true");
    expect(await readRecords(reopened)).toEqual(before);

    await reset(reopened, saved, false);
    await expectSettings(reopened, saved, changed);
    expect(await readRecords(reopened)).toEqual(before);
    await reset(reopened, saved, true);
    await expectSettings(reopened, saved, defaults);
    expect(await readRecords(reopened)).toEqual(before);

    expect((await reopened.reload({waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expectSettings(reopened, await openSettings(reopened), defaults);
    expect(await readRecords(reopened)).toEqual(before);
    expect(errors).toEqual([]);
});
