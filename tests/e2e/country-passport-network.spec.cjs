"use strict";

const fs = require("node:fs");
const {test, expect} =
    require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const templates = [];

function walk(value) {
    if (!value || typeof value !== "object") return;
    if (
        value.adult === false &&
        value.title &&
        value.production_countries?.some(
            c => c.iso_3166_1 === "IT"
        )
    ) templates.push(value);

    Object.values(value).forEach(walk);
}

walk(JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/movies.json", "utf8"
)));

const template = templates.sort(
    (a,b) => Object.keys(b).length -
             Object.keys(a).length
)[0];

if (!template) throw new Error("Missing Italian fixture");

const movies = Array.from({length:3}, (_,i) => ({
    ...structuredClone(template),
    id:9903021+i,
    title:`Passport Italy ${i+1}`,
    original_title:`Passport Italy ${i+1}`,
    original_language:"it",
    adult:false,
    origin_country:["IT"],
    production_countries:[
        {iso_3166_1:"IT",name:"Italy"}
    ],
    release_date:"2020-06-15",
    vote_count:500,
    vote_average:8,
    popularity:50-i,
    genre_ids:[18],
    genres:[{id:18,name:"Драма"}],
    overview:"Controlled passport fixture"
}));

test("FT-03.02.13 Passport network contract",
async ({page,context}) => {
    test.setTimeout(180000);

    const errors = [];
    const requests = [];
    const selected = [];
    let mode = "idle";
    let checks = 0;

    function pass(message) {
        checks++;
        console.log("PASS:",message);
    }

    page.on("pageerror", e => errors.push(e.message));

    await installHttpMock(context);
    await page.emulateMedia({reducedMotion:"reduce"});

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route => {
            const url = new URL(route.request().url());
            const params = url.searchParams;

            if (
                mode !== "idle" &&
                url.pathname === "/3/discover/movie" &&
                params.get("with_origin_country") === "IT" &&
                params.get("sort_by") === "popularity.desc" &&
                params.get("vote_count.gte") === "10"
            ) {
                const number = Number(params.get("page") || 1);
                const query = Object.fromEntries(params);
                delete query.api_key;

                requests.push({mode,number,query});

                if (
                    mode === "error" ||
                    (mode === "fallback" && number > 1)
                ) {
                    await route.fulfill({
                        status:503,
                        contentType:"application/json",
                        body:JSON.stringify({
                            status_message:"Controlled failure"
                        })
                    });
                    return;
                }

                const rows = mode === "empty"
                    ? []
                    : mode === "fallback"
                        ? [movies[0]]
                        : [...movies,movies[0]];

                await route.fulfill({
                    status:200,
                    contentType:"application/json",
                    body:JSON.stringify({
                        page:number,
                        total_pages:mode === "fallback"
                            ? 2 : rows.length ? 1 : 0,
                        total_results:rows.length,
                        results:rows
                    })
                });
                return;
            }

            const match = url.pathname.match(
                /^\/3\/movie\/(\d+)$/
            );

            const film = match && movies.find(
                m => m.id === Number(match[1])
            );

            if (film) {
                await route.fulfill({
                    status:200,
                    contentType:"application/json",
                    body:JSON.stringify(film)
                });
                return;
            }

            await route.fallback();
        }
    );

    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );
    },LOCAL_ORIGIN);

    try {
        const response = await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:15000});

        await page.locator(
            '[data-view="journey"]:visible'
        ).first().click();

        await page.locator(
            '[data-open-catalog="all"]:visible'
        ).first().click();

        await page.locator(
            "#kgc-catalog-search"
        ).fill("IT");

        await page.locator(
            '[data-catalog-country="IT"] [data-open-country="IT"]'
        ).first().click();

        const root = page.locator("#journey #kg-country-app");
        const button = root.locator('[data-country-search="IT"]');
        const result = root.locator("[data-country-search-result]");
        const card = result.locator(".kg-film-detail[data-selected-film]");

        await expect(root).toHaveAttribute("data-page","country");
        await expect(root).toHaveAttribute("data-code","IT");
        await expect(button).toBeEnabled({timeout:45000});

        pass("Italian passport ready");

        async function search(nextMode) {
            mode = nextMode;
            const start = requests.length;

            await button.click();

            await expect.poll(
                () => requests.length,
                {timeout:15000}
            ).toBeGreaterThan(start);

            await expect(button).toBeEnabled({
                timeout:45000
            });

            return requests.slice(start);
        }

        async function readFilm() {
            await expect(card).toBeVisible({
                timeout:45000
            });

            const id = Number(await card.getAttribute(
                "data-selected-film"
            ));

            expect(movies.some(m => m.id === id)).toBe(true);
            return id;
        }

        async function closeFilm() {
            await result.locator(
                '[data-act="close-film"]'
            ).click();

            await expect(result).toBeHidden();
            await expect(button).toBeEnabled();
        }

        for (let i=0;i<3;i++) {
            const batch = await search("normal");

            expect(batch[0].number).toBe(1);

            for (const request of batch) {
                expect(request.query.with_origin_country).toBe("IT");
                expect(request.query.sort_by).toBe("popularity.desc");
                expect(request.query["vote_count.gte"]).toBe("10");
                expect(request.query.include_adult).toBe("false");
            }

            const id = await readFilm();

            expect(selected).not.toContain(id);
            selected.push(id);

            pass(`Search ${i+1}: correct request and unique film ID`);

            await closeFilm();
        }

        expect([...selected].sort()).toEqual(
            movies.map(m => m.id).sort()
        );

        pass("All three unique films selected before repetition");

        const originalRandom = await page.evaluateHandle(
            () => Math.random
        );

        let fallback;

        try {
            await page.evaluate(() => {
                Math.random = () => 0.75;
            });

            fallback = await search("fallback");
        } finally {
            await page.evaluate(original => {
                Math.random = original;
            }, originalRandom);

            await originalRandom.dispose();
        }

        expect(fallback.map(r => r.number)).toEqual([1,2]);
        expect(await readFilm()).toBe(movies[0].id);

        pass("Additional page failure preserves first page");

        await closeFilm();

        await search("error");

        await expect(card).toHaveCount(0);
        await expect(button).toBeEnabled();

        pass("Main request failure restores search control");

        await search("empty");

        await expect(card).toHaveCount(0);
        await expect(button).toBeEnabled();

        pass("Empty response restores search control");

        await search("normal");
        await readFilm();

        pass("Successful search after errors");

        await closeFilm();

        await expect(root).toHaveAttribute("data-code","IT");
        expect(errors).toEqual([]);

        pass("Country preserved and no JavaScript errors");

        expect(checks).toBe(10);
        console.log("CHECKS:",checks);
        console.log("PASSPORT_NETWORK: PASS");

    } finally {
        console.log("REQUESTS:",JSON.stringify(requests,null,2));
        console.log("SELECTED_IDS:",JSON.stringify(selected));
        console.log("PAGE_ERRORS:",JSON.stringify(errors));
    }
});
