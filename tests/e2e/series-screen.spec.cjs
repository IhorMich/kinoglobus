"use strict";

const { test, expect } =
    require("../helpers/playwright-fixture.cjs");

const { installHttpMock } =
    require("../helpers/playwright-http-mock.cjs");

const { API_KEY } =
    require("../helpers/tmdb-http-mock.cjs");

test("SERIES-01 series hub catalogue loading",
    async ({ page, context }) => {

    test.setTimeout(120000);

    const errors = [];
    const tvResponses = [];

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    page.on("response", response => {
        const url = new URL(response.url());

        if (
            url.origin === "https://api.themoviedb.org" &&
            url.pathname === "/3/discover/tv" &&
            response.status() === 200
        ) {
            tvResponses.push(response.url());
        }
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

    await page.locator("#kg-mode-series").click();

    const hub = page.locator("#kg-series-hub");

    await expect(hub).toBeVisible();

    await expect.poll(
        () => tvResponses.length,
        { timeout: 60000 }
    ).toBeGreaterThan(0);

    await expect(hub).not.toHaveAttribute(
        "aria-busy", "true",
        { timeout: 60000 }
    );

    const feeds = [
        "top",
        "premieres",
        "popular",
        "schedule"
    ];

    const inventory = {};

    for (const name of feeds) {
        const feed = hub.locator(
            `[data-sh-feed="${name}"]`
        );

        await expect(feed).toHaveCount(1);
        await expect(feed).toBeVisible();

        inventory[name] = await feed.evaluate(node => ({
            cards: node.querySelectorAll(
                "[data-sh-card]"
            ).length,
            message: node.querySelector(
                ".kg-sh-message"
            )?.textContent?.trim() || "",
            ids: Array.from(
                node.querySelectorAll("[data-sh-card]"),
                card => card.dataset.shId
            )
        }));

        const data = inventory[name];

        console.log(
            "FEED:",
            name,
            JSON.stringify(data)
        );

        expect(
            new Set(data.ids).size,
            `Duplicate IDs in ${name}`
        ).toBe(data.ids.length);

        expect(
            data.ids.every(id =>
                Number.isSafeInteger(Number(id)) &&
                Number(id) > 1e12
            ),
            `Invalid series IDs in ${name}`
        ).toBe(true);

        expect(
            data.message,
            `Loading or error state in ${name}`
        ).not.toMatch(
            /Загрузка|Не удалось|Loading|Failed/i
        );

        if (name !== "schedule") {
            expect(
                data.cards,
                `Empty catalogue feed: ${name}`
            ).toBeGreaterThan(0);
        }
    }

    await expect(
        hub.locator('[data-sh-platform="all"]')
    ).toHaveAttribute("aria-pressed", "true");

    await expect(
        hub.locator('[data-sh-category="all"]')
    ).toHaveAttribute("aria-pressed", "true");

    const geometry = await page.evaluate(() => ({
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
        body: document.body.scrollWidth
    }));

    console.log(
        "GEOMETRY:",
        JSON.stringify(geometry)
    );

    expect(geometry.document)
        .toBeLessThanOrEqual(geometry.viewport + 2);

    expect(geometry.body)
        .toBeLessThanOrEqual(geometry.viewport + 2);

    console.log("TV_HTTP_200:", tvResponses.length);

    expect(errors, errors.join("\n")).toEqual([]);

    console.log("SERIES_HUB: PASS");
});
