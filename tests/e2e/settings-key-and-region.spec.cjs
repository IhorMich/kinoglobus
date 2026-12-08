"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

test("FT-09.01 General settings save the TMDB key and watch region and retry a failed connection check", async ({page, context}) => {
    test.setTimeout(90000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const catalog = createCatalogHttpMock();
    let failConfiguration = false;
    await installHttpMock(context, {
        mock: {
            dispatch(request) {
                const url = new URL(request.url);
                if (failConfiguration && url.pathname === "/3/configuration" && url.searchParams.get("api_key") === API_KEY) {
                    failConfiguration = false;
                    return {
                        status: 503,
                        headers: {"content-type": "application/json"},
                        body: JSON.stringify({status_message: "Fixture unavailable"}),
                    };
                }
                return catalog.dispatch(request);
            },
        },
    });
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const opener = page.locator('[data-path="nastrojki"]').filter({visible: true});
    const settings = page.locator("#settings[open]");
    const token = settings.locator("#kgs-token");
    const save = settings.locator("[data-kgs-save]");
    const check = settings.locator("[data-kgs-check]");
    const message = settings.locator("[data-kgs-message]");
    const savedStatus = settings.locator("[data-kgs-status]");
    const region = settings.locator("#kgs-watch-region");
    const readKey = () => page.evaluate(() => JSON.parse(localStorage.getItem("tmdbKey") || "null"));

    async function openSettings() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await opener.click();
        await expect(settings.locator("#kgs-title")).toBeVisible();
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openSettings();
    await expect(savedStatus).toHaveText("Ключ не добавлен");
    await check.click();
    await expect(message).toHaveText("Сначала добавьте ключ TMDB.");
    await token.fill("   ");
    await save.click();
    await expect(message).toHaveText("Введите новый ключ TMDB перед сохранением.");
    expect(await readKey()).toBeNull();
    console.log("PASS: Settings open from the main header and missing or blank keys are handled without saving");

    await token.fill(API_KEY);
    await expect(token).toHaveAttribute("type", "password");
    await settings.locator("[data-kgs-visibility]").click();
    await expect(token).toHaveAttribute("type", "text");
    await settings.locator("[data-kgs-visibility]").click();
    await save.click();
    await expect(token).toHaveValue("");
    await expect(token).toHaveAttribute("type", "password");
    await expect(savedStatus).toHaveText("Ключ сохранён");
    expect(await readKey()).toBe(API_KEY);
    console.log("PASS: A test key is masked, saved, and cleared from the input");

    failConfiguration = true;
    await check.click();
    await expect(message).toHaveText("TMDB недоступен, попробуйте ещё раз.");
    expect(await readKey()).toBe(API_KEY);
    await check.click();
    await expect(message).toHaveText("TMDB ответил успешно — соединение работает.");
    console.log("PASS: The mocked TMDB connection reports HTTP 503 and succeeds on retry without replacing the key");

    await expect(region).toHaveValue("auto");
    await region.selectOption("PL");
    await expect(settings.locator("#kgs-watch-region-note")).toHaveText("Регион для блока «Где смотреть»: Польша.");
    await settings.locator("[data-kgs-close]").click();
    await expect(settings).toHaveCount(0);
    await page.reload({waitUntil: "domcontentloaded"});
    await openSettings();
    await expect(region).toHaveValue("PL");
    await expect(savedStatus).toHaveText("Ключ сохранён");
    await expect(token).toHaveValue("");
    await expect(token).toHaveAttribute("type", "password");
    expect(await readKey()).toBe(API_KEY);
    expect(errors).toEqual([]);
    console.log("PASS: The selected watch region and saved test key survive closing and reloading settings");
});
