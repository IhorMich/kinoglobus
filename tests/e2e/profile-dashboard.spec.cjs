"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const PROFILE = {
    name: "MOVEN Profile",
    registrationName: "MOVEN Profile",
    handle: "@moven_profile",
    country: "PL",
    city: "Варшава",
    status: "На фестивале",
    badges: ["Участник киноклуба"],
    badgesVisible: true,
    banner: "assets/branding/moven-icon-192.png",
    joinedAt: Date.parse("2026-12-01T12:00:00Z"),
};
const FILM = {id: 992860, title: "Январская тишина", media_type: "movie", adult: false, release_date: "2020-01-03"};

test("FT-08.05 Profile dashboard displays local data, updates its counters, and supports navigation", async ({page, context}) => {
    test.setTimeout(90000);
    await installHttpMock(context);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.clock.setFixedTime(new Date("2026-12-08T12:00:00Z"));
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const accountButton = page.locator("#kg-account-open");
    const account = page.locator("#kg-account-dialog[open]");
    const login = page.locator("#kg-login[open]");
    const profile = page.locator("#kg-profile[open]");
    const settings = page.locator("#kg-profile-settings[open]");
    const favorites = page.locator("#kg-favorites[open]");
    const favoriteCount = profile.locator('[data-profile-count="favorites"]');
    const toggleWeek = profile.locator('[data-profile-action="toggle-week"]');

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.evaluate(profile => window.KGProfileStorage.write(profile), PROFILE);
    await accountButton.click();
    await account.locator("[data-kga-mode]").click();
    await login.locator("#kg-login-id").fill("moven-profile@example.test");
    await login.locator("#kg-login-password").fill("Demo-password-08");
    await login.locator("button[type=submit]").click();
    await expect(profile.getByRole("heading", {name: "Личный кабинет"})).toBeVisible();
    await expect(profile.locator("[data-profile-name]")).toHaveText(PROFILE.name);
    await expect(profile.locator("[data-profile-caption]")).toHaveText(PROFILE.handle);
    await expect(profile.locator("[data-profile-city]")).toHaveText("🇵🇱 Польша, Варшава");
    await expect(profile.locator("[data-profile-user-status]")).toHaveText(PROFILE.status);
    await expect(profile.locator("[data-profile-badges]")).toHaveText(PROFILE.badges[0]);
    await expect(profile.locator("[data-profile-avatar]")).toHaveAttribute("src", "assets/interface/default-avatar.svg");
    await expect(profile.locator("[data-profile-cover]")).toBeVisible();
    await expect(profile.locator("[data-profile-cover] img")).toHaveAttribute("src", PROFILE.banner);
    console.log("PASS: The dashboard renders the saved identity, location, status, badge, cover, and default avatar");

    await expect(profile.locator('[data-profile-stat="membership"]')).toHaveText("7");
    await expect(profile.locator('[data-profile-stat="reviews"]')).toHaveText("0");
    await expect(profile.locator('[data-profile-stat="rating"]')).toHaveText("—");
    await expect(profile.locator('[data-profile-rail="movies"]')).toContainText("Просмотренные фильмы появятся здесь.");
    await expect(profile.locator('[data-profile-rail="series"]')).toContainText("Просмотренные сериалы появятся здесь.");
    await expect(favoriteCount).toHaveText("0");
    expect(await page.evaluate(film => window.KGFavorites.toggle(film), FILM)).toBe(true);
    await expect(favoriteCount).toHaveText("1");
    await profile.locator('[data-profile-action="favorites"]').click();
    await expect(favorites.getByRole("heading", {name: "Любимые", level: 1})).toBeVisible();
    await expect(favorites.getByText(FILM.title, {exact: true})).toBeVisible();
    await favorites.locator("[data-favorites-back]").click();
    await expect(favorites).toHaveCount(0);
    await expect(profile).toBeVisible();
    console.log("PASS: The dashboard shows membership and empty history, updates the favorites count, and opens that collection");

    await expect(toggleWeek).toHaveAttribute("aria-expanded", "false");
    await toggleWeek.click();
    await expect(toggleWeek).toHaveAttribute("aria-expanded", "true");
    await expect(profile.locator("#kg-pf-week")).not.toHaveAttribute("inert");
    await expect(profile.locator("[data-profile-releases]")).toHaveText("На ближайшую неделю релизов нет.");
    await toggleWeek.click();
    await expect(toggleWeek).toHaveAttribute("aria-expanded", "false");
    await expect(profile.locator("#kg-pf-week")).toHaveAttribute("inert", "");
    console.log("PASS: The week section expands, shows its empty state, and collapses again");

    await profile.getByRole("button", {name: "Настройки профиля"}).click();
    await expect(settings.getByRole("heading", {name: "Настройки", exact: true})).toBeVisible();
    await settings.locator("[data-ps-back]").click();
    await expect(settings).toHaveCount(0);
    await profile.locator("[data-profile-back]").click();
    await expect(profile).toHaveCount(0);
    await accountButton.click();
    await expect(profile.locator("[data-profile-name]")).toHaveText(PROFILE.name);
    await expect(favoriteCount).toHaveText("1");
    expect(await page.evaluate(() => window.KGProfileStorage.readStrict())).toEqual(PROFILE);
    expect(errors).toEqual([]);
    console.log("PASS: Settings and the dashboard return to their parent screens, and reopening preserves the saved profile");
});
