"use strict";

const fs = require("node:fs");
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

if (!template?.details || !template?.list) {
    throw new Error("Missing Italian TV fixture");
}

const shows = Array.from({length:12},(_,i) => ({
    ...structuredClone(template.details),
    ...structuredClone(template.list),
    id:9903171+i,
    name:`FT030217 Italian Series ${i+1}`,
    original_name:`FT030217 Italian Series ${i+1}`,
    original_language:"it",
    origin_country:["IT"],
    production_countries:[
        {iso_3166_1:"IT",name:"Italy"}
    ],
    adult:false,
    first_air_date:"2021-03-10",
    vote_average:8,
    vote_count:1200,
    popularity:50-i,
    genre_ids:[18],
    genres:[{id:18,name:"Drama"}]
}));

test("FT-03.02.17 Series search by country",
async ({page,context}) => {
    test.setTimeout(180000);

    const errors = [];
    const requests = [];
    const details = [];
    let armed = false;
    let checks = 0;

    function pass(message) {
        checks++;
        console.log("PASS:",message);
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
                /^\/3\/discover\/(movie|tv)$/.test(url.pathname)
            ) {
                const params = Object.fromEntries(
                    url.searchParams
                );

                delete params.api_key;

                requests.push({
                    endpoint:url.pathname,
                    params
                });

                if (
                    url.pathname === "/3/discover/tv" &&
                    params.with_origin_country === "IT"
                ) {
                    const rows = shows.filter(s =>
                        s.vote_count >= Number(
                            params["vote_count.gte"] || 0
                        ) &&
                        s.vote_average >= Number(
                            params["vote_average.gte"] || 0
                        )
                    );

                    await route.fulfill({
                        status:200,
                        contentType:"application/json",
                        body:JSON.stringify({
                            page:Number(params.page || 1),
                            total_pages:1,
                            total_results:rows.length,
                            results:rows
                        })
                    });
                    return;
                }
            }

            const match = url.pathname.match(
                /^\/3\/(tv|movie)\/(\d+)$/
            );

            const show = match && shows.find(
                s => s.id === Number(match[2])
            );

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

    try {
        const response = await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:15000});

        pass("Application ready");

        await page.locator("#kg-mode-series").click();

        await expect(page.locator("html"))
            .toHaveAttribute("data-kg-media","tv");

        await expect(page.locator("#view-series"))
            .toBeVisible();

        expect(await page.evaluate(
            () => window.KGSeries.active
        )).toBe(true);

        pass("Series mode active");

        await page.locator("#explore-filter-toggle").click();
        const filter = page.locator(
            "#country-filter-button"
        );

        await filter.evaluate(el => {
            el.scrollIntoView({
                block:"center",
                inline:"nearest",
                behavior:"instant"
            });
        });

        await filter.click();

        const italy = page.locator(
            "#country-filter-chips button"
        ).filter({hasText:/^Италия$/});

        await expect(italy).toHaveCount(1);
        await italy.click();

        await expect(italy).toHaveAttribute(
            "aria-pressed","true"
        );

        pass("Italy selected in series mode");

        const button = page.locator(
            "#btn-spin-roulette"
        );

        const engine = page.locator("#go");

        await expect(button).toBeEnabled();

        armed = true;
        await button.click();

        await expect.poll(
            () => requests.filter(r =>
                r.endpoint === "/3/discover/tv" &&
                r.params.with_origin_country === "IT"
            ).length,
            {timeout:30000}
        ).toBeGreaterThan(0);

        pass("TV discovery request for Italy");

        await expect.poll(
            () => details.length,
            {timeout:120000}
        ).toBeGreaterThan(0);

        await expect(button).toBeEnabled({
            timeout:120000
        });

        await expect(engine).toBeEnabled();

        pass("Search completed and controls unlocked");

        await expect(page.locator("#err"))
            .toHaveText("");

        pass("No search error");

        const countryRequests = requests.filter(
            r => r.params.with_origin_country === "IT"
        );

        expect(countryRequests.length)
            .toBeGreaterThan(0);

        expect(countryRequests.every(r =>
            r.endpoint === "/3/discover/tv"
        )).toBe(true);

        pass("Italian discovery uses TV endpoint");

        expect(countryRequests.every(r =>
            r.params.include_adult === "false"
        )).toBe(true);

        pass("Adult exclusion request parameter");

        const card = page.locator("#film-details");

        await expect(card).toBeVisible({
            timeout:15000
        });

        const title = (
            await page.locator("#title").textContent()
        )?.trim();

        const selected = shows.find(
            s => s.name === title
        );

        expect(selected).toBeTruthy();

        await expect(card).toContainText(
            selected.name
        );

        pass("Visible series belongs to Italian fixture pool");

        expect(details.some(d =>
            d.endpoint === "tv" &&
            d.id === selected.id
        )).toBe(true);

        expect(details.every(d =>
            d.endpoint === "tv"
        )).toBe(true);

        pass("Selected series details use raw TV ID");

        const state = await page.evaluate(() => ({
            active:window.KGSeries.active,
            countries:JSON.parse(
                localStorage.getItem(
                    "series.countryFilters"
                ) || "[]"
            )
        }));

        expect(state.active).toBe(true);
        expect(state.countries).toContain("IT");

        pass("Series country selection preserved");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(12);

        console.log("SELECTED_TV_ID:",selected.id);
        console.log("SELECTED_TITLE:",title);
        console.log("CHECKS:",checks);
        console.log("SERIES_COUNTRY_SEARCH: PASS");

    } finally {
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
