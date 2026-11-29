"use strict";

const { test, expect } =
    require("../helpers/playwright-fixture.cjs");

const { installHttpMock } =
    require("../helpers/playwright-http-mock.cjs");

const { API_KEY } =
    require("../helpers/tmdb-http-mock.cjs");

test("NAV-01 application section navigation",
    async ({ page, context }) => {

    test.setTimeout(180000);

    const errors = [];

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    await installHttpMock(context);

    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem(
                "tmdbKey",
                JSON.stringify(key)
            );
        }
    }, API_KEY);

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response).not.toBeNull();
    expect(response.status()).toBe(200);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, { timeout: 15000 });

    await expect(
        page.locator("html")
    ).not.toHaveClass(/kg-launch-pending/);

    const bottom = page.locator(
        "body > nav.kg-bottom-nav"
    );

    const section = page.locator(
        'nav:has([data-collection-route])'
    );

    const mediaSwitch = page.locator(
        ".kg-media-switch"
    );

    const panels = {
        home: "#view-films",
        series: "#view-series",
        collections: "#view-collections",
        collection: "#view-collection",
        mood: "#view-mood",
        oscar: "#view-oscar",
        seriesCollections: "#view-series-collections",
        calendar: ".kg-cal",
        gold: ".kg-gold"
    };

    let transitions = 0;
    let mediaSwitched = false;

    function bottomLink(route) {
        return bottom.locator(
            `[data-view="${route}"]`
        );
    }

    function sectionLink(route) {
        return section.locator(
            `[data-collection-route="${route}"]`
        );
    }

    async function verifyBottom(route) {
        await expect(
            bottom.locator('[aria-current="page"]')
        ).toHaveCount(1);

        await expect(
            bottomLink(route)
        ).toHaveAttribute("aria-current", "page");
    }

    async function verifyLayout() {
        const layout = await page.evaluate(() => ({
            viewport: document.documentElement.clientWidth,
            document: document.documentElement.scrollWidth,
            body: document.body.scrollWidth
        }));

        expect(layout.document)
            .toBeLessThanOrEqual(layout.viewport + 2);

        expect(layout.body)
            .toBeLessThanOrEqual(layout.viewport + 2);
    }

    async function verifyScreen({
        panel,
        bottomRoute,
        media,
        sectionRoute = null
    }) {
        for (const [name, selector] of Object.entries(panels)) {
            const target = page.locator(selector);

            if (name === panel) {
                await expect(target).toBeVisible({
                    timeout: 30000
                });
            } else {
                await expect(target).toBeHidden();
            }
        }

        await verifyBottom(bottomRoute);

        await expect.poll(async () =>
            page.evaluate(() => window.KGSeries.active)
        ).toBe(media === "tv");

        const mediaAttribute = await page.locator("html")
            .getAttribute("data-kg-media");

        if (!mediaSwitched && media === "movie") {
            expect([null, "movie"]).toContain(mediaAttribute);
        } else {
            await expect(
                page.locator("html")
            ).toHaveAttribute("data-kg-media", media);
        }

        console.log(
            "MEDIA_CONTRACT:",
            JSON.stringify({
                expected: media,
                attribute: mediaAttribute,
                switched: mediaSwitched
            })
        );

        if (sectionRoute) {
            await expect(section).toBeVisible();

            await expect(section).toHaveAttribute(
                "data-media", media
            );

            await expect(
                section.locator('[aria-current="true"]')
            ).toHaveCount(1);

            await expect(
                sectionLink(sectionRoute)
            ).toHaveAttribute("aria-current", "true");

            await expect(mediaSwitch).toBeHidden();

            await expect(
                section.locator("[data-collection-route]")
            ).toHaveCount(3);

        } else {
            await expect(section).toBeHidden();
            await expect(mediaSwitch).toBeVisible();
        }

        await verifyLayout();

        console.log(
            "PASS SCREEN:",
            media,
            panel,
            sectionRoute || "-"
        );
    }

    async function navigate(control, expected) {
        await expect(control).toBeVisible();
        await control.click();
        await verifyScreen(expected);
        transitions++;
    }

    // Primary navigation structure.
    await expect(bottom).toBeVisible();

    await expect(
        bottom.locator("[data-view]")
    ).toHaveCount(4);

    for (const route of [
        "home",
        "collections",
        "hall",
        "journey"
    ]) {
        await expect(bottomLink(route)).toHaveCount(1);
        await expect(bottomLink(route)).toBeVisible();
    }

    console.log("PASS Primary navigation controls");

    await verifyScreen({
        panel: "home",
        bottomRoute: "home",
        media: "movie"
    });

    // Movie collections navigation.
    const movieCollections = {
        panel: "collections",
        bottomRoute: "collections",
        media: "movie",
        sectionRoute: "collections"
    };

    await navigate(
        bottomLink("collections"),
        movieCollections
    );

    await navigate(
        sectionLink("mood"),
        {
            panel: "mood",
            bottomRoute: "collections",
            media: "movie",
            sectionRoute: "mood"
        }
    );

    await navigate(
        sectionLink("oscar"),
        {
            panel: "oscar",
            bottomRoute: "collections",
            media: "movie",
            sectionRoute: "oscar"
        }
    );

    await navigate(
        sectionLink("collections"),
        movieCollections
    );

    await navigate(
        bottomLink("home"),
        {
            panel: "home",
            bottomRoute: "home",
            media: "movie"
        }
    );

    // Enter series mode as a prerequisite.
    // Full media switching is covered by MEDIA-01.
    await page.locator("#kg-mode-series").click();
    mediaSwitched = true;

    await expect(
        page.locator("#view-series")
    ).toBeVisible();

    // Series collections navigation.
    const seriesCollections = {
        panel: "seriesCollections",
        bottomRoute: "collections",
        media: "tv",
        sectionRoute: "series-collections"
    };

    await navigate(
        bottomLink("collections"),
        seriesCollections
    );

    await expect(
        sectionLink("oscar")
    ).toHaveCount(0);

    await navigate(
        sectionLink("series-mood"),
        {
            panel: "mood",
            bottomRoute: "collections",
            media: "tv",
            sectionRoute: "series-mood"
        }
    );

    await navigate(
        sectionLink("series-gold"),
        {
            panel: "gold",
            bottomRoute: "collections",
            media: "tv",
            sectionRoute: "series-gold"
        }
    );

    await navigate(
        sectionLink("series-collections"),
        seriesCollections
    );

    await navigate(
        bottomLink("home"),
        {
            panel: "series",
            bottomRoute: "home",
            media: "tv"
        }
    );

    // Return to movie mode for dialog navigation.
    await page.locator("#kg-mode-films").click();

    await expect(
        page.locator("#view-films")
    ).toBeVisible();

    // Both dialog destinations reuse the bottom nav.
    for (const route of ["hall", "journey"]) {

        await bottomLink(route).click();

        const dialogNav = page.locator(
            `dialog[open] .kg-dialog-bottom-nav[data-current-view="${route}"]`
        );

        await expect(dialogNav).toBeVisible({
            timeout: 30000
        });

        await expect(
            dialogNav.locator(
                `[data-view="${route}"]`
            )
        ).toHaveAttribute("aria-current", "page");

        await expect(
            dialogNav.locator('[aria-current="page"]')
        ).toHaveCount(1);

        console.log("PASS DIALOG:", route);

        transitions++;

        // Direct navigation, not a Back action.
        await dialogNav.locator(
            '[data-view="collections"]'
        ).click();

        await expect(dialogNav).toBeHidden();

        await verifyScreen(movieCollections);

        transitions++;

        await navigate(
            bottomLink("home"),
            {
                panel: "home",
                bottomRoute: "home",
                media: "movie"
            }
        );
    }

    expect(transitions).toBe(16);

    expect(
        await page.evaluate(() =>
            JSON.parse(
                localStorage.getItem("tmdbKey") || "null"
            )
        )
    ).toBe(API_KEY);

    expect(errors, errors.join("\n")).toEqual([]);

    console.log("NAVIGATION_TRANSITIONS:", transitions);
    console.log("PAGE_ERRORS:", errors.length);
    console.log("NAV-01: PASS");
});
