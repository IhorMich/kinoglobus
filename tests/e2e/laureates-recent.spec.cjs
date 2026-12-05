"use strict";

const fs = require("node:fs");
const vm = require("node:vm");

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const OFFSET = 1000000000000;

const OSCAR_KEY = "kgMovie.oscar.recent.v1";
const EMMY_KEY = "kgSeries.emmy.recent.v1";

const lists = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/lists.json","utf8"
));

const movies = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/movies.json","utf8"
));

const series = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/series.json","utf8"
));

const movieTemplate = movies.movies.find(
    x => x.id === 910001
).details;

const tvTemplate = series.series.find(
    x => x.id === 920001
).details;

const oscarIds = new Set([
    ...lists.lists.find(x => x.id === 101353)
        .items.map(x => Number(x.id)),
    ...lists.oscarFallbackAliases.map(
        x => Number(x.requestedId)
    )
]);

const sandbox = {window:{}};

vm.createContext(sandbox);

vm.runInContext(
    fs.readFileSync("emmy-winners.js","utf8"),
    sandbox
);

const entries =
    sandbox.window.KGEmmyWinners.entries;

const registry = new Set(
    entries.map(e => Number(e.id))
);

const movieAllowed = [
    910001,910008,910022
];

const tvAllowed = [
    4259,1048,10151
];

const movieSeen = [...oscarIds].filter(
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

for (const mode of ["oscar","emmy"]) {

test(`FT-03.08.7.4.3 Recent laureates ${mode}`,
async ({page,context}) => {

    test.setTimeout(300000);

    const isTv = mode === "emmy";

    const key = isTv ? EMMY_KEY : OSCAR_KEY;

    const otherKey = isTv
        ? OSCAR_KEY : EMMY_KEY;

    const allowed = isTv
        ? tvAllowed : movieAllowed;

    const normalize = id =>
        isTv ? OFFSET + id : id;

    const normalized = allowed.map(normalize);

    const errors = [];
    const selected = [];
    const requests = [];

    let checks = 0;
    let armed = false;

    function pass(message) {
        checks++;
        console.log("PASS:",message);
    }

    page.on("pageerror",error =>
        errors.push(error.message)
    );

    page.on("request",request => {
        if (!armed ||
            request.method() !== "GET") return;

        const url = new URL(request.url());

        if (url.hostname === "api.themoviedb.org")
            requests.push(url.pathname);
    });

    await installHttpMock(context);

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route => {

        const url = new URL(route.request().url());

        const match = url.pathname.match(
            /^\/3\/(movie|tv)\/(\d+)$/
        );

        if (!match ||
            route.request().method() !== "GET")
            return route.fallback();

        const type = match[1];
        const id = Number(match[2]);

        const valid = type === "tv"
            ? registry.has(id)
            : oscarIds.has(id);

        if (!valid) return route.fallback();

        const title =
            `FT0308743 ${type} ${id}`;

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
            production_countries:[
                {
                    iso_3166_1:"US",
                    name:"United States"
                }
            ],
            vote_average:8,
            vote_count:1000
        };

        await route.fulfill({
            status:200,
            contentType:"application/json",
            headers:{
                "access-control-allow-origin":"*"
            },
            body:JSON.stringify(item)
        });
    });

    await page.addInitScript(
        ({origin,movieSeen,tvWatched,
          oscarInitial,emmyInitial}) => {

        if (location.origin !== origin) return;

        if (sessionStorage.getItem(
            "ft0308743.seeded"
        ) === "1") return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.setItem(
            "seen",
            JSON.stringify(movieSeen)
        );

        localStorage.setItem(
            "kgSeries.watched",
            JSON.stringify(tvWatched)
        );

        localStorage.setItem(
            "kgMovie.oscar.recent.v1",
            JSON.stringify(oscarInitial)
        );

        localStorage.setItem(
            "kgSeries.emmy.recent.v1",
            JSON.stringify(emmyInitial)
        );

        sessionStorage.setItem(
            "ft0308743.seeded","1"
        );

    },{
        origin:LOCAL_ORIGIN,
        movieSeen,
        tvWatched,
        oscarInitial:[movieAllowed[0]],
        emmyInitial:[OFFSET+tvAllowed[0]]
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

    const readRecent = storageKey =>
        page.evaluate(k =>
            JSON.parse(
                localStorage.getItem(k)||"[]"
            ),storageKey
        );

    const watchedHistory = () =>
        page.evaluate(() => ({
            movieSeen:
                localStorage.getItem("seen"),
            movieWatched:
                localStorage.getItem("watched"),
            tvWatched:
                localStorage.getItem(
                    "kgSeries.watched"
                )
        }));

    async function waitReady() {
        await expect(page.locator("html"))
            .not.toHaveClass(
                /kg-launch-pending/,
                {timeout:15000}
            );

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:15000});
    }

    const awards = page.locator(
        "#btn-oscar-laureate"
    );

    const launch = page.locator(
        "#btn-spin-roulette"
    );

    async function selectMode() {

        const active = await page.evaluate(
            () => !!window.KGSeries?.active
        );

        if (active !== isTv) {
            await clickCentered(page.locator(
                isTv
                    ? "#kg-mode-series"
                    : "#kg-mode-films"
            ));
        }

        await expect.poll(() =>
            page.evaluate(
                () => !!window.KGSeries?.active
            )
        ).toBe(isTv);

        if (await awards.getAttribute(
            "aria-pressed"
        ) !== "true") {
            await clickCentered(awards);
        }

        await expect(awards)
            .toHaveAttribute(
                "aria-pressed","true"
            );
    }

    async function spin(previous,eligible) {

        await expect(launch).toBeEnabled();

        armed = true;

        try {

            await clickCentered(launch);

            await expect(
                page.locator("#go")
            ).toBeDisabled({
                timeout:10000
            });

            await expect(launch).toBeEnabled({
                timeout:120000
            });

            await expect(
                page.locator("#go")
            ).toBeEnabled();

            await expect(
                page.locator("#err")
            ).toHaveText("");

            await expect.poll(() =>
                page.evaluate(() =>
                    window.MovenGlobe?.isSpinning
                ),
                {timeout:15000}
            ).toBe(false);

            const card = page.locator(
                "#film-details"
            );

            await expect(card).toBeVisible({
                timeout:30000
            });

            const type = isTv ? "tv" : "movie";

            const title = (
                await page.locator("#title")
                    .textContent()
            ).trim();

            const match = title.match(
                /^FT0308743 (movie|tv) (\d+)$/
            );

            expect(match).toBeTruthy();
            expect(match[1]).toBe(type);

            const id = Number(match[2]);
            const storedId = normalize(id);

            expect(eligible).toContain(storedId);
            expect(normalized).toContain(storedId);

            await expect(card)
                .toContainText(title);

            const expected = [
                ...previous.filter(
                    x => x !== storedId
                ),
                storedId
            ].slice(-30);

            await expect.poll(() =>
                readRecent(key)
            ).toEqual(expected);

            expect(new Set(expected).size)
                .toBe(expected.length);

            selected.push(id);

            console.log(
                "SELECTED:",
                JSON.stringify({
                    mode,id,storedId,
                    title,history:expected
                })
            );

            return expected;

        } finally {
            armed = false;
        }
    }

    try {

        expect(oscarIds.size).toBe(30);
        expect(registry.size).toBe(443);

        expect(movieSeen).toHaveLength(27);

        expect(Object.keys(tvWatched))
            .toHaveLength(440);

        expect(movieAllowed.every(
            id => oscarIds.has(id)
        )).toBe(true);

        expect(tvAllowed.every(
            id => registry.has(id)
        )).toBe(true);

        pass("Deterministic candidate inventories");

        const response = await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await waitReady();

        pass("Application loaded");

        await selectMode();

        pass("Correct laureates mode selected");

        let recent = await readRecent(key);

        expect(recent).toEqual([
            normalized[0]
        ]);

        pass("Initial recent history restored");

        const otherBefore =
            await readRecent(otherKey);

        const watchedBefore =
            await watchedHistory();

        expect(JSON.parse(
            watchedBefore.movieSeen
        )).toEqual(movieSeen);

        expect(JSON.parse(
            watchedBefore.tvWatched
        )).toEqual(tvWatched);

        pass("Watched histories prepared");

        recent = await spin(
            recent,
            normalized.slice(1)
        );

        pass("First launch excludes recent winner");

        expect(recent).toHaveLength(2);

        pass("First recommendation remembered");

        expect(await watchedHistory())
            .toEqual(watchedBefore);

        expect(await readRecent(otherKey))
            .toEqual(otherBefore);

        pass("First launch preserves independent histories");

        const remaining = normalized.filter(
            id => !recent.includes(id)
        );

        expect(remaining).toHaveLength(1);

        recent = await spin(
            recent,remaining
        );

        pass("Second launch selects remaining new winner");

        expect(recent).toHaveLength(3);

        expect(new Set(recent))
            .toEqual(new Set(normalized));

        expect(selected[0])
            .not.toBe(selected[1]);

        pass("All three eligible laureates remembered");

        expect(await watchedHistory())
            .toEqual(watchedBefore);

        expect(await readRecent(otherKey))
            .toEqual(otherBefore);

        pass("Second launch preserves independent histories");

        const beforeReload = [...recent];

        const reloadResponse =
            await page.reload({
                waitUntil:"domcontentloaded"
            });

        expect(reloadResponse.status())
            .toBe(200);

        await waitReady();

        pass("Application reloaded");

        expect(await readRecent(key))
            .toEqual(beforeReload);

        pass("Recent history survives reload");

        expect(await watchedHistory())
            .toEqual(watchedBefore);

        expect(await readRecent(otherKey))
            .toEqual(otherBefore);

        pass("Independent histories survive reload");

        await selectMode();

        recent = await spin(
            beforeReload,normalized
        );

        pass("Exhausted recent pool permits reuse");

        expect(recent).toHaveLength(3);

        expect(new Set(recent))
            .toEqual(new Set(normalized));

        expect(recent.at(-1))
            .toBe(normalize(selected.at(-1)));

        pass("Repeated winner moves to history end");

        expect(selected.every(
            id => allowed.includes(id)
        )).toBe(true);

        pass("Watched laureates never selected");

        expect(await watchedHistory())
            .toEqual(watchedBefore);

        pass("Recommendations do not mark as watched");

        expect(await readRecent(otherKey))
            .toEqual(otherBefore);

        pass("Oscar and Emmy histories remain independent");

        if (isTv) {
            expect(requests.filter(path =>
                /^\/3\/movie\//.test(path) ||
                /^\/3\/list\//.test(path)
            )).toEqual([]);
        } else {
            expect(requests.some(path =>
                path === "/3/list/101353"
            )).toBe(true);

            expect(requests.filter(path =>
                /^\/3\/tv\//.test(path)
            )).toEqual([]);
        }

        expect(requests.filter(path =>
            /^\/3\/discover\/(movie|tv)$/
                .test(path)
        )).toEqual([]);

        pass("Correct independent award routing");

        await expect(awards)
            .toHaveAttribute(
                "aria-pressed","true"
            );

        await expect(launch).toBeEnabled();

        await expect(
            page.locator("#go")
        ).toBeEnabled();

        pass("Award mode and controls preserved");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(22);

        console.log("CHECKS:",checks);
        console.log(
            "RECENT_RESULT:",mode,"PASS"
        );

    } finally {

        console.log("MODE:",mode);

        console.log(
            "SELECTED_IDS:",
            JSON.stringify(selected)
        );

        console.log(
            "REQUESTS:",
            JSON.stringify(requests)
        );

        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});

}
