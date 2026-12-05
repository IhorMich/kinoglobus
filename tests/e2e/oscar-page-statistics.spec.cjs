"use strict";

const fs = require("node:fs");
const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

const template = JSON.parse(fs.readFileSync(
    "tests/fixtures/tmdb/movies.json", "utf8"
)).movies.find(x => x.id === 910001).details;

const entries = [
    [1054867, "One Battle After Another", 2025],
    [1064213, "Anora", 2024],
    [872585, "Oppenheimer", 2023],
    [545611, "Everything Everywhere All at Once", 2022],
    [776503, "CODA", 2021],
    [581734, "Nomadland", 2020],
    [989007, "Controlled Laureate A", 2018],
    [989008, "Controlled Laureate B", 2014],
    [989009, "Controlled Laureate C", 2007],
    [989010, "Controlled Laureate D", 1999],
    [989011, "Controlled Laureate E", 1982],
    [989012, "Controlled Laureate F", 1959],
    [989013, "Controlled Laureate G", 1948]
];

entries.push(...Array.from({length:13},(_,i)=>[
    989014+i, `Controlled Historical Laureate ${i+1}`, 1947-i
]));

const films = entries.map(([id,title,year],index) => ({
    ...structuredClone(template),
    id,
    title,
    original_title: title,
    release_date: `${year}-06-15`,
    adult: false,
    media_type: "movie",
    vote_average: 7 + index / 10,
    vote_count: 1000,
    popularity: 100 - index,
    origin_country: [index<12?"US":index<24?"GB":"FR"],
    production_countries: [
        {
            iso_3166_1: index<12?"US":index<24?"GB":"FR",
            name: index<12?"United States":index<24?"United Kingdom":"France"
        }
    ],
    genre_ids: [18],
    genres: [{id: 18, name: "Drama"}],
    poster_path: null,
    backdrop_path: null
}));

const ordered = films.map(f => f.id);
const watched = ordered[0];

test("FT-04.04 Oscar statistics and daily laureate",
async ({page,context}) => {

    test.setTimeout(120000);

    const errors = [];
    const requests = [];
    let checks = 0;

    function pass(label) {
        checks++;
        console.log("PASS:", label);
    }

    page.on("pageerror", e => errors.push(e.message));

    await installHttpMock(context);

    await page.route("https://api.themoviedb.org/3/**",
    async route => {
        const url = new URL(route.request().url());

        if (route.request().method() !== "GET")
            return route.fallback();

        let data;

        if (url.pathname === "/3/list/101353") {
            requests.push(url.pathname);

            data = {
                id: 101353,
                page: 1,
                total_pages: 1,
                total_results: films.length,
                item_count: films.length,
                items: films
            };
        } else {
            const match = url.pathname.match(/^\/3\/movie\/(\d+)$/);
            if (!match) return route.fallback();

            data = films.find(f => f.id === Number(match[1]));
            if (!data) return route.fallback();
        }

        await route.fulfill({
            status: 200,
            contentType: "application/json",
            headers: {"access-control-allow-origin": "*"},
            body: JSON.stringify(data)
        });
    });

    await context.addInitScript(({origin,watched}) => {
        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey", JSON.stringify("moven-test-key")
        );

        localStorage.setItem("seen", JSON.stringify([]));
        localStorage.setItem("kgHideWatchedCollections", "false");
        localStorage.setItem("kgHideWatchedRoulette", "false");

    }, {origin: LOCAL_ORIGIN,watched});

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(page.locator("#kg-launch-splash"))
        .toHaveCount(0, {timeout: 15000});

    await page.locator('[data-view="collections"]:visible')
        .first().click();

    await page.locator('[data-collection-route="oscar"]:visible')
        .click();

    const root = page.locator("#view-oscar");
    const count = root.locator("#oscar-list-count");
    const more = root.locator("#oscar-more");
    const all = root.locator("#oscar-show-all");
    const era = root.locator("#oscar-list-era");

    const ids = () => root.locator(
        "#oscar-list [data-oscar-open]"
    ).evaluateAll(nodes =>
        nodes.map(n => Number(n.dataset.oscarOpen))
    );

    async function verify(expected,total) {
        await expect.poll(ids).toEqual(expected);
        await expect(count).toHaveText(
            `Показано ${expected.length} из ${total}`
        );
    }

    await expect(root).toBeVisible();


    await verify(ordered.slice(0,6),26);
    pass("01 Controlled collection contains 26 films");

    const progress = root.locator("#oscar-progress");
    const bar = root.locator("#oscar-progress-bar");

    async function verifyProgress(n) {
        const percent = Math.round(n / 26 * 100);

        await expect(progress).toHaveText(
            `${n} из 26 просмотрено (${percent}%)`
        );

        await expect.poll(() =>
            bar.evaluate(el => el.style.width)
        ).toBe(`${percent}%`);
    }

    await verifyProgress(0);
    pass("02 Initial progress is zero");

    const dayIndex = await page.evaluate(() => {
        const now = new Date();
        return Math.floor(
            (now.getTime() -
            Date.UTC(now.getUTCFullYear(),0,1)) / 86400000
        );
    });

    const daily = films[dayIndex % films.length];

    const feature = root.locator(
        "#oscar-feature [data-oscar-open]"
    );

    await expect(feature).toHaveAttribute(
        "data-oscar-open",String(daily.id)
    );

    await expect(root.locator("#oscar-feature"))
        .toContainText(daily.title);

    pass("03 Daily laureate matches calendar day");

    await era.selectOption("2020");
    await verify(ordered.slice(0,6),6);

    await verifyProgress(0);

    await expect(feature).toHaveAttribute(
        "data-oscar-open",String(daily.id)
    );

    pass("04 Era change preserves global progress and daily laureate");

    await era.selectOption("all");

    async function mark(film) {
        expect(await page.evaluate(id =>
            window.KGIsFilmWatched(id),film.id
        )).toBe(false);

        await page.evaluate(film => {
            window.__oscarStatsWatch = {
                settled:false,value:null,error:null
            };

            const state = window.__oscarStatsWatch;

            Promise.resolve(window.KGToggleWatched(film))
                .then(value => {
                    state.value=value;
                    state.settled=true;
                },error => {
                    state.error=String(error);
                    state.settled=true;
                });
        },film);

        const sheet = page.locator("#kg-viewing-note[open]");

        await expect(sheet).toBeVisible();

        await sheet.locator(
            '[data-date-preset="today"]'
        ).click();

        await sheet.locator('button[type="submit"]').click();

        await expect(sheet).toHaveCount(0);

        await expect.poll(() => page.evaluate(
            () => window.__oscarStatsWatch
        )).toEqual({
            settled:true,value:true,error:null
        });

        await expect.poll(() => page.evaluate(
            id => window.KGIsFilmWatched(id),film.id
        )).toBe(true);
    }

    await mark(films[0]);
    await verifyProgress(1);

    pass("05 Confirmed viewing updates progress to 1 of 26");

    await mark(films[1]);
    await verifyProgress(2);

    pass("06 Second viewing updates progress to 2 of 26");

    await root.locator('[data-oscar-filter="unseen"]').click();

    await verify(ordered.slice(2,8),24);
    await verifyProgress(2);

    pass("07 Local filter does not distort overall progress");

    await root.locator('[data-oscar-filter="unseen"]').click();

    await verify(ordered.slice(0,6),26);
    await verifyProgress(2);

    pass("08 Reset restores films without changing progress");

    await page.evaluate(() =>
        window.KGViewingPreferences.set("collections",true)
    );

    await verify(ordered.slice(2,8),24);
    await verifyProgress(2);

    pass("09 Global filter preserves overall progress");

    await page.evaluate(() =>
        window.KGViewingPreferences.set("collections",false)
    );

    await verify(ordered.slice(0,6),26);

    pass("10 Global filter reset restores complete pool");

    const countryTotal = root.locator("#oscar-country-total");

    await expect(countryTotal)
        .not.toHaveText("Считаем страны…");

    const countries = await root.locator(
        "#oscar-countries"
    ).evaluate(el =>
        [...el.children].map(row => ({
            name:row.firstElementChild?.textContent?.trim()||"",
            count:Number(row.lastElementChild?.textContent)
        }))
    );

    console.log("GEOGRAPHY_ACTUAL:",JSON.stringify(countries));

    console.log("GEOGRAPHY_EXPECTED:",JSON.stringify({
        countries:2,
        counts:[12,12],
        excluded:"France"
    }));

    const counts = countries.map(row=>row.count)
        .sort((a,b)=>a-b);

    expect.soft(counts,
        "Geography must include the first 24 films"
    ).toEqual([12,12]);

    if(JSON.stringify(counts)===JSON.stringify([12,12])){
        pass("11 Geography counts all 24 sampled films");
    }

    const names = countries.map(row=>row.name).join(" | ");

    const hasUS = /США|Соедин[её]нные Штаты|United States/i.test(names);
    const hasGB = /Великобритания|Соедин[её]нное Королевство|United Kingdom/i.test(names);
    const hasFR = /Франция|France/i.test(names);

    expect.soft(hasUS && hasGB && !hasFR,
        "Only countries within the declared sample are counted"
    ).toBe(true);

    if(hasUS && hasGB && !hasFR){
        pass("12 Correct geographic sample boundary");
    }

    expect(errors).toEqual([]);

    pass("13 No JavaScript errors");

    console.log("TOTAL_CHECKS:",checks);
    console.log("PAGE_ERRORS:",JSON.stringify(errors));

    expect(checks).toBe(13);

    console.log("RESULT: OSCAR_STATISTICS_PASS");
});
