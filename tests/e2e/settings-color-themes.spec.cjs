"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const THEMES = ["midnight", "steel", "cinematic", "oled", "golden-age", "cinema-amber"];
const DEFAULT_THEME = "midnight";
const FINAL_THEME = "cinema-amber";

test("FT-09.02 Color themes apply distinct palettes, persist the selection, and recover from an unknown stored theme", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const root = page.locator("html");
    const settings = page.locator("#settings[open]");
    const buttons = settings.locator("[data-kgs-theme]");
    const opener = page.locator('[data-path="nastrojki"]').filter({visible: true});
    const close = settings.locator("[data-kgs-close]");
    const buttonFor = theme => settings.locator(`[data-kgs-theme="${theme}"]`);
    const readStored = () => page.evaluate(() => JSON.parse(localStorage.getItem("kgAppTheme")));

    async function openSettings() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await opener.click();
        await expect(settings.getByRole("group", {name: "Тема оформления"})).toBeVisible();
    }

    async function expectSelected(theme) {
        await expect(root).toHaveAttribute("data-kg-theme", theme);
        await expect(settings.locator('[data-kgs-theme][aria-pressed="true"]')).toHaveCount(1);
        await expect(buttonFor(theme)).toHaveAttribute("aria-pressed", "true");
        await expect(buttonFor(theme).locator("[data-kgs-theme-current]")).toBeVisible();
        await expect(settings.locator("[data-kgs-theme-current]:visible")).toHaveCount(1);
    }

    async function readPalette() {
        return settings.evaluate(element => {
            const palette = getComputedStyle(document.documentElement);
            return {
                canvas: palette.getPropertyValue("--kg-canvas-obsidian").trim(),
                accent: palette.getPropertyValue("--kg-primary-container").trim(),
                header: getComputedStyle(element.querySelector(":scope > header")).backgroundColor,
            };
        });
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openSettings();
    await expect(buttons).toHaveCount(THEMES.length);
    await expectSelected(DEFAULT_THEME);
    const initialPalette = await readPalette();
    console.log("PASS: Settings show all six themes and exactly one default selection");

    const palettes = new Map();
    for (const theme of THEMES) {
        await buttonFor(theme).click();
        await expectSelected(theme);
        expect(await readStored()).toBe(theme);
        const palette = await readPalette();
        expect(palette.canvas).toMatch(/^\d+\s+\d+\s+\d+$/);
        expect(palette.accent).toMatch(/^\d+\s+\d+\s+\d+$/);
        const headerColor = `rgb(${palette.canvas.split(/\s+/).join(", ")})`;
        await expect.poll(async () => (await readPalette()).header).toBe(headerColor);
        palettes.set(theme, {...palette, header: headerColor});
    }
    expect(new Set([...palettes.values()].map(({canvas, accent}) => `${canvas}/${accent}`)).size).toBe(THEMES.length);
    console.log("PASS: All six selections apply distinct palettes to the app and style the settings header");

    await close.click();
    await expect(settings).toHaveCount(0);
    await expect(root).toHaveAttribute("data-kg-theme", FINAL_THEME);
    expect((await page.reload({waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openSettings();
    await expectSelected(FINAL_THEME);
    expect(await readStored()).toBe(FINAL_THEME);
    await expect.poll(readPalette).toEqual(palettes.get(FINAL_THEME));
    console.log("PASS: The selected theme and rendered palette survive closing and reloading settings");

    await page.evaluate(() => localStorage.setItem("kgAppTheme", JSON.stringify("unknown-test-theme")));
    expect((await page.reload({waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openSettings();
    await expectSelected(DEFAULT_THEME);
    await expect.poll(readPalette).toEqual(initialPalette);
    await buttonFor("steel").click();
    await expectSelected("steel");
    expect(await readStored()).toBe("steel");
    expect(errors).toEqual([]);
    console.log("PASS: An unknown stored theme falls back to the default and a valid selection can be saved again");
});
