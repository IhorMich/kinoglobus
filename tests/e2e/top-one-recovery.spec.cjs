"use strict";

const fs = require("node:fs");
const assert = require("node:assert/strict");

const {test,expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const movieData = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/movies.json","utf8"
));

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

walk(movieData);

assert.ok(templates.length);

const movieTemplate = templates.sort(
    (a,b) => Object.keys(b).length -
             Object.keys(a).length
)[0];

const seriesData = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/series.json","utf8"
));

const seriesTemplate = seriesData.series.find(
    s => s.id === 920001
);

assert.ok(seriesTemplate?.details);
assert.ok(seriesTemplate?.list);

function makeRows(media) {
    const tv = media === "tv";
    const genreIds = tv ? [18,10765] : [18,35];

    const base = tv
        ? {
            ...structuredClone(seriesTemplate.details),
            ...structuredClone(seriesTemplate.list)
        }
        : structuredClone(movieTemplate);

    const rows = Array.from({length:12},(_,i) => {
        const title = `FT030712 ${media} Valid ${i+1}`;

        return {
            ...structuredClone(base),
            id:(tv ? 9912120 : 9912100)+i,
            title,
            original_title:title,
            name:title,
            original_name:title,
            original_language:"it",
            adult:false,
            origin_country:["IT"],
            production_countries:[
                {iso_3166_1:"IT",name:"Italy"}
            ],
            release_date:"2005-06-15",
            first_air_date:"2005-06-15",
            vote_average:i===0 ? 8.5 : i===1 ? 9 : 8,
            vote_count:i===0 ? 10000 : 1000,
            popularity:50-i,
            genre_ids:genreIds,
            genres:genreIds.map(id => ({
                id,name:String(id)
            }))
        };
    });

    const invalid = [
        {
            origin_country:["FR"],
            production_countries:[
                {iso_3166_1:"FR",name:"France"}
            ]
        },
        {
            genre_ids:[18],
            genres:[{id:18,name:"Drama"}]
        },
        {
            release_date:"1980-01-01",
            first_air_date:"1980-01-01"
        },
        {
            release_date:"2020-01-01",
            first_air_date:"2020-01-01"
        },
        {vote_average:6},
        {adult:true}
    ].map((patch,i) => {
        const title = `FT030712 ${media} Invalid ${i+1}`;

        return {
            ...structuredClone(rows[0]),
            vote_average:9.9,
            vote_count:20000,
            ...patch,
            id:(tv ? 9912180 : 9912160)+i,
            title,
            original_title:title,
            name:title,
            original_name:title
        };
    });

    return {valid:rows,all:[...rows,...invalid]};
}


for (const media of ["movie","tv"]) {

test(`FT-03.07 Top-1 recovery ${media}`,
async ({page,context}) => {

    test.setTimeout(300000);

    const tv = media === "tv";
    const fixtures = makeRows(media);
    const errors = [];
    const requests = [];
    const details = [];

    let phase = "empty";
    let armed = false;
    let checks = 0;

    function pass(label) {
        checks++;
        console.log("PASS:",media,label);
    }

    page.on("pageerror",e => errors.push(e.message));

    await installHttpMock(context);
    await page.emulateMedia({reducedMotion:"reduce"});

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route => {

            const url = new URL(route.request().url());

            if (
                armed &&
                /^\/3\/discover\/(movie|tv)$/
                    .test(url.pathname)
            ) {
                const p = Object.fromEntries(
                    url.searchParams
                );

                delete p.api_key;

                const entry = {
                    phase,
                    endpoint:url.pathname,
                    params:p,
                    ids:[]
                };

                requests.push(entry);

                if (phase === "failure") {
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

                let rows = phase === "empty"
                    ? []
                    : structuredClone(fixtures.valid);

                if (
                    phase === "changed" &&
                    p.sort_by === "vote_average.desc"
                ) {
                    rows[0].vote_average = 9.5;
                }

                rows = rows.filter(r =>
                    r.vote_count >= Number(
                        p["vote_count.gte"] || 0
                    ) &&
                    r.vote_count <= Number(
                        p["vote_count.lte"] || Infinity
                    ) &&
                    r.vote_average >= Number(
                        p["vote_average.gte"] || 0
                    ) &&
                    r.vote_average <= Number(
                        p["vote_average.lte"] || Infinity
                    )
                );

                if (p.sort_by === "vote_count.desc") {
                    rows.sort((a,b) =>
                        b.vote_count-a.vote_count
                    );
                } else {
                    rows.sort((a,b) =>
                        b.vote_average-a.vote_average
                    );
                }

                entry.ids = rows.map(r => r.id);
                entry.ratings = rows.map(r => ({
                    id:r.id,
                    rating:r.vote_average,
                    votes:r.vote_count
                }));

                await route.fulfill({
                    status:200,
                    contentType:"application/json",
                    headers:{
                        "access-control-allow-origin":"*"
                    },
                    body:JSON.stringify({
                        page:Number(p.page || 1),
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

            const row = match && fixtures.valid.find(
                r => r.id === Number(match[2])
            );

            if (row) {
                details.push({
                    phase,
                    endpoint:match[1],
                    id:row.id
                });

                await route.fulfill({
                    status:200,
                    contentType:"application/json",
                    body:JSON.stringify(row)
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

    const button = page.locator("#btn-spin-roulette");
    const top = page.locator("#btn-top-one");
    const error = page.locator("#err");

    async function ready() {
        await expect(page.locator("html"))
            .not.toHaveClass(/kg-launch-pending/,{
                timeout:15000
            });

        await expect(page.locator("#kg-launch-splash"))
            .toHaveCount(0,{timeout:15000});
    }

    async function configure() {
        if (
            tv &&
            !(await page.evaluate(
                () => window.KGSeries?.active
            ))
        ) {
            await clickCentered(
                page.locator("#kg-mode-series")
            );
        }

        await expect.poll(() =>
            page.evaluate(() => window.KGSeries?.active)
        ).toBe(tv);

        let q = await page.evaluate(() => currentQuery());

        if (!q.countries?.includes("IT")) {
            if (await page.locator("#explore-filters:not([open])").count()) await page.locator("#explore-filter-toggle").click();
            await clickCentered(
                page.locator("#country-filter-button")
            );

            const italy = page.locator(
                "#country-filter-chips button"
            ).filter({hasText:/^Италия$/});

            await clickCentered(italy);

            await expect(italy)
                .toHaveAttribute("aria-pressed","true");
        }

        if (await top.getAttribute("aria-pressed") !== "true") {
            await clickCentered(top);
        }

        await expect(top)
            .toHaveAttribute("aria-pressed","true");

        q = await page.evaluate(() => currentQuery());

        expect(q.countries).toEqual(["IT"]);

        return q;
    }

    async function unlocked() {
        await expect(button).toBeEnabled({
            timeout:120000
        });

        await expect(page.locator("#go")).toBeEnabled();

        await expect.poll(() =>
            page.evaluate(
                () => window.MovenGlobe?.isSpinning
            ),
            {timeout:15000}
        ).toBe(false);
    }

    async function preserved(query) {
        await expect(top)
            .toHaveAttribute("aria-pressed","true");

        expect(await page.evaluate(
            () => currentQuery()
        )).toEqual(query);

        expect(await page.evaluate(
            () => window.KGSeries?.active
        )).toBe(tv);
    }

    function phaseRequests(key) {
        return requests.filter(r => r.phase === key);
    }

    try {
        await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        await ready();

        let query = await configure();

        pass("Correct media and country selected");

        armed = true;

        await clickCentered(button);

        await expect(error).toHaveText(
            /не наш[её]л(?:ся|ось)/i,
            {timeout:60000}
        );

        expect(phaseRequests("empty").length)
            .toBeGreaterThan(0);

        expect(details).toEqual([]);

        pass("Empty catalog rejected without winner");

        await unlocked();
        pass("Controls recovered after empty catalog");

        await preserved(query);
        pass("Filters preserved after empty catalog");

        armed = false;

        await page.reload({
            waitUntil:"domcontentloaded"
        });

        await ready();

        query = await configure();

        pass("Fresh session bypasses cached empty result");

        phase = "failure";
        armed = true;

        await clickCentered(button);

        await expect(error).toHaveText(
            "TMDB недоступен, попробуйте ещё раз.",
            {timeout:60000}
        );

        expect(phaseRequests("failure").length)
            .toBeGreaterThan(0);

        expect(details).toEqual([]);

        pass("HTTP 503 rejected without winner");

        await unlocked();
        pass("Controls recovered after HTTP 503");

        await preserved(query);
        pass("Filters preserved after HTTP 503");

        phase = "changed";

        await clickCentered(button);

        await expect(error).toHaveText(
            /Не удалось подтвердить первое место/i,
            {timeout:60000}
        );

        const changed = phaseRequests("changed");

        const seed = changed.find(r =>
            r.params.sort_by === "vote_count.desc"
        );

        const verify = changed.find(r =>
            r.params.sort_by === "vote_average.desc"
        );

        expect(seed).toBeTruthy();
        expect(verify).toBeTruthy();

        const id = fixtures.valid[0].id;

        expect(seed.ratings.find(r => r.id === id).rating)
            .toBe(8.5);

        expect(verify.ratings.find(r => r.id === id).rating)
            .toBe(9.5);

        pass("Same candidate changes during ranking");

        expect(details).toEqual([]);

        pass("Changed catalog rejected without false winner");

        await unlocked();
        pass("Controls recovered after catalog change");

        await preserved(query);
        pass("Filters preserved after catalog change");

        expect(errors).toEqual([]);

        pass("No JavaScript errors during failure phases");

        phase = "restored";

        await clickCentered(button);

        await expect.poll(
            () => phaseRequests("restored").length,
            {timeout:30000}
        ).toBeGreaterThan(0);

        pass("Fresh network search after failure");

        await expect.poll(
            () => details.length,
            {timeout:120000}
        ).toBeGreaterThan(0);

        await unlocked();

        pass("Successful search unlocks controls");

        await expect(error).toHaveText("");

        pass("Previous error cleared");

        const weighted = r =>
            (r.vote_count*r.vote_average+800*6.6) /
            (r.vote_count+800);

        const winner = [...fixtures.valid].sort(
            (a,b) => weighted(b)-weighted(a)
        )[0];

        const raw = [...fixtures.valid].sort(
            (a,b) => b.vote_average-a.vote_average
        )[0];

        expect(winner.id).not.toBe(raw.id);

        await expect(page.locator("#film-details"))
            .toBeVisible({timeout:15000});

        await expect(page.locator("#title"))
            .toHaveText(winner.title);

        pass("Exact weighted winner displayed after recovery");

        expect(details.some(d =>
            d.phase === "restored" &&
            d.endpoint === media &&
            d.id === winner.id
        )).toBe(true);

        expect(details.every(d =>
            d.phase === "restored" &&
            d.endpoint === media
        )).toBe(true);

        pass("Correct winner detail identity");

        expect(requests.every(r =>
            r.endpoint === `/3/discover/${media}` &&
            r.params.with_origin_country === "IT" &&
            r.params.include_adult === "false"
        )).toBe(true);

        pass("Correct media and country across all phases");

        await preserved(query);
        pass("Filters preserved after successful recovery");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(21);

        console.log("WINNER:",JSON.stringify({
            media,
            id:winner.id,
            weighted:weighted(winner)
        }));

        console.log("CHECKS:",checks+"/21");
        console.log("TOP_ONE_RECOVERY:",media,"PASS");

    } finally {
        console.log(
            "DISCOVER_REQUESTS:",
            JSON.stringify(requests,null,2)
        );

        console.log(
            "DETAIL_REQUESTS:",
            JSON.stringify(details,null,2)
        );

        console.log("PAGE_ERRORS:",errors.length);
    }
});
}
