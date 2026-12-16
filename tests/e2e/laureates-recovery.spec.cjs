"use strict";

const fs = require("node:fs");
const vm = require("node:vm");

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const read = name => JSON.parse(
    fs.readFileSync(
        `tests/fixtures/tmdb/${name}.json`,
        "utf8"
    )
);

const lists = read("lists");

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
const movieAllowed = [910001,910008,910022];
const tvAllowed = [4259,1048,10151];

const movieSeen = oscarIds.filter(
    id => !movieAllowed.includes(id)
);

const tvWatched = Object.fromEntries(
    entries.filter(
        e => !tvAllowed.includes(e.id)
    ).map(e => {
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

const movieTemplate = read("movies")
    .movies.find(x => x.id === 910001).details;

const tvTemplate = read("series")
    .series.find(x => x.id === 920001).details;

const OSCAR_KEY = "kgMovie.oscar.recent.v1";
const EMMY_KEY = "kgSeries.emmy.recent.v1";

for (const mode of ["oscar","emmy"]) {

test(`FT-03.08.8.2 Laureates recovery ${mode}`,
async ({page,context}) => {

    test.setTimeout(300000);

    const isTv = mode === "emmy";
    const errors = [];
    const failures = [];
    const recovered = [];
    let checks = 0;
    let phase = "startup";

    const pass = label => {
        checks++;
        console.log("PASS:",label);
    };

    page.on("pageerror", e =>
        errors.push(e.message)
    );

    await installHttpMock(context);

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route => {

        const url = new URL(
            route.request().url()
        );

        if (route.request().method() !== "GET")
            return route.fallback();

        const path = url.pathname;
        const match = path.match(
            /^\/3\/(movie|tv)\/(\d+)$/
        );

        const type = match?.[1];
        const id = Number(match?.[2]);

        const headers = {
            "access-control-allow-origin":"*",
            "content-type":"application/json"
        };

        const reject = phase === "failure" && (
            (!isTv && path === "/3/list/101353")
            ||
            (isTv && type === "tv" &&
                tvAllowed.includes(id))
        );

        if (reject) {
            failures.push(path);

            return route.fulfill({
                status:503,
                headers,
                body:JSON.stringify({
                    success:false,
                    status_message:
                        "Controlled API failure"
                })
            });
        }

        if (phase === "recovery") {
            if (
                (!isTv && path === "/3/list/101353")
                ||
                (isTv && type === "tv" &&
                    tvAllowed.includes(id))
            ) recovered.push(path);
        }

        if (!match) return route.fallback();

        const valid = type === "tv"
            ? tvAllowed.includes(id)
            : oscarIds.includes(id);

        if (!valid) return route.fallback();

        const title = `FT030882 ${type} ${id}`;

        const item = {
            ...structuredClone(
                type === "tv"
                    ? tvTemplate
                    : movieTemplate
            ),
            id,
            adult:false,
            title,
            name:title,
            original_title:title,
            original_name:title,
            release_date:"2020-06-15",
            first_air_date:"2020-06-15",
            origin_country:["US"],
            production_countries:[{
                iso_3166_1:"US",
                name:"United States"
            }],
            vote_average:8,
            vote_count:1000
        };

        return route.fulfill({
            status:200,
            headers,
            body:JSON.stringify(item)
        });
    });

    await page.addInitScript(
        ({origin,movieSeen,tvWatched}) => {

        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.setItem(
            "seen",JSON.stringify(movieSeen)
        );

        localStorage.setItem("watched","[]");

        localStorage.setItem(
            "kgSeries.watched",
            JSON.stringify(tvWatched)
        );

        localStorage.setItem(
            "kgMovie.oscar.recent.v1","[]"
        );

        localStorage.setItem(
            "kgSeries.emmy.recent.v1","[]"
        );

    },{origin:LOCAL_ORIGIN,movieSeen,tvWatched});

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

    const history = () => page.evaluate(() =>
        Object.fromEntries([
            "seen",
            "watched",
            "kgSeries.watched",
            "kgMovie.oscar.recent.v1",
            "kgSeries.emmy.recent.v1"
        ].map(k => [k,localStorage.getItem(k)]))
    );

    const launch = page.locator(
        "#btn-spin-roulette"
    );

    const engine = page.locator("#go");
    const error = page.locator("#err");
    const awards = page.locator(
        "#btn-oscar-laureate"
    );

    const title = page.locator("#title");
    const card = page.locator("#film-details");

    async function spin() {
        await clickCentered(launch);

        if (phase === "failure") {
            await expect.poll(
                () => failures.length,
                {timeout:10000}
            ).toBeGreaterThan(0);

            await expect(error).not.toHaveText("", {
                timeout:120000
            });
        } else {
            await expect(engine).toBeDisabled({
                timeout:10000
            });
        }

        await expect(engine).toBeEnabled({
            timeout:120000
        });

        await expect(launch).toBeEnabled({
            timeout:120000
        });

        await expect.poll(() =>
            page.evaluate(() =>
                window.MovenGlobe?.isSpinning
            ),{timeout:15000}
        ).toBe(false);
    }

    try {
        expect(oscarIds).toHaveLength(30);
        expect(entries).toHaveLength(443);
        expect(movieSeen).toHaveLength(27);
        expect(Object.keys(tvWatched))
            .toHaveLength(440);

        pass("Controlled fixtures prepared");

        const response = await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(page.locator("html"))
            .not.toHaveClass(/kg-launch-pending/,{
                timeout:15000
            });

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:15000});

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

        if (
            await awards.getAttribute(
                "aria-pressed"
            ) !== "true"
        ) await clickCentered(awards);

        await expect(awards).toHaveAttribute(
            "aria-pressed","true"
        );

        pass("Laureates mode selected");

        await expect(launch).toBeEnabled();
        await expect(engine).toBeEnabled();

        pass("Initial controls enabled");

        const before = await history();
        const oldTitle = await title.textContent();
        const oldVisible = await card.isVisible();

        phase = "failure";

        await spin();

        expect(failures.length).toBeGreaterThan(0);

        pass("Controlled HTTP 503 reached");

        if (isTv) {
            expect(
                [...new Set(failures)].sort()
            ).toEqual(
                tvAllowed.map(
                    id => `/3/tv/${id}`
                ).sort()
            );
        } else {
            expect(
                [...new Set(failures)]
            ).toEqual(["/3/list/101353"]);
        }

        pass("Correct failure routing");

        const message = (
            await error.textContent()
        ).trim();

        expect(message.length)
            .toBeGreaterThan(0);

        if (!isTv) {
            expect(message).toMatch(
                /Список лауреатов недоступен/
            );
        }

        console.log("ERROR_MESSAGE:",message);

        pass("API failure message displayed");

        await expect(launch).toBeEnabled();
        await expect(engine).toBeEnabled();

        pass("Controls unlocked after failure");

        expect(await page.evaluate(() =>
            window.MovenGlobe?.isSpinning
        )).toBe(false);

        pass("Globe stopped after failure");

        expect(await title.textContent())
            .toBe(oldTitle);

        expect(await card.isVisible())
            .toBe(oldVisible);

        pass("No new result after failure");

        expect(await history()).toEqual(before);

        pass("All histories preserved after failure");

        await expect(awards).toHaveAttribute(
            "aria-pressed","true"
        );

        pass("Award mode preserved after failure");

        phase = "recovery";

        await spin();

        expect(recovered.length)
            .toBeGreaterThan(0);

        pass("API requested again without reload");

        await expect(error).toHaveText("");

        pass("Previous error cleared");

        // The reel reveals the selected card after the engine unlocks.
        await expect(card).toBeVisible({timeout: 30000});

        const selectedTitle = (
            await title.textContent()
        ).trim();

        const match = selectedTitle.match(
            /^FT030882 (movie|tv) (\d+)$/
        );

        expect(match).not.toBeNull();

        expect(match[1]).toBe(
            isTv ? "tv" : "movie"
        );

        const rawId = Number(match[2]);

        expect(
            isTv ? tvAllowed : movieAllowed
        ).toContain(rawId);

        await expect(card)
            .toContainText(selectedTitle);

        pass("Correct laureate result presented");

        const after = await history();

        const activeKey =
            isTv ? EMMY_KEY : OSCAR_KEY;

        const otherKey =
            isTv ? OSCAR_KEY : EMMY_KEY;

        expect(JSON.parse(after[activeKey]))
            .toEqual([
                isTv ? OFFSET + rawId : rawId
            ]);

        pass("Successful recommendation recorded once");

        expect(after[otherKey])
            .toBe(before[otherKey]);

        pass("Independent award history preserved");

        for (const key of [
            "seen","watched","kgSeries.watched"
        ]) {
            expect(after[key]).toBe(before[key]);
        }

        pass("Watched histories unchanged");

        await expect(awards).toHaveAttribute(
            "aria-pressed","true"
        );

        await expect(launch).toBeEnabled();
        await expect(engine).toBeEnabled();

        pass("Award mode and controls restored");

        expect(await page.evaluate(() =>
            window.MovenGlobe?.isSpinning
        )).toBe(false);

        pass("Globe stopped after recovery");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(22);

        console.log("CHECKS:",checks);
        console.log("RECOVERY_RESULT:",mode,"PASS");

    } finally {
        console.log("MODE:",mode);
        console.log("FAILED_REQUESTS:",
            JSON.stringify(failures));
        console.log("RECOVERED_REQUESTS:",
            JSON.stringify(recovered));
        console.log("PAGE_ERRORS:",
            JSON.stringify(errors));
    }
});
}
