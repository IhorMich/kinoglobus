"use strict";

const fs = require("node:fs");
const assert = require("node:assert/strict");

const {test,expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const fixture = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/series.json","utf8"
));

const template = fixture.series.find(
    s => s.id === 920001
);

assert.ok(template?.details);
assert.ok(template?.list);

const normalGenres = [
    "10759","16","35","80","99","18",
    "10751","9648","10765","10768","37"
];

const unusualGenres = [
    "10765","9648","37","16","99","10768"
];

const scenarios = [
    {
        key:"light",
        label:"Лёгкое удивление emoji_objects",
        minimum:200,
        votes:1000
    },
    {
        key:"find",
        label:"Настоящее открытие explore",
        minimum:30,
        votes:100
    },
    {
        key:"wild",
        label:"Полная случайность shuffle",
        minimum:50,
        votes:100
    }
];

for (const scenario of scenarios) {

test(`FT-03.06 TV recovery ${scenario.key}`,
async ({page,context}) => {

    test.setTimeout(300000);

    const errors = [];
    const requests = [];
    const details = [];
    const shows = new Map();
    const pools = new Map();

    let armed = false;
    let phase = "empty";
    let emptyRequests = 0;
    let failedRequests = 0;
    let checks = 0;
    let nextId = 9906000;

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
                /^\/3\/discover\/(movie|tv)$/
                    .test(url.pathname)
            ) {

                const cc = params.with_origin_country;
                const genre = params.with_genres || "";
                const key = `${cc}|${genre}`;

                if (
                    url.pathname !== "/3/discover/tv" ||
                    !cc
                ) {
                    requests.push({
                        endpoint:url.pathname,
                        params,
                        ids:[]
                    });

                    await route.fallback();
                    return;
                }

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

                if (!pools.has(key)) {

                    const genreIds = genre
                        ? genre.split(/[,|]/).map(Number)
                        : [18];

                    const rows = Array.from(
                        {length:20},(_,i) => {

                            const id = nextId++;
                            const name =
                                `FT0306 ${scenario.key} ${id}`;

                            const show = {
                                ...structuredClone(
                                    template.details
                                ),
                                ...structuredClone(
                                    template.list
                                ),
                                id,
                                name,
                                original_name:name,
                                adult:false,
                                origin_country:[cc],
                                production_countries:[
                                    {
                                        iso_3166_1:cc,
                                        name:cc
                                    }
                                ],
                                first_air_date:"2021-03-10",
                                vote_average:8,
                                vote_count:scenario.votes,
                                popularity:10+i%10,
                                genre_ids:genreIds,
                                genres:genreIds.map(id => ({
                                    id,
                                    name:`Genre ${id}`
                                }))
                            };

                            shows.set(id,show);
                            return show;
                        }
                    );

                    pools.set(key,rows);
                }

                const rows = pools.get(key).filter(s =>
                    s.vote_count >= Number(
                        params["vote_count.gte"] || 0
                    ) &&
                    s.vote_count <= Number(
                        params["vote_count.lte"] || Infinity
                    ) &&
                    s.vote_average >= Number(
                        params["vote_average.gte"] || 0
                    ) &&
                    (
                        params.include_adult !== "false" ||
                        !s.adult
                    )
                );

                requests.push({
                    endpoint:url.pathname,
                    params,
                    ids:rows.map(s => s.id)
                });

                await route.fulfill({
                    status:200,
                    contentType:"application/json",
                    body:JSON.stringify({
                        page:Number(params.page || 1),
                        total_pages:rows.length ? 1 : 0,
                        total_results:rows.length,
                        results:rows
                    })
                });

                return;
            }

            const match = url.pathname.match(
                /^\/3\/(movie|tv)\/(\d+)$/
            );

            const show = match
                ? shows.get(Number(match[2]))
                : null;

            if (show) {

                details.push({
                    endpoint:match[1],
                    id:show.id
                });

                await route.fulfill({
                    status:200,
                    contentType:"application/json",
                    body:JSON.stringify(show)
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

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:15000});

        if (!(await page.evaluate(
            () => window.KGSeries?.active
        ))) {
            await clickCentered(
                page.locator("#kg-mode-series")
            );
        }

        await expect.poll(
            () => page.evaluate(
                () => window.KGSeries?.active
            )
        ).toBe(true);

        pass("Application loaded in TV mode");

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

        pass("Correct TV surprise scenario selected");

        const button = page.locator("#btn-spin-roulette");

        await expect(button).toBeEnabled();

        const engine = page.locator("#go");
        const selectedChip = page.locator(
            `#surpriseChips .chip[data-s="${scenario.key}"]`
        );

        armed = true;

        await clickCentered(button);

        await expect(page.locator("#err")).toHaveText(
            "Подходящих сериалов не нашлось. Смягчите фильтры или сбросьте историю.",
            {timeout:60000}
        );

        expect(emptyRequests).toBeGreaterThan(0);
        expect(details).toEqual([]);
        expect(requests).toEqual([]);

        pass("Empty TV result correctly displayed");

        await expect(button).toBeEnabled({
            timeout:60000
        });

        await expect(engine).toBeEnabled();

        pass("Controls recovered after empty result");

        await expect(selectedChip)
            .toHaveAttribute("aria-pressed","true");

        pass("TV scenario preserved after empty result");

        phase = "failure";

        await clickCentered(button);

        await expect(page.locator("#err")).toHaveText(
            "TMDB недоступен, попробуйте ещё раз.",
            {timeout:60000}
        );

        expect(failedRequests).toBeGreaterThan(0);
        expect(details).toEqual([]);
        expect(requests).toEqual([]);

        pass("HTTP 503 correctly displayed");

        await expect(button).toBeEnabled({
            timeout:60000
        });

        await expect(engine).toBeEnabled();

        pass("Controls recovered after HTTP 503");

        await expect(selectedChip)
            .toHaveAttribute("aria-pressed","true");

        pass("TV scenario preserved after HTTP 503");

        expect(errors).toEqual([]);

        expect(await page.evaluate(
            () => window.KGSeries?.active
        )).toBe(true);

        pass("TV mode preserved without page errors");

        console.log("EMPTY_REQUESTS:",emptyRequests);
        console.log("FAILED_REQUESTS:",failedRequests);

        phase = "restored";

        await clickCentered(button);

        await expect.poll(
            () => requests.length,
            {timeout:30000}
        ).toBeGreaterThan(0);

        expect(requests.some(r =>
            r.endpoint === "/3/discover/tv"
        )).toBe(true);

        pass("Real TV discovery request issued");

        await expect.poll(
            () => details.length,
            {timeout:120000}
        ).toBeGreaterThan(0);

        pass("Selected series details requested");

        await expect(button).toBeEnabled({
            timeout:120000
        });

        await expect(page.locator("#go"))
            .toBeEnabled();

        pass("Search controls unlocked");

        await expect(page.locator("#err"))
            .toHaveText("");

        pass("No search error");

        expect(requests.length).toBeGreaterThan(0);

        for (const {endpoint,params:p} of requests) {

            expect(endpoint).toBe("/3/discover/tv");

            expect(p.with_origin_country)
                .toMatch(/^[A-Z]{2}$/);

            expect(p.include_adult).toBe("false");

            expect(p["vote_average.gte"]).toBe("7");

            expect(p["vote_count.gte"])
                .toBe(String(scenario.minimum));

            expect(p.sort_by)
                .toBe("vote_average.desc");

            expect(p["vote_average.lte"])
                .toBeUndefined();

            expect(p["vote_count.lte"]).toBe(
                scenario.key === "find"
                    ? "1500"
                    : undefined
            );

            expect(
                scenario.key === "wild"
                    ? unusualGenres
                    : normalGenres
            ).toContain(p.with_genres);

            expect(p.page).toBe("1");
        }

        pass("All requests match TV scenario constraints");

        const card = page.locator("#film-details");

        await expect(card).toBeVisible({
            timeout:15000
        });

        const title = (
            await page.locator("#title").textContent()
        ).trim();

        const selected = [...shows.values()].find(
            s => s.name === title
        );

        expect(selected).toBeTruthy();

        await expect(card)
            .toContainText(selected.name);

        expect(details.some(d =>
            d.endpoint === "tv" &&
            d.id === selected.id
        )).toBe(true);

        expect(details.every(d =>
            d.endpoint === "tv"
        )).toBe(true);

        pass("Visible series matches raw TV detail ID");

        const matching = requests.filter(r =>
            r.ids.includes(selected.id)
        );

        expect(matching.length).toBeGreaterThan(0);

        expect(matching.some(r =>
            selected.origin_country.includes(
                r.params.with_origin_country
            ) &&
            selected.genre_ids.includes(
                Number(r.params.with_genres)
            )
        )).toBe(true);

        pass("Selected series belongs to country and genre pool");

        expect(selected.adult).toBe(false);

        expect(selected.vote_average)
            .toBeGreaterThanOrEqual(7);

        expect(selected.vote_average)
            .toBeLessThanOrEqual(10);

        expect(selected.vote_count)
            .toBeGreaterThanOrEqual(scenario.minimum);

        if (scenario.key === "find") {

            expect(selected.vote_count)
                .toBeLessThanOrEqual(1500);

            expect(selected.popularity)
                .toBeGreaterThanOrEqual(0);

            expect(selected.popularity)
                .toBeLessThanOrEqual(25);
        }

        pass("Selected series satisfies scenario rules");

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
            popularity:selected.popularity,
            genres:selected.genre_ids
        }));

        console.log("CHECKS:",checks);
        console.log("SURPRISE_TV_RECOVERY: PASS");

    } finally {

        console.log("SCENARIO:",scenario.key);

        console.log(
            "DISCOVER_REQUESTS:",
            JSON.stringify(requests,null,2)
        );

        console.log(
            "DETAIL_REQUESTS:",
            JSON.stringify(details,null,2)
        );

        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});

}
