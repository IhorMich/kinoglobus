
"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

// Independent expectations, not read from
// the application dictionary under test.
const localeContracts = {
    ru: {
        explore: "Исследовать",
        on: "Вкл",
        off: "Выкл",
        categories: "Категории",
        adventure: "Приключения",
        action: "Боевик",
        comedy: "Комедия",
        theme: "Корейские триллеры",
        graphics: "Графика и производительность",
        economy: "Экономичный",
        balanced: "Сбалансированный",
        maximum: "Максимальный"
    },
    en: {
        explore: "Explore",
        on: "On",
        off: "Off",
        categories: "Categories",
        adventure: "Adventure",
        action: "Action",
        comedy: "Comedy",
        theme: "Korean thrillers",
        graphics: "Graphics and performance",
        economy: "Economy",
        balanced: "Balanced",
        maximum: "Maximum"
    }
};

const configurations = [
    {locale: "ru", film: "auto"},
    {locale: "en", film: "auto"},
    {locale: "en", film: "ru"}
];

for (const config of configurations) {
    test(
        `Localization screens: ${config.locale}/${config.film}`,
        async ({page, context}) => {

        test.setTimeout(90000);

        const expected = localeContracts[config.locale];
        const pageErrors = [];

        page.on("pageerror", error => {
            pageErrors.push(error.message);
        });

        await installHttpMock(context);

        await page.emulateMedia({
            reducedMotion: "reduce"
        });

        await page.addInitScript(
            ({origin, locale, film}) => {
                if (location.origin !== origin) return;

                localStorage.setItem(
                    "kgInterfaceLanguage",
                    JSON.stringify(locale)
                );

                localStorage.setItem(
                    "kgFilmLanguage",
                    JSON.stringify(film)
                );

                localStorage.setItem(
                    "kgGlobeQuality", "economy"
                );

                localStorage.setItem(
                    "tmdbKey",
                    JSON.stringify("moven-test-key")
                );
            },
            {
                origin: LOCAL_ORIGIN,
                ...config
            }
        );

        const response = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(page.locator("#kg-launch-splash"))
            .toHaveCount(0, {timeout: 15000});

        await expect(page.locator("html"))
            .not.toHaveClass(
                /(?:^|\s)kg-launch-pending(?:\s|$)/
            );

        await expect(page.locator("html"))
            .toHaveAttribute("lang", config.locale);

        console.log("PASS: Requested interface language");

        // Legacy controls are also checked because the
        // visible globe controls are synchronized with them.
        const go = page.locator("#go");
        const filmToggle = page.locator("#filmTog");

        await expect(go).toHaveText(expected.explore);

        await expect(filmToggle).toHaveText(expected.on);

        await expect(page.locator("#filterSum"))
            .toHaveText(expected.categories);

        console.log("PASS: Initial globe labels");

        for (const [id, label] of [
            ["12", expected.adventure],
            ["28", expected.action],
            ["35", expected.comedy]
        ]) {
            await expect(page.locator(
                `#chips [data-k="${id}"]`
            )).toHaveText(label);
        }

        console.log("PASS: Genre button translations");

        await expect(page.locator(
            '#themes [data-t="kr"]'
        )).toHaveText(expected.theme);

        console.log("PASS: Themed collection translation");

        if (config.locale === "en") {
            const labels = await page.locator(
                "#chips .chip, #themes .chip"
            ).allTextContents();

            expect(labels.length).toBeGreaterThan(20);

            expect(labels.filter(
                value => /[А-Яа-яЁё]/.test(value)
            )).toEqual([]);

            console.log("PASS: All generated genre and theme labels");
        }

        // Targeted integration probe of the actual
        // application label function with a selected theme.
        // This is not a physical user-navigation action.
        const themedAction = await page.evaluate(() => {
            const original = themeId;

            try {
                themeId = "kr";
                return goLabel();
            } finally {
                themeId = original;
            }
        });

        expect(themedAction)
            .toBe("🎲 " + expected.theme);

        console.log("PASS: Selected theme action translation");

        // Exercise both toggle states through the
        // original DOM click handler.
        await filmToggle.evaluate(button => button.click());

        await expect(filmToggle).toHaveText(expected.off);

        await filmToggle.evaluate(button => button.click());

        await expect(filmToggle).toHaveText(expected.on);

        console.log("PASS: Both dynamic toggle states");

        const settings = page.locator("#settings[open]");

        await page.locator(
            '[data-path="nastrojki"]'
        ).filter({visible: true}).first().click();

        await expect(settings).toBeVisible();

        await expect(settings.locator("#kgs-language"))
            .toHaveValue(config.locale);

        await expect(settings.locator("#kgs-film-language"))
            .toHaveValue(config.film);

        for (const label of [
            expected.graphics,
            expected.economy,
            expected.balanced,
            expected.maximum
        ]) {
            await expect(settings.getByText(
                label, {exact: true}
            )).toBeVisible();
        }

        console.log("PASS: Graphics settings translations");

        const expectedMediaLanguage =
            config.film === "auto"
                ? config.locale : config.film;

        const media = await page.evaluate(() => {
            const movie = {
                original_language: "en",
                poster_path: "/fallback.jpg",
                images: {
                    posters: [
                        {
                            iso_639_1: "ru",
                            file_path: "/russian.jpg"
                        },
                        {
                            iso_639_1: "en",
                            file_path: "/english.jpg"
                        },
                        {
                            iso_639_1: null,
                            file_path: "/neutral.jpg"
                        }
                    ]
                }
            };

            return {
                language: filmLanguage,
                locale: filmLocale,
                poster: selectFilmPoster(movie),
                neutral: selectFilmPoster({
                    ...movie,
                    images: {
                        posters: [
                            {
                                iso_639_1: null,
                                file_path: "/neutral.jpg"
                            }
                        ]
                    }
                })
            };
        });

        expect(media.language)
            .toBe(expectedMediaLanguage);

        expect(media.locale).toBe(
            expectedMediaLanguage === "en"
                ? "en-US" : "ru-RU"
        );

        expect(media.poster).toEqual({
            path: expectedMediaLanguage === "en"
                ? "/english.jpg" : "/russian.jpg",
            showTitle: false
        });

        expect(media.neutral).toEqual({
            path: "/neutral.jpg",
            showTitle: true
        });

        console.log("PASS: Independent media and poster language");

        await settings.locator("[data-kgs-close]").click();

        await expect(settings).toHaveCount(0);

        if (
            config.locale === "en" &&
            config.film === "auto"
        ) {
            const profile = {
                name: "Профиль",
                registrationName: "Профиль",
                status: "Настройки",
                privatePage: true,
                joinedAt: 1760000000000
            };

            await page.evaluate(profile => {
                window.KGProfileStorage.write(profile);
            }, profile);

            await page.locator("#kg-account-open").click();

            await page.locator("#kg-account-dialog[open]")
                .getByRole("button", {
                    name: "Sign in",
                    exact: true
                }).first().click();

            const login = page.locator("#kg-login[open]");

            await login.locator("#kg-login-id")
                .fill("moven-english@example.test");

            await login.locator("#kg-login-password")
                .fill("Demo-english-09");

            await login.locator("button[type=submit]").click();

            const profileDialog =
                page.locator("#kg-profile[open]");

            await expect(profileDialog.getByRole("heading", {
                name: "My account"
            })).toBeVisible();

            await expect(profileDialog.locator(
                "[data-profile-name]"
            )).toHaveText(profile.name);

            await expect(profileDialog.locator(
                "[data-profile-user-status]"
            )).toHaveText(profile.status);

            console.log("PASS: User-authored Russian text preserved");

            await profileDialog.locator(
                "[data-profile-edit]"
            ).click();

            const preferences =
                page.locator("#kg-profile-settings[open]");

            await expect(preferences).toBeVisible();

            for (const label of [
                "Hide spoilers",
                "Personal preferences",
                "Personalization",
                "Favorite genres",
                "Favorite countries",
                "Favorite decades",
                "Reset preferences",
                "Edit profile"
            ]) {
                await expect(preferences.getByText(
                    label, {exact: true}
                )).toBeVisible();
            }

            console.log("PASS: Profile preferences translations");

            const editRoute = preferences.locator(
                '[data-ps-route="edit"]'
            );

            await expect(editRoute).toBeVisible();

            await editRoute.click();

            const nameInput = page.locator("#kg-edit-name");

            await expect(nameInput).toBeVisible();

            for (const [field, expectedLabel] of [
                ["name", "Name"],
                ["city", "City"],
                ["status", "Status"]
            ]) {
                const label = page.locator(
                    `label[for="kg-edit-${field}"]`
                ).filter({visible:true});

                await expect(label).toHaveText(expectedLabel);
            }

            await expect(
                page.locator("#kg-edit-status")
            ).toHaveAttribute(
                "placeholder", /^(Add status|Add a status)$/
            );

            console.log("PASS: Profile editor field translations");

            await expect(nameInput).toHaveValue(profile.name);

            console.log("PASS: Original user name preserved in editor");

        }

        expect(pageErrors).toEqual([]);

        console.log("PASS: No JavaScript page errors");
    });
}
