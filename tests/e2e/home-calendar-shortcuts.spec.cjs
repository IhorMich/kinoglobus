"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock} = require("../helpers/playwright-http-mock.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

const today = "2026-12-10";
const nextDate = "2026-12-11";

async function expectDateTile(tile) {
    await expect(tile).toBeVisible();
    await expect(tile).toHaveCSS("height", "44px");
    await expect(tile).toHaveCSS("border-radius", "8px");
    await expect(tile).toHaveCSS("font-size", "14px");
}

test("HOME-DESIGN-10 Movie and TV calendar shortcuts", async ({page, context}) => {
    test.setTimeout(80000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context);
    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem("kgGlobeQuality", "economy");
            localStorage.setItem("tmdbKey", JSON.stringify(key));
        }
    }, API_KEY);
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.clock.setFixedTime(new Date(today + "T12:00:00+01:00"));
    await page.goto("/", {waitUntil: "domcontentloaded"});
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 20000});

    const movie = page.locator('#kg-home-releases [aria-labelledby="kg-release-digital-title"] [data-release-action="calendar"]');
    const series = page.locator('#kg-series-hub .kg-sh-schedule [data-release-action="calendar"]');
    const calendar = page.locator("#kg-personal-calendar[open]");
    await expect(movie).toHaveAccessibleName("Открыть календарь");
    await expect(movie).toHaveCSS("width", "44px");
    async function openCalendar(button) {
        // Keep the 44px shortcut clear of the sticky header and bottom bar.
        await button.evaluate(node => node.scrollIntoView({block:"center", behavior:"instant"}));
        await button.click({trial:true});
        await button.click();
    }
    await openCalendar(movie);
    await expect(calendar).toHaveAccessibleName("Мой календарь");
    const expand = calendar.locator("[data-mc-expand]");
    const date = value => calendar.locator(`[data-mc-date="${value}"]`);
    await expectDateTile(date(today));
    await expect(date(today)).toHaveAttribute("aria-current", "date");
    await expect(expand).toHaveAttribute("aria-controls", "kg-mc-grid");
    await expect(expand).toHaveAttribute("aria-expanded", "true");
    await expand.press("Enter");
    await expect(expand).toBeFocused();
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expect(calendar.locator("[data-mc-date]")).toHaveCount(7);
    await date(nextDate).press("Enter");
    await expect(date(nextDate)).toBeFocused();
    await expect(date(nextDate)).toHaveAttribute("aria-pressed", "true");
    expect(await calendar.locator("#kg-mc-grid").evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
    await calendar.locator("[data-mc-back]").click();
    await expect(calendar).toHaveCount(0);
    await expect(movie).toBeFocused();

    await page.locator("#kg-mode-series").click();
    const period = page.locator("#kg-series-hub .kg-sh-schedule [data-sh-period]");
    await expect(period).toContainText("Неделя");
    await expect(series).toHaveAccessibleName("Открыть календарь");
    await expect(series).toHaveCSS("width", "44px");
    const header = page.locator("#kg-series-hub .kg-sh-schedule .kg-sh-heading");
    expect(await header.evaluate(node => {
        const title = node.querySelector("h3").getBoundingClientRect();
        const actions = node.querySelector(".kg-sh-schedule-actions").getBoundingClientRect();
        return title.right <= actions.left && actions.right <= node.getBoundingClientRect().right;
    })).toBe(true);
    await openCalendar(series);
    await expect(calendar).toHaveAccessibleName("Мой календарь");
    await expectDateTile(date(today));
    await expect(date(today)).toHaveAttribute("aria-pressed", "true");
    await calendar.locator("[data-mc-back]").click();
    await expect(calendar).toHaveCount(0);
    await expect(series).toBeFocused();
    await expect(period).toContainText("Неделя");
    await period.click();
    await expect(period).toContainText("Месяц");
    expect(errors).toEqual([]);
});
