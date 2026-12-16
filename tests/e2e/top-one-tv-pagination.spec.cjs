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

const entry = fixture.series.find(
    s => s.id === 920001
);
assert.ok(entry?.details);
assert.ok(entry?.list);
const template = {...entry.details,...entry.list};

assert.ok(template);

function weighted(f) {
    return (
        f.vote_count * f.vote_average + 800 * 6.6
    ) / (f.vote_count + 800);
}

test("FT-03.07 TV multipage exact weighted winner",
async ({page,context}) => {
    test.setTimeout(180000);

    const errors = [];
    const requests = [];
    const details = [];
    const pools = new Map();
    const movies = new Map();

    let armed = false;
    let checks = 0;
    let nextId = 9918000;

    function pass(message) {
        checks++;
        console.log("PASS:",message);
    }

    page.on("pageerror",e => errors.push(e.message));

    await installHttpMock(context);

    function getPool(cc) {
        if(pools.has(cc)) return pools.get(cc);

        const specs = [
            ...Array.from({length:25},(_,i) =>
                [`Vote leader ${i}`,7.5,12000]
            ),
            ...Array.from({length:25},(_,i) =>
                [`Rating leader ${i}`,9.5,1000]
            ),
            ["Weighted winner",9.0,10000],
            ["Ineligible low votes",10,199],
            ["Ineligible low rating",6.99,30000]
        ];

        const rows = specs.map(([name,rating,votes]) => {
            const id = nextId++;

            const film = {
                ...template,
                id,
                adult:false,
                title:`FT0307 ${cc} ${name}`,
                original_title:`FT0307 ${cc} ${name}`,
                name:`FT0307 ${cc} ${name}`,
                original_name:`FT0307 ${cc} ${name}`,
                first_air_date:"2020-06-15",
                origin_country:[cc],
                production_countries:[
                    {iso_3166_1:cc,name:cc}
                ],
                vote_average:rating,
                vote_count:votes,
                popularity:100,
                release_date:"2020-06-15",
                genre_ids:[18],
                genres:[{id:18,name:"Drama"}]
            };

            movies.set(id,film);
            return film;
        });

        pools.set(cc,rows);
        return rows;
    }

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route => {
            const url = new URL(route.request().url());
            const p = Object.fromEntries(url.searchParams);

            delete p.api_key;

            if(
                armed &&
                url.pathname === "/3/discover/tv" &&
                p.with_origin_country
            ) {
                const cc = p.with_origin_country;

                const rows = getPool(cc).filter(f =>
                    f.vote_count >= Number(
                        p["vote_count.gte"] || 0
                    ) &&
                    f.vote_count <= Number(
                        p["vote_count.lte"] || Infinity
                    ) &&
                    f.vote_average >= Number(
                        p["vote_average.gte"] || 0
                    ) &&
                    f.vote_average <= Number(
                        p["vote_average.lte"] || Infinity
                    )
                );

                if(p.sort_by === "vote_count.desc") {
                    rows.sort((a,b) =>
                        b.vote_count-a.vote_count
                    );
                } else if(
                    p.sort_by === "vote_average.desc"
                ) {
                    rows.sort((a,b) =>
                        b.vote_average-a.vote_average
                    );
                }

                const number = Number(p.page || 1);
                const result = rows.slice(
                    (number-1)*20,number*20
                );

                requests.push({
                    params:p,
                    total:rows.length,
                    ids:result.map(f => f.id)
                });

                await route.fulfill({
                    status:200,
                    contentType:"application/json",
                    body:JSON.stringify({
                        page:number,
                        total_pages:Math.ceil(rows.length/20),
                        total_results:rows.length,
                        results:result
                    })
                });

                return;
            }

            const match = url.pathname.match(
                /^\/3\/tv\/(\d+)$/
            );

            const film = match
                ? movies.get(Number(match[1]))
                : null;

            if(film) {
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
        if(location.origin !== origin) return;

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

        await clickCentered(page.locator("#kg-mode-series"));

        await expect(page.locator("html"))
            .toHaveAttribute("data-kg-media","tv");

        await expect.poll(() => page.evaluate(
            () => window.KGSeries?.active
        )).toBe(true);

        pass("Application loaded in TV mode");

        await page.locator("#explore-filter-toggle").click();
        await clickCentered(
            page.locator("#country-filter-button")
        );

        const italy = page.locator(
            "#country-filter-chips button"
        ).filter({hasText:/^Италия$/});

        await clickCentered(italy);

        await expect(italy)
            .toHaveAttribute("aria-pressed","true");

        pass("Italy selected through real UI");

        const top = page.locator("#btn-top-one");

        await clickCentered(top);

        await expect(top)
            .toHaveAttribute("aria-pressed","true");

        pass("Top-1 selected through real UI");

        const button = page.locator("#btn-spin-roulette");

        await expect(button).toBeEnabled();

        armed = true;

        await clickCentered(button);

        await expect.poll(
            () => requests.length,
            {timeout:30000}
        ).toBeGreaterThan(0);

        pass("Real TV discovery request issued");

        await expect.poll(
            () => details.length,
            {timeout:120000}
        ).toBeGreaterThan(0);

        pass("TV details requested");

        await expect(button).toBeEnabled({
            timeout:120000
        });

        await expect(page.locator("#go")).toBeEnabled();

        pass("Search controls unlocked");

        await expect(page.locator("#err")).toHaveText("");

        pass("No search error");

        const seed = requests[0].params;

        expect(seed.sort_by).toBe("vote_count.desc");
        expect(seed["vote_count.gte"]).toBe("200");
        expect(seed["vote_average.gte"]).toBe("7");
        expect(seed.page).toBe("1");

        pass("Exact ranking starts with vote-count seed");

        expect(requests.some(r =>
            r.params.sort_by === "vote_average.desc"
        )).toBe(true);

        pass("Rating verification request issued");

        for(const {params:p} of requests) {
            expect(p.include_adult).toBe("false");

            expect(p.with_origin_country)
                .toMatch(/^[A-Z]{2}$/);

            expect([
                "vote_count.desc",
                "vote_average.desc"
            ]).toContain(p.sort_by);

            expect(Number(p["vote_count.gte"]))
                .toBeGreaterThanOrEqual(200);

            expect(Number(p["vote_average.gte"]))
                .toBeGreaterThanOrEqual(7);

            expect(p.with_origin_country).toBe("IT");

            expect(Number(p.page))
                .toBeGreaterThanOrEqual(1);

            expect(Number(p.page))
                .toBeLessThanOrEqual(500);
        }

        pass("All requests respect ranking constraints");

        const card = page.locator("#film-details");

        await expect(card).toBeVisible({
            timeout:15000
        });

        const title = (
            await page.locator("#title").textContent()
        ).trim();

        const selected = [...movies.values()].find(
            f => f.title === title
        );

        expect(selected).toBeTruthy();
        expect(details).toContain(selected.id);

        await expect(card).toContainText(selected.title);

        pass("Visible series matches requested details");

        const cc = selected.origin_country[0];
        const completePool = pools.get(cc);

        expect(completePool.length).toBe(53);

        const pool = completePool.filter(f =>
            f.vote_count >= 200 &&
            f.vote_average >= 7
        );

        const excluded = completePool.filter(f =>
            !pool.includes(f)
        );

        expect(excluded.length).toBe(2);

        for (const row of excluded) {
            expect(requests.some(r =>
                r.ids.includes(row.id)
            )).toBe(false);

            expect(details).not.toContain(row.id);
        }

        pass("Both ineligible TV candidates excluded");

        expect(selected.origin_country).toEqual(["IT"]);

        pass("Winner belongs to explicitly selected Italy");

        const expected = [...pool].sort(
            (a,b) => weighted(b)-weighted(a)
        )[0];

        const rawLeader = [...pool].sort(
            (a,b) => b.vote_average-a.vote_average
        )[0];

        expect(expected.id).not.toBe(rawLeader.id);

        expect(weighted(expected))
            .toBeGreaterThan(weighted(rawLeader));

        pass("Independent oracle distinguishes weighted and raw leaders");

        expect(selected.id).toBe(expected.id);
        expect(selected.vote_average).toBe(9.0);
        expect(selected.vote_count).toBe(10000);

        pass("Exact weighted winner displayed");

        expect(pool.length).toBe(51);

        pass("Eligible synthetic catalog contains 51 series");

        const byVotes = [...pool].sort(
            (a,b) => b.vote_count-a.vote_count
        );

        const byRating = [...pool].sort(
            (a,b) => b.vote_average-a.vote_average
        );

        expect(
            byVotes.findIndex(f => f.id === selected.id)
        ).toBe(25);

        pass("Winner outside first raw vote-count page");

        expect(
            byRating.findIndex(f => f.id === selected.id)
        ).toBe(25);

        pass("Winner outside first raw rating page");

        const countryRequests = requests.filter(
            r => r.params.with_origin_country === cc
        );

        const seedRequest = countryRequests.find(
            r => r.params.sort_by === "vote_count.desc"
        );

        expect(seedRequest).toBeTruthy();
        expect(seedRequest.ids).not.toContain(selected.id);

        pass("Winner absent from actual seed response");

        const laterPages = countryRequests.filter(
            r => Number(r.params.page) > 1
        );

        expect(laterPages.length).toBeGreaterThan(0);

        pass("Actual network pagination executed");

        expect(laterPages.some(
            r => r.ids.includes(selected.id)
        )).toBe(true);

        pass("Winner discovered on later network page");

        expect(requests.some(r =>
            r.params.with_origin_country === cc &&
            r.ids.includes(selected.id)
        )).toBe(true);

        pass("Winner belongs to returned country pool");

        await expect.poll(
            () => page.evaluate(
                () => window.MovenGlobe?.isSpinning
            ),
            {timeout:15000}
        ).toBe(false);

        pass("Globe stopped");

        await expect(top)
            .toHaveAttribute("aria-pressed","true");

        pass("Top-1 remains selected");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(25);

        console.log("SELECTED:",JSON.stringify({
            id:selected.id,
            country:cc,
            title:selected.title,
            rating:selected.vote_average,
            votes:selected.vote_count,
            weighted:weighted(selected)
        }));

        console.log("CHECKS:",checks);
        console.log("TOP_ONE_TV_PAGINATION: PASS");

    } finally {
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
