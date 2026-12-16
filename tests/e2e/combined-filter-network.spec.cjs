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
        const title = `FT03036 ${media} Valid ${i+1}`;

        return {
            ...structuredClone(base),
            id:(tv ? 9903620 : 9903600)+i,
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
            vote_average:8,
            vote_count:1200,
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
        const title = `FT03036 ${media} Invalid ${i+1}`;

        return {
            ...structuredClone(rows[0]),
            ...patch,
            id:(tv ? 9903680 : 9903660)+i,
            title,
            original_title:title,
            name:title,
            original_name:title
        };
    });

    return {valid:rows,all:[...rows,...invalid]};
}

for (const media of ["movie","tv"]) {

test(`FT-03.03 Combined filters ${media}`,
async ({page,context}) => {

    test.setTimeout(180000);

    const tv = media === "tv";
    const fixtures = makeRows(media);
    const errors = [];
    const requests = [];
    const details = [];

    let armed = false;
    let checks = 0;

    function pass(label) {
        checks++;
        console.log("PASS:",media,label);
    }

    page.on("pageerror",e => errors.push(e.message));

    await installHttpMock(context);

    await page.emulateMedia({
        reducedMotion:"reduce"
    });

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

                const prefix = tv
                    ? "first_air_date"
                    : "primary_release_date";

                const rows = fixtures.all.filter(row => {

                    const date = tv
                        ? row.first_air_date
                        : row.release_date;

                    const genres = String(
                        p.with_genres || ""
                    ).split(",").filter(Boolean);

                    return (
                        (!p.with_origin_country ||
                         row.origin_country.includes(
                             p.with_origin_country
                         )) &&
                        genres.every(id =>
                            row.genre_ids.includes(Number(id))
                        ) &&
                        (!p[prefix+".gte"] ||
                         date >= p[prefix+".gte"]) &&
                        (!p[prefix+".lte"] ||
                         date <= p[prefix+".lte"]) &&
                        row.vote_average >= Number(
                            p["vote_average.gte"] || 0
                        ) &&
                        row.vote_count >= Number(
                            p["vote_count.gte"] || 0
                        ) &&
                        (p.include_adult !== "false" ||
                         !row.adult)
                    );
                });

                requests.push({
                    endpoint:url.pathname,
                    params:p,
                    ids:rows.map(r => r.id)
                });

                await route.fulfill({
                    status:200,
                    contentType:"application/json",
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

            const row = match && fixtures.all.find(
                r => r.id === Number(match[2])
            );

            if (row) {
                details.push({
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

    try {
        await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:15000});

        if (tv) {
            await page.locator("#kg-mode-series").click();
        }

        if (tv) {
            await expect(page.locator("html"))
                .toHaveAttribute("data-kg-media",media);
        } else {
            expect(await page.evaluate(
                () => window.KGSeries.active
            )).toBe(false);

            await expect(page.locator("#view-series"))
                .toBeHidden();

            await expect(page.locator("#kg-mode-films"))
                .toBeVisible();

            await expect(page.locator("#btn-spin-roulette"))
                .toBeVisible();

            await expect(page.locator("#btn-spin-roulette"))
                .toBeEnabled();

            expect(await page.evaluate(() => {
                const button = document.getElementById(
                    "btn-spin-roulette"
                );
                const series = document.getElementById(
                    "view-series"
                );
                return !!button && !!series &&
                    !series.contains(button);
            })).toBe(true);
        }

        pass("Correct media mode");

        await page.locator("#explore-filter-toggle").click();
        const country = page.locator(
            "#country-filter-button"
        );

        await country.evaluate(el => {
            el.scrollIntoView({
                block:"center",
                inline:"nearest",
                behavior:"instant"
            });
        });

        await country.click();

        const italy = page.locator(
            "#country-filter-chips button"
        ).filter({hasText:/^Италия$/});

        await italy.click();

        await expect(italy)
            .toHaveAttribute("aria-pressed","true");

        pass("Italy selected through UI");

        const panel = page.locator(
            "#genre-filter-panel"
        );

        if (await panel.isHidden()) {
            await page.locator(
                "#genre-filter-button"
            ).click();
        }

        const chips = page.locator(
            "#genre-filter-chips"
        );

        const drama = chips.getByRole("button",{
            name:"Драма",exact:true
        });

        const second = chips.getByRole("button",{
            name:tv
                ? "Фантастика и фэнтези"
                : "Комедия",
            exact:true
        });

        await drama.click();
        await second.click();

        await expect(drama)
            .toHaveAttribute("aria-pressed","true");

        await expect(second)
            .toHaveAttribute("aria-pressed","true");

        pass("Two genres selected through UI");

        const years = page.locator(
            "#year-rating-filter"
        );

        if (await years.getAttribute("open") === null) {
            await years.locator("summary").click();
        }

        const inputs = years.locator(
            'input[type="number"]'
        );

        await inputs.nth(0).fill("1990");
        await inputs.nth(1).fill("2010");

        await years.getByRole("button",{
            name:"7.5",exact:true
        }).click();

        const q = await page.evaluate(
            () => currentQuery()
        );

        expect(q.countries).toEqual(["IT"]);

        expect(q.g.split(",").sort()).toEqual(
            (tv ? ["18","10765"] : ["18","35"]).sort()
        );

        expect(q.y).toBe("1990");
        expect(q.yto).toBe("2010");
        expect(q.rmin).toBe("7.5");

        pass("Combined UI query");

        const button = page.locator(
            "#btn-spin-roulette"
        );

        armed = true;

        await button.click();

        await expect.poll(
            () => requests.length,
            {timeout:30000}
        ).toBeGreaterThan(0);

        await expect.poll(
            () => details.length,
            {timeout:120000}
        ).toBeGreaterThan(0);

        await expect(button).toBeEnabled({
            timeout:120000
        });

        await expect(page.locator("#go"))
            .toBeEnabled();

        pass("Search completed and unlocked");

        expect(requests.every(r =>
            r.endpoint === `/3/discover/${media}`
        )).toBe(true);

        pass("Correct discovery endpoint");

        expect(requests.every(r =>
            r.params.with_origin_country === "IT"
        )).toBe(true);

        pass("Country transmitted");

        const expectedGenres = (
            tv ? ["18","10765"] : ["18","35"]
        ).sort();

        for (const r of requests) {
            expect(
                String(r.params.with_genres || "")
                    .split(",").sort()
            ).toEqual(expectedGenres);
        }

        pass("Both genre IDs transmitted with comma");

        const prefix = tv
            ? "first_air_date"
            : "primary_release_date";

        const other = tv
            ? "primary_release_date"
            : "first_air_date";

        for (const r of requests) {
            expect(r.params[prefix+".gte"])
                .toBe("1990-01-01");

            expect(r.params[prefix+".lte"])
                .toBe("2010-12-31");

            expect(r.params[other+".gte"])
                .toBeUndefined();

            expect(r.params[other+".lte"])
                .toBeUndefined();
        }

        pass("Correct media-specific date parameters");

        expect(requests.every(r =>
            r.params["vote_average.gte"] === "7.5"
        )).toBe(true);

        pass("Minimum rating transmitted");

        expect(requests.every(r =>
            r.params.include_adult === "false"
        )).toBe(true);

        pass("Adult exclusion transmitted");

        const validIds = fixtures.valid
            .map(r => r.id).sort((a,b) => a-b);

        for (const r of requests) {
            expect([...r.ids].sort((a,b) => a-b))
                .toEqual(validIds);
        }

        pass("Mock excludes all six invalid records");

        const card = page.locator("#film-details");

        await expect(card).toBeVisible({
            timeout:15000
        });

        const title = (
            await page.locator("#title").textContent()
        )?.trim();

        const selected = fixtures.valid.find(
            r => r.title === title
        );

        expect(selected).toBeTruthy();

        await expect(card).toContainText(
            selected.title
        );

        pass("Visible result belongs to matching pool");

        expect(details.some(d =>
            d.endpoint === media &&
            d.id === selected.id
        )).toBe(true);

        expect(details.every(d =>
            d.endpoint === media &&
            validIds.includes(d.id)
        )).toBe(true);

        pass("Correct detail endpoint and identity");

        await expect(page.locator("#err"))
            .toHaveText("");

        expect(errors).toEqual([]);

        pass("No search or JavaScript errors");

        expect(checks).toBe(15);

        console.log("SELECTED_ID:",selected.id);
        console.log("CHECKS:",checks+"/15");
        console.log("FT03036:",media,"PASS");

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
