"use strict";

const fs = require("node:fs");
const vm = require("node:vm");

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const lists = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/lists.json",
    "utf8"
));

const oscarIds = [...new Set([
    ...lists.lists.find(
        x => x.id === 101353
    ).items.map(x => Number(x.id)),

    ...lists.oscarFallbackAliases.map(
        x => Number(x.requestedId)
    )
])];

const sandbox = {window:{}};

vm.createContext(sandbox);

vm.runInContext(
    fs.readFileSync("emmy-winners.js","utf8"),
    sandbox
);

const entries =
    sandbox.window.KGEmmyWinners.entries;

const OFFSET = 1000000000000;

const tvWatched = Object.fromEntries(
    entries.map(e => {
        const id = OFFSET + e.id;

        return [id,{
            ...e.film,
            id,
            _tmdbId:e.id,
            media_type:"tv",
            watchedAt:"2026-01-01T12:00:00.000Z"
        }];
    })
);

const recent = [
    OFFSET + entries[0].id,
    OFFSET + entries[1].id
];

for (const mode of ["oscar","emmy"]) {

test(`FT-03.08.6.4 All laureates watched ${mode}`,
async ({page,context}) => {

    test.setTimeout(180000);

    const isTv = mode === "emmy";

    const errors = [];
    const requests = [];

    let checks = 0;
    let armed = false;

    function pass(message) {
        checks++;
        console.log("PASS:",message);
    }

    page.on("pageerror", e =>
        errors.push(e.message)
    );

    page.on("request", request => {
        if (!armed || request.method() !== "GET")
            return;

        const url = new URL(request.url());

        if (url.hostname === "api.themoviedb.org")
            requests.push(url.pathname);
    });

    await installHttpMock(context);

    await page.addInitScript(
        ({origin,oscarIds,tvWatched,recent}) => {

        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.setItem(
            "seen",
            JSON.stringify(oscarIds)
        );

        localStorage.setItem(
            "kgSeries.watched",
            JSON.stringify(tvWatched)
        );

        localStorage.setItem(
            "kgSeries.emmy.recent.v1",
            JSON.stringify(recent)
        );

    }, {
        origin:LOCAL_ORIGIN,
        oscarIds,
        tvWatched,
        recent
    });

    async function clickCentered(locator) {
        await locator.evaluate(el =>
            el.scrollIntoView({
                block:"center",
                inline:"nearest",
                behavior:"instant"
            })
        );
        await locator.click();
    }

    const history = () => page.evaluate(() => ({
        seen:localStorage.getItem("seen"),
        watched:localStorage.getItem("watched"),
        tvWatched:localStorage.getItem(
            "kgSeries.watched"
        ),
        recent:localStorage.getItem(
            "kgSeries.emmy.recent.v1"
        )
    }));

    try {

        expect(oscarIds).toHaveLength(30);
        expect(entries).toHaveLength(443);

        expect(Object.keys(tvWatched))
            .toHaveLength(443);

        pass("Complete watched fixtures prepared");

        const response = await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(page.locator("html"))
            .not.toHaveClass(/kg-launch-pending/,{
                timeout:15000
            });

        await expect(page.locator("#kg-launch-splash"))
            .toHaveCount(0,{timeout:15000});

        pass("Application loaded");

        if (isTv) {
            await clickCentered(
                page.locator("#kg-mode-series")
            );
        }

        await expect.poll(() =>
            page.evaluate(() =>
                window.KGSeries.active
            )
        ).toBe(isTv);

        pass("Correct media mode");

        const state = await page.evaluate(offset => ({
            movies:JSON.parse(
                localStorage.getItem("seen") || "[]"
            ),
            series:window.KGEmmyWinners.entries
                .filter(e =>
                    window.KGSeries.isWatched(
                        offset + e.id
                    )
                ).length
        }),OFFSET);

        expect([...state.movies].sort((a,b)=>a-b))
            .toEqual([...oscarIds].sort((a,b)=>a-b));

        expect(state.series).toBe(443);

        pass("All laureates marked watched");

        const before = await history();

        const awards = page.locator(
            "#btn-oscar-laureate"
        );

        const launch = page.locator(
            "#btn-spin-roulette"
        );

        const error = page.locator("#err");

        const card = page.locator("#film-details");

        await clickCentered(awards);

        await expect(awards)
            .toHaveAttribute("aria-pressed","true");

        pass("Laureates mode selected");

        await expect(error).toHaveText("");
        await expect(launch).toBeEnabled();

        const titleBefore =
            await page.locator("#title").textContent();

        const cardBefore =
            await card.isVisible();

        armed = true;

        await clickCentered(launch);

        await expect(error).not.toHaveText("",{
            timeout:120000
        });

        const message = (await error.textContent())
            .trim();

        const expectedMessage = isTv
            ? "Все лауреаты «Эмми» из списка уже отмечены просмотренными."
            : "Все лауреаты из списка уже в истории. Сбросьте историю, чтобы смотреть их снова.";

        expect(message).toBe(expectedMessage);

        pass("Watched exhaustion message displayed");

        await expect(launch).toBeEnabled({
            timeout:120000
        });

        await expect(page.locator("#go"))
            .toBeEnabled();

        pass("Search controls unlocked");

        await expect.poll(() =>
            page.evaluate(() =>
                window.MovenGlobe?.isSpinning
            ),
            {timeout:15000}
        ).toBe(false);

        pass("Globe stopped");

        expect(
            await page.locator("#title").textContent()
        ).toBe(titleBefore);

        expect(await card.isVisible())
            .toBe(cardBefore);

        pass("No new laureate result presented");

        const listRequests = requests.filter(
            path => path === "/3/list/101353"
        );

        if (isTv) {
            expect(listRequests).toHaveLength(0);

            expect(requests.filter(path =>
                /^\/3\/tv\/\d+$/.test(path)
            )).toEqual([]);

        } else {
            expect(listRequests.length)
                .toBeGreaterThan(0);

            expect(requests.filter(path =>
                /^\/3\/tv\/\d+$/.test(path)
            )).toEqual([]);
        }

        expect(requests.filter(path =>
            /^\/3\/discover\/(movie|tv)$/.test(path)
        )).toEqual([]);

        pass("Correct independent award routing");

        expect(await history()).toEqual(before);

        pass("Watched and recent histories preserved");

        await expect(awards)
            .toHaveAttribute("aria-pressed","true");

        pass("Laureates mode preserved");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(13);

        console.log("MESSAGE:",message);
        console.log("CHECKS:",checks);
        console.log(
            "ALL_WATCHED_RESULT:",mode,"PASS"
        );

    } finally {
        console.log("MODE:",mode);
        console.log("REQUESTS:",
            JSON.stringify(requests));
        console.log("PAGE_ERRORS:",
            JSON.stringify(errors));
    }
});
}
