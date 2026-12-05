"use strict";

const fs = require("node:fs");
const {test, expect} =
    require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const lists = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/lists.json", "utf8"
));

const movieFixture = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/movies.json", "utf8"
));

const tvFixture = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/series.json", "utf8"
));

const movieTemplate = movieFixture.movies.find(
    x => x.id === 910001
).details;

const tvTemplate = tvFixture.series.find(
    x => x.id === 920001
).details;

const oscarIds = new Set([
    ...lists.lists.find(x => x.id === 101353)
        .items.map(x => x.id),
    ...lists.oscarFallbackAliases.map(x => x.requestedId)
]);

for (const mode of ["oscar"]) {

test(`FT-03.08.5.4.6 Oscar target 910022`,
async ({page, context}) => {

    test.setTimeout(180000);

    const errors = [];
    const requests = [];
    const details = [];
    const registry = new Set();
    let armed = false;
    let checks = 0;

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    page.on("pageerror", e => errors.push(e.message));

    page.on("request", request => {
        if (!armed || request.method() !== "GET") return;

        const url = new URL(request.url());

        if (url.hostname !== "api.themoviedb.org") return;

        requests.push({
            path: url.pathname,
            page: url.searchParams.get("page")
        });
    });

    await installHttpMock(context);

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route => {

        const url = new URL(route.request().url());

        const match = url.pathname.match(
            /^\/3\/(movie|tv)\/(\d+)$/
        );

        if ((!armed && mode !== "oscar") || !match ||
            route.request().method() !== "GET") {
            return route.fallback();
        }

        const type = match[1];
        const id = Number(match[2]);

        const valid = mode === "oscar"
            ? type === "movie" && oscarIds.has(id)
            : type === "tv" && registry.has(id);

        if (!valid) return route.fallback();

        const title = `FT0308 ${mode} ${id}`;

        const item = {
            ...structuredClone(
                type === "tv" ? tvTemplate : movieTemplate
            ),
            id,
            adult: false,
            title,
            original_title: title,
            name: title,
            original_name: title,
            release_date: "2020-06-15",
            first_air_date: "2020-06-15",
            origin_country: ["US"],
            production_countries: [
                {iso_3166_1: "US", name: "United States"}
            ],
            vote_average: 8,
            vote_count: 1000
        };

        if (armed) details.push({type, id, title});

        await route.fulfill({
            status: 200,
            contentType: "application/json",
            headers: {
                "access-control-allow-origin": "*"
            },
            body: JSON.stringify(item)
        });
    });

    const targetId = 910022;

    expect(oscarIds.has(targetId)).toBe(true);

    const excludedIds = [...oscarIds].filter(
        id => id !== targetId
    );

    await page.addInitScript(({origin, excludedIds}) => {
        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );
        localStorage.setItem(
            "seen",
            JSON.stringify(excludedIds)
        );

    }, {origin: LOCAL_ORIGIN, excludedIds});

    async function clickCentered(locator) {
        await locator.evaluate(el =>
            el.scrollIntoView({
                block: "center",
                inline: "nearest",
                behavior: "instant"
            })
        );
        await locator.click();
    }

    try {

        const response = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(page.locator("html"))
            .not.toHaveClass(/kg-launch-pending/, {
                timeout: 15000
            });

        await expect(page.locator("#kg-launch-splash"))
            .toHaveCount(0, {timeout: 15000});

        pass("Application loaded");

        const storedSeen = await page.evaluate(() =>
            JSON.parse(localStorage.getItem("seen") || "[]")
        );

        expect(storedSeen).toEqual(excludedIds);
        expect(storedSeen).not.toContain(targetId);

        pass("Deterministic watched history prepared");

        const isTv = mode === "emmy";

        if (isTv) {
            await clickCentered(
                page.locator("#kg-mode-series")
            );
        }

        await expect.poll(() =>
            page.evaluate(() => window.KGSeries?.active)
        ).toBe(isTv);

        pass("Correct media mode");

        if (isTv) {
            const ids = await page.evaluate(() =>
                window.KGEmmyWinners.entries.map(e => e.id)
            );

            ids.forEach(id => registry.add(id));

            expect(ids.length).toBe(443);
            expect(registry.size).toBe(443);

            pass("Real Emmy registry available");
        } else {
            expect(oscarIds.size).toBeGreaterThan(0);

            pass("Oscar fixture available");
        }

        const awards = page.locator("#btn-oscar-laureate");
        const launch = page.locator("#btn-spin-roulette");

        await clickCentered(awards);

        await expect(awards)
            .toHaveAttribute("aria-pressed", "true");

        await expect(page.locator("#btn-top-one"))
            .toHaveAttribute("aria-pressed", "false");

        pass("Laureates mode selected through real UI");

        await expect(launch).toBeEnabled();

        armed = true;

        await clickCentered(launch);

        await expect.poll(
            () => details.length,
            {timeout: 120000}
        ).toBeGreaterThan(0);

        pass("Laureate details requested");

        await expect(launch).toBeEnabled({
            timeout: 120000
        });

        await expect(page.locator("#go")).toBeEnabled();

        pass("Search controls unlocked");

        await expect(page.locator("#err")).toHaveText("");

        pass("No search error");

        const card = page.locator("#film-details");

        await expect(card).toBeVisible({
            timeout: 30000
        });

        const title = (
            await page.locator("#title").textContent()
        ).trim();

        const selected = details.find(
            x => x.title === title
        );

        expect(selected).toBeTruthy();

        await expect(card).toContainText(selected.title);

        pass("Visible result matches requested details");

        expect(selected.type).toBe(
            isTv ? "tv" : "movie"
        );

        expect(
            isTv
                ? registry.has(selected.id)
                : oscarIds.has(selected.id)
        ).toBe(true);

        pass("Selected result belongs to laureate registry");

        expect(selected.id).toBe(targetId);
        expect(excludedIds).not.toContain(selected.id);

        await expect(card).toContainText(
            "FT0308 oscar 910022"
        );

        pass("Exact target 910022 displayed");

        expect(requests.some(
            x => x.path === "/3/movie/910022"
        )).toBe(true);

        pass("Exact target details requested");

        const listRequests = requests.filter(
            x => x.path === "/3/list/101353"
        );

        if (isTv) {
            expect(listRequests).toHaveLength(0);

            expect(selected.id).toBeLessThan(2147483648);
        } else {
            expect(listRequests.length).toBeGreaterThan(0);

            expect(listRequests.some(
                x => x.page === "1"
            )).toBe(true);
        }

        pass("Correct award source and raw media ID");

        expect(requests.filter(x =>
            /^\/3\/discover\/(movie|tv)$/.test(x.path)
        )).toEqual([]);

        pass("No unrelated discovery requests");

        await expect.poll(() =>
            page.evaluate(() => window.MovenGlobe?.isSpinning),
            {timeout: 15000}
        ).toBe(false);

        pass("Globe stopped");

        await expect(awards)
            .toHaveAttribute("aria-pressed", "true");

        pass("Laureates mode preserved");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(17);

        console.log("SELECTED:", JSON.stringify(selected));
        console.log("CHECKS:", checks);
        console.log("LAUREATES_RESULT:", mode, "PASS");

    } finally {
        console.log("MODE:", mode);
        console.log("REQUESTS:", JSON.stringify(requests));
        console.log("DETAILS:", JSON.stringify(details));
        console.log("PAGE_ERRORS:", JSON.stringify(errors));
    }
});
}
