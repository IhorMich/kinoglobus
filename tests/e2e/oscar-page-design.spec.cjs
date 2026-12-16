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
    origin_country: ["US"],
    production_countries: [
        {iso_3166_1: "US", name: "United States"}
    ],
    genre_ids: [18],
    genres: [{id: 18, name: "Drama"}],
    poster_path: null,
    backdrop_path: null
}));

const ordered = films.map(f => f.id);
const watched = ordered[0];


test("FT-04.05 Oscar design and layout",
async ({page,context}) => {

    test.setTimeout(180000);

    const errors = [];
    let checks = 0;

    function pass(label) {
        checks++;
        console.log("PASS:", label);
    }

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

        if(route.request().method() !== "GET")
            return route.fallback();

        let data;

        if(url.pathname === "/3/list/101353") {
            data = {
                id:101353,
                page:1,
                total_pages:1,
                total_results:films.length,
                item_count:films.length,
                items:films
            };

        } else if (
            url.pathname === "/3/search/movie" ||
            url.pathname === "/3/search/person"
        ) {

            // This pilot verifies structure and
            // placeholder layout, not hydration.
            data = {
                page:1,
                results:[],
                total_pages:1,
                total_results:0
            };

        } else {

            const match = url.pathname.match(
                /^\/3\/movie\/(\d+)$/
            );

            if(!match) return route.fallback();

            data = films.find(f =>
                f.id === Number(match[1])
            );

            if(!data) return route.fallback();
        }

        await route.fulfill({
            status:200,
            contentType:"application/json",
            headers:{
                "access-control-allow-origin":"*"
            },
            body:JSON.stringify(data)
        });
    });

    await context.addInitScript(origin => {

        if(location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.setItem(
            "seen", JSON.stringify([])
        );

        localStorage.setItem(
            "kgHideWatchedCollections","false"
        );

        localStorage.setItem(
            "kgHideWatchedRoulette","false"
        );

        localStorage.removeItem("kgoDesignCache3");

    }, LOCAL_ORIGIN);

    const response = await page.goto("/", {
        waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, {timeout:15000});

    await page.locator(
        '[data-view="collections"]:visible'
    ).first().click();

    await page.locator(
        '[data-collection-route="oscar"]:visible'
    ).click();

    const root = page.locator("#view-oscar");

    await expect(root).toBeVisible();

    await expect(
        root.locator("#oscar-list-count")
    ).toHaveText("Показано 6 из 13");

    pass("01 Oscar design opened through real navigation");

    async function noOverflow(label) {

        const metrics = await root.evaluate(el => {

            const doc = document.documentElement;
            const body = document.body;

            return {
                viewport:doc.clientWidth,
                documentWidth:doc.scrollWidth,
                bodyWidth:body.scrollWidth,
                rootClientWidth:el.clientWidth,
                rootScrollWidth:el.scrollWidth
            };
        });

        console.log(
            "LAYOUT_METRICS:",
            label,
            JSON.stringify(metrics)
        );

        expect(
            metrics.documentWidth,
            `${label}: document overflow`
        ).toBeLessThanOrEqual(
            metrics.viewport+2
        );

        expect(
            metrics.bodyWidth,
            `${label}: body overflow`
        ).toBeLessThanOrEqual(
            metrics.viewport+2
        );

        expect(
            metrics.rootScrollWidth,
            `${label}: Oscar root overflow`
        ).toBeLessThanOrEqual(
            metrics.rootClientWidth+2
        );
    }

    async function boxes(locator) {

        return locator.evaluateAll(nodes =>

            nodes.map(el => {

                const r = el.getBoundingClientRect();

                return {
                    x:r.x,
                    y:r.y,
                    right:r.right,
                    bottom:r.bottom,
                    width:r.width,
                    height:r.height
                };
            })
        );
    }

    function verifyRows(rects,columns,rowCount) {

        expect(rects).toHaveLength(
            columns*rowCount
        );

        for(let i=0;i<rowCount;i++) {

            const row = rects.slice(
                i*columns,(i+1)*columns
            );

            for(const r of row) {

                expect(r.width)
                    .toBeGreaterThan(0);

                expect(r.height)
                    .toBeGreaterThan(0);

                expect(
                    Math.abs(r.y-row[0].y)
                ).toBeLessThanOrEqual(2);
            }

            for(let j=1;j<row.length;j++) {

                expect(row[j].x)
                    .toBeGreaterThan(
                        row[j-1].x
                    );

                expect(row[j].x)
                    .toBeGreaterThanOrEqual(
                        row[j-1].right-2
                    );
            }

            if(i>0) {

                const previous = rects.slice(
                    (i-1)*columns,i*columns
                );

                expect(row[0].y)
                    .toBeGreaterThanOrEqual(
                        Math.max(
                            ...previous.map(r=>r.bottom)
                        )-2
                    );
            }
        }
    }

    const header = root.locator("#kgo-top");

    await expect(header).toBeVisible();

    for(const selector of [
        "[data-oscar-back]",
        "[data-kgo-tune]",
        "[data-kgo-avatar]"
    ]) {
        await expect(
            header.locator(selector)
        ).toBeVisible();
    }

    await expect(
        header.locator("[data-oscar-summary]")
    ).toContainText("13");

    pass("02 Decorated header and controls");

    const hero = root.locator(
        'img[src="./assets/oscar/oscar-hero.jpg"]'
    );

    await expect(hero).toBeVisible();

    await expect.poll(() =>
        hero.evaluate(el =>
            el.complete && el.naturalWidth>0
        )
    ).toBe(true);

    await expect(
        root.getByRole("heading", {
            name:"Зал славы Оскара"
        })
    ).toBeVisible();

    pass("03 Local hero image loaded");

    const sections = [
        "#kgo-foreign",
        "#kgo-big5",
        "#kgo-anim",
        "#kgo-dir",
        "#kgo-club",
        "#kgo-list"
    ];

    for(const selector of sections) {

        await expect(
            root.locator(selector)
        ).toBeVisible();
    }

    const positions = await root.evaluate(
        (el,selectors) => selectors.map(
            selector => el.querySelector(selector)
                .getBoundingClientRect().top
        ),
        sections
    );

    expect(positions).toEqual(
        [...positions].sort((a,b)=>a-b)
    );

    expect(new Set(positions).size).toBe(6);

    pass("04 All six thematic sections in correct order");

    const pills = root.locator("[data-kgo-pill]");

    await expect(pills).toHaveCount(7);

    expect(await pills.evaluateAll(nodes =>
        nodes.map(n=>n.dataset.kgoPill)
    )).toEqual([
        "kgo-top",
        "kgo-foreign",
        "kgo-list",
        "kgo-big5",
        "kgo-anim",
        "kgo-dir",
        "kgo-club"
    ]);

    await expect(
        root.locator('[data-kgo-pill="kgo-top"]')
    ).toHaveClass(/\bbg-primary-container\b/);

    pass("05 Seven navigation pills and initial state");

    const foreign = root.locator(
        "#kgo-foreign [data-kgo-foreign-card]"
    );

    const foreignMore = root.locator(
        "[data-kgo-foreign-more]"
    );

    await expect(foreign).toHaveCount(6);

    verifyRows(await boxes(foreign),2,3);

    await noOverflow("foreign-initial");

    pass("06 Foreign films form three two-column rows");

    const foreignKeys = () => foreign.evaluateAll(
        nodes => nodes.map(n =>
            n.querySelector("[data-kgo-open]")
                .dataset.kgoOpen
        )
    );

    const initial = await foreignKeys();

    expect(new Set(initial).size).toBe(6);

    for(const total of [12,18,24,30]) {

        await foreignMore.click();

        await expect(foreign).toHaveCount(total);

        const keys = await foreignKeys();

        expect(new Set(keys).size).toBe(total);

        expect(keys.slice(0,6)).toEqual(initial);
    }

    await expect(foreignMore).toBeHidden();

    await noOverflow("foreign-complete");

    pass("07 All thirty foreign films without duplicates");

    const big5 = root.locator(
        "#kgo-big5 [data-kgo-open]"
    );

    await expect(big5).toHaveCount(3);

    verifyRows(await boxes(big5),3,1);

    pass("08 Big Five forms one three-column row");

    const animation = root.locator(
        "#kgo-anim [data-kgo-open]"
    );

    const club = root.locator(
        "#kgo-club [data-kgo-open]"
    );

    await expect(animation).toHaveCount(4);
    await expect(club).toHaveCount(3);

    verifyRows(await boxes(animation),1,4);
    verifyRows(await boxes(club),1,3);

    pass("09 Animation and eleven-award club layout");

    const directors = root.locator(
        "#kgo-dir [data-kgo-person-card]"
    );

    await expect(directors).toHaveCount(12);

    const rail = root.locator(
        "#kgo-dir .overflow-x-auto"
    );

    const railInfo = await rail.evaluate(el => ({
        width:el.clientWidth,
        scrollWidth:el.scrollWidth,
        overflowX:getComputedStyle(el).overflowX
    }));

    expect(railInfo.width).toBeGreaterThan(0);

    expect(["auto","scroll"])
        .toContain(railInfo.overflowX);

    expect(railInfo.scrollWidth)
        .toBeGreaterThanOrEqual(
            railInfo.width
        );

    console.log(
        "DIRECTOR_RAIL:",
        JSON.stringify(railInfo)
    );

    await noOverflow("director-rail");

    pass("10 Director rail has independent horizontal layout");

    const list = root.locator("#oscar-list");

    const filmCards = list.locator(
        "[data-oscar-open]"
    );

    await expect(filmCards).toHaveCount(6);

    const articles = list.locator("article");

    await expect(articles).toHaveCount(6);

    verifyRows(await boxes(articles),1,6);

    await noOverflow("main-list");

    pass("11 Main catalog uses a vertical card list");

    await root.locator(
        '[data-oscar-sort="pop"]'
    ).click();

    await root.locator(
        '[data-oscar-view="grid"]'
    ).click();

    await expect(filmCards).toHaveCount(9);

    const gridRows = list.locator(
        ".kg-three-columns.kg-film-grid-row"
    );

    await expect(gridRows).toHaveCount(3);

    verifyRows(await boxes(filmCards),3,3);

    await noOverflow("main-grid");

    pass("12 Main catalog uses three-column grid");

    for(const id of [
        "kgo-foreign",
        "kgo-big5",
        "kgo-anim",
        "kgo-dir",
        "kgo-club"
    ]) {

        const pill = root.locator(
            `[data-kgo-pill="${id}"]`
        );

        await pill.click();

        await expect(pill)
            .toHaveClass(/\bbg-primary-container\b/);

        await expect(
            root.locator(
                "[data-kgo-pill].bg-primary-container"
            )
        ).toHaveCount(1);

        await expect(
            root.locator(`#${id} h3`).first()
        ).toBeInViewport();
    }

    pass("13 Thematic navigation and active pill");

    const best = root.locator(
        '[data-oscar-filter="best"]'
    );

    await root.locator(
        '[data-kgo-pill="kgo-list"]'
    ).click();

    await expect(best)
        .toHaveAttribute("aria-pressed","true");

    await expect(
        root.locator("#kgo-list h2")
    ).toBeInViewport();

    await root.locator(
        '[data-kgo-pill="kgo-top"]'
    ).click();

    await expect(best)
        .toHaveAttribute("aria-pressed","false");

    await expect(header).toBeInViewport();

    pass("14 Best Picture and all-nominations navigation");

    await root.locator(
        '[data-oscar-view="list"]'
    ).click();

    await expect(filmCards).toHaveCount(6);

    await noOverflow("final-list");

    pass("15 No horizontal overflow in tested layouts");

    expect(errors).toEqual([]);

    pass("16 No JavaScript errors");

    await page.screenshot({
        path:test.info().outputPath(
            "oscar-design-final.png"
        ),
        // Keep tall WebKit captures below the Linux bitmap limit at high DPR.
        scale: 'css',
        fullPage:true
    });

    console.log("TOTAL_CHECKS:",checks);

    console.log(
        "PAGE_ERRORS:",JSON.stringify(errors)
    );

    expect(checks).toBe(16);

    console.log("RESULT: OSCAR_DESIGN_PASS");
});
