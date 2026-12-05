"use strict";

const fs = require("node:fs");
const assert = require("node:assert/strict");

const {test,expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const data = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/movies.json","utf8"
));

const templates = [];

function walk(value) {
    if (!value || typeof value !== "object") return;

    if (
        value.adult === false &&
        value.title &&
        Array.isArray(value.production_countries) &&
        value.production_countries.some(
            c => c.iso_3166_1 === "IT"
        )
    ) templates.push(value);

    for (const child of Object.values(value)) {
        walk(child);
    }
}

walk(data);
assert.ok(templates.length > 0);

const template = templates.sort(
    (a,b) => Object.keys(b).length -
             Object.keys(a).length
)[0];

const scenarios = [
    {
        key:"light",
        label:"Лёгкое удивление emoji_objects",
        rating:8,
        votes:1000
    },
    {
        key:"find",
        label:"Настоящее открытие explore",
        rating:8,
        votes:60
    },
    {
        key:"wild",
        label:"Полная случайность shuffle",
        rating:4,
        votes:20
    }
];

for (const scenario of scenarios) {

test(`FT-03.05 Movie recovery ${scenario.key}`,
async ({page,context}) => {

    test.setTimeout(300000);

    const errors = [];
    const requests = [];
    const details = [];
    const movies = new Map();
    const pools = new Map();

    let armed = false;
    let phase = "empty";
    let emptyRequests = 0;
    let failedRequests = 0;
    let checks = 0;
    let nextId = 9905000;

    function pass(message) {
        checks++;
        console.log("PASS:",message);
    }

    page.on("pageerror",e => errors.push(e.message));

    await installHttpMock(context);

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route => {

            const url = new URL(route.request().url());

            const params = Object.fromEntries(
                url.searchParams
            );

            delete params.api_key;

            if (
                armed &&
                url.pathname === "/3/discover/movie" &&
                params.with_origin_country
            ) {
                if (phase === "empty") {
                    emptyRequests++;

                    await route.fulfill({
                        status:200,
                        contentType:"application/json",
                        headers:{
                            "access-control-allow-origin":"*"
                        },
                        body:JSON.stringify({
                            page:1,
                            total_pages:0,
                            total_results:0,
                            results:[]
                        })
                    });
                    return;
                }

                if (phase === "failure") {
                    failedRequests++;

                    await route.fulfill({
                        status:503,
                        contentType:"application/json",
                        headers:{
                            "access-control-allow-origin":"*"
                        },
                        body:JSON.stringify({
                            status_message:"Service unavailable"
                        })
                    });
                    return;
                }

                const cc = params.with_origin_country;
                const genre = params.with_genres || "";
                const key = `${cc}|${genre}`;

                if (!pools.has(key)) {
                    const genreIds = genre
                        ? genre.split(/[,|]/).map(Number)
                        : [18];

                    const pool = Array.from(
                        {length:20},(_,i) => {
                            const id = nextId++;

                            const film = {
                                ...template,
                                id,
                                adult:false,
                                title:`FT0305 ${scenario.key} ${id}`,
                                original_title:
                                    `FT0305 ${scenario.key} ${id}`,
                                origin_country:[cc],
                                production_countries:[
                                    {iso_3166_1:cc,name:cc}
                                ],
                                vote_average:scenario.rating,
                                vote_count:scenario.votes,
                                popularity:50-i,
                                release_date:"2020-06-15",
                                genre_ids:genreIds,
                                genres:genreIds.map(id => ({
                                    id,name:`Genre ${id}`
                                })),
                                runtime:110
                            };

                            movies.set(id,film);
                            return film;
                        }
                    );

                    pools.set(key,pool);
                }

                const rows = pools.get(key).filter(m =>
                    m.vote_count >= Number(
                        params["vote_count.gte"] || 0
                    ) &&
                    m.vote_count <= Number(
                        params["vote_count.lte"] || Infinity
                    ) &&
                    m.vote_average >= Number(
                        params["vote_average.gte"] || 0
                    ) &&
                    m.vote_average <= Number(
                        params["vote_average.lte"] || Infinity
                    )
                );

                requests.push({
                    params,
                    ids:rows.map(m => m.id)
                });

                await route.fulfill({
                    status:200,
                    contentType:"application/json",
                    body:JSON.stringify({
                        page:1,
                        total_pages:rows.length ? 1 : 0,
                        total_results:rows.length,
                        results:rows
                    })
                });

                return;
            }

            const match = url.pathname.match(
                /^\/3\/movie\/(\d+)$/
            );

            const film = match
                ? movies.get(Number(match[1]))
                : null;

            if (film) {
                details.push(film.id);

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

    try {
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

        expect(await page.evaluate(
            () => window.KGSeries?.active
        )).toBe(false);

        pass("Application loaded in Movie mode");

        await clickCentered(
            page.locator("#btn-mode-surprise")
        );

        await clickCentered(
            page.locator("#surprise-levels-panel")
                .getByRole("button",{
                    name:scenario.label,
                    exact:true
                })
        );

        await expect(
            page.locator(
                `#surpriseChips .chip[data-s="${scenario.key}"]`
            )
        ).toHaveAttribute("aria-pressed","true");

        pass("Correct surprise scenario selected");

        const button = page.locator("#btn-spin-roulette");
        const engine = page.locator("#go");

        await expect(button).toBeEnabled();

        armed = true;

        await clickCentered(button);

        await expect(page.locator("#err")).toHaveText(
            "Подходящих фильмов не нашлось. Смягчите фильтры или сбросьте историю.",
            {timeout:60000}
        );

        expect(emptyRequests).toBeGreaterThan(0);
        expect(details).toEqual([]);

        pass("Empty result correctly displayed");

        await expect(button).toBeEnabled({
            timeout:60000
        });
        await expect(engine).toBeEnabled();

        pass("Controls recovered after empty result");

        await expect(page.locator(
            `#surpriseChips .chip[data-s="${scenario.key}"]`
        )).toHaveAttribute("aria-pressed","true");

        pass("Scenario preserved after empty result");

        phase = "failure";

        await clickCentered(button);

        await expect(page.locator("#err")).toHaveText(
            "TMDB недоступен, попробуйте ещё раз.",
            {timeout:60000}
        );

        expect(failedRequests).toBeGreaterThan(0);
        expect(details).toEqual([]);

        pass("HTTP 503 correctly displayed");

        await expect(button).toBeEnabled({
            timeout:60000
        });
        await expect(engine).toBeEnabled();

        pass("Controls recovered after HTTP 503");

        await expect(page.locator(
            `#surpriseChips .chip[data-s="${scenario.key}"]`
        )).toHaveAttribute("aria-pressed","true");

        pass("Scenario preserved after HTTP 503");

        expect(errors).toEqual([]);

        pass("No page errors during failure phases");

        console.log("EMPTY_REQUESTS:",emptyRequests);
        console.log("FAILED_REQUESTS:",failedRequests);

        phase = "restored";

        await clickCentered(button);

        await expect.poll(
            () => requests.length,
            {timeout:30000}
        ).toBeGreaterThan(0);

        pass("Real Movie discovery request issued");

        await expect.poll(
            () => details.length,
            {timeout:120000}
        ).toBeGreaterThan(0);

        pass("Selected movie details requested");

        await expect(button).toBeEnabled({
            timeout:120000
        });

        await expect(engine).toBeEnabled();

        pass("Search controls unlocked");

        await expect(page.locator("#err"))
            .toHaveText("");

        pass("No search error");

        expect(requests.length).toBeGreaterThan(0);

        for (const {params:p} of requests) {

            expect(p.with_origin_country)
                .toMatch(/^[A-Z]{2}$/);

            expect(p.include_adult).toBe("false");

            if (scenario.key === "light") {
                expect(p["vote_average.gte"]).toBe("6");

                expect(["200","800"])
                    .toContain(p["vote_count.gte"]);

                expect(p["vote_count.lte"])
                    .toBeUndefined();

                expect(p.with_genres).toMatch(/^\d+$/);

            } else if (scenario.key === "find") {
                expect(p["vote_average.gte"]).toBe("7");

                expect([
                    "40:150","40:350","40:700",
                    "15:80","15:200","15:450"
                ]).toContain(
                    `${p["vote_count.gte"]}:${p["vote_count.lte"]}`
                );

                expect(p.with_genres).toMatch(/^\d+$/);

            } else {
                expect(p["vote_count.gte"]).toBe("10");
                expect(p.sort_by).toBe("popularity.desc");

                expect(p["vote_average.gte"])
                    .toBeUndefined();

                expect(p["vote_average.lte"])
                    .toBeUndefined();

                expect(p["vote_count.lte"])
                    .toBeUndefined();

                expect(p.with_genres).toBeUndefined();
            }
        }

        pass("All requests match scenario constraints");

        const card = page.locator("#film-details");

        await expect(card).toBeVisible({
            timeout:15000
        });

        const title = (
            await page.locator("#title").textContent()
        ).trim();

        const selected = [...movies.values()].find(
            m => m.title === title
        );

        expect(selected).toBeTruthy();
        expect(details).toContain(selected.id);

        await expect(card).toContainText(selected.title);

        pass("Visible movie matches requested details");

        const matching = requests.filter(r =>
            r.ids.includes(selected.id)
        );

        expect(matching.length).toBeGreaterThan(0);

        expect(matching.some(r =>
            selected.origin_country.includes(
                r.params.with_origin_country
            )
        )).toBe(true);

        pass("Selected movie belongs to returned country pool");

        if (scenario.key === "light") {
            expect(selected.vote_average)
                .toBeGreaterThanOrEqual(6);

            expect(selected.vote_count)
                .toBeGreaterThanOrEqual(200);

        } else if (scenario.key === "find") {
            expect(selected.vote_average)
                .toBeGreaterThanOrEqual(7);

            expect(matching.some(({params:p}) =>
                selected.vote_count >=
                    Number(p["vote_count.gte"]) &&
                selected.vote_count <=
                    Number(p["vote_count.lte"])
            )).toBe(true);

        } else {
            expect(selected.vote_average).toBe(4);

            expect(selected.vote_count)
                .toBeGreaterThanOrEqual(10);
        }

        pass("Selected movie satisfies scenario rules");

        await expect.poll(
            () => page.evaluate(
                () => window.MovenGlobe?.isSpinning
            ),
            {timeout:15000}
        ).toBe(false);

        pass("Globe stopped");

        expect(errors).toEqual([]);

        pass("No page errors");

        expect(checks).toBe(19);

        console.log("SELECTED:",JSON.stringify({
            id:selected.id,
            country:selected.origin_country,
            rating:selected.vote_average,
            votes:selected.vote_count,
            genres:selected.genre_ids
        }));

        console.log("CHECKS:",checks);
        console.log("SURPRISE_MOVIE_RECOVERY: PASS");

    } finally {
        console.log(
            "SCENARIO:",scenario.key
        );

        console.log(
            "DISCOVER_REQUESTS:",
            JSON.stringify(requests,null,2)
        );

        console.log(
            "DETAIL_IDS:",JSON.stringify(details)
        );

        console.log(
            "PAGE_ERRORS:",JSON.stringify(errors)
        );
    }
});

}
