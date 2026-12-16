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


test("FT-04.05 Oscar detail navigation",
async ({page,context}) => {

    test.setTimeout(180000);

    const errors = [];
    const searches = [];
    const images = [];

    let checks = 0;
    let recover = false;

    function pass(label) {
        checks++;
        console.log("PASS:",label);
    }

    page.on("pageerror",e =>
        errors.push(e.message)
    );

    await installHttpMock(context);

    function movie(id,title,poster,rating=8.4) {
        return {
            ...structuredClone(template),
            id,
            title,
            original_title:title,
            adult:false,
            media_type:"movie",
            poster_path:poster,
            backdrop_path:null,
            vote_average:rating,
            vote_count:1000,
            origin_country:["US"]
        };
    }

    const night = movie(
        992001,"It Happened One Night",
        "/moven-oscar-night.jpg"
    );

    const cuckoo = movie(
        992002,"One Flew Over the Cuckoo's Nest",
        "/moven-oscar-cuckoo.jpg"
    );

    const lambs = movie(
        992003,"The Silence of the Lambs",
        "/moven-oscar-lambs.jpg"
    );

    const mother = movie(
        992004,"All About My Mother",
        "/moven-oscar-mother.jpg"
    );

    const beautiful = movie(
        992005,"Life Is Beautiful",null
    );

    const spirited = movie(
        992006,"Spirited Away",
        "/moven-oscar-spirited.jpg"
    );

    const titanic = movie(
        992007,"Titanic",
        "/moven-oscar-titanic.jpg"
    );

    spirited.release_date = "2001-07-20";
    titanic.release_date = "1997-12-19";

    const cuaron = {
        id:993001,
        adult:false,
        name:"Alfonso Cuarón",
        profile_path:"/moven-oscar-cuaron.jpg"
    };

    const nolan = {
        id:993002,
        adult:false,
        name:"Christopher Nolan",
        profile_path:null
    };

    const svg = `
        <svg xmlns="http://www.w3.org/2000/svg"
             width="120" height="180"
             viewBox="0 0 120 180">
          <rect width="120" height="180"
                fill="#334455"/>
          <circle cx="60" cy="70" r="25"
                  fill="#ccaa66"/>
          <rect x="20" y="125" width="80"
                height="12" fill="#ffffff"/>
        </svg>
    `;

    await page.route(
        "https://image.tmdb.org/**",
        async route => {

        const url = new URL(
            route.request().url()
        );

        if(!url.pathname.includes("/moven-oscar-"))
            return route.fallback();

        images.push(url.pathname);

        await route.fulfill({
            status:200,
            contentType:"image/svg+xml",
            body:svg
        });
    });

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route => {

        const url = new URL(
            route.request().url()
        );

        if(route.request().method() !== "GET")
            return route.fallback();

        let data;
        let status = 200;

        const query = url.searchParams.get("query");

        const year = url.searchParams.get(
            "primary_release_year"
        );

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
            url.pathname === "/3/search/movie"
        ) {

            let results = [];

            switch(query) {

                case "It Happened One Night":
                    results = [night];
                    break;

                case "One Flew Over the Cuckoo's Nest":
                    results = year ? [] : [cuckoo];
                    break;

                case "The Silence of the Lambs":
                    if(!recover) status = 503;
                    else results = [lambs];
                    break;

                case "All About My Mother":
                    results = [mother];
                    break;

                case "Life Is Beautiful":
                    results = [beautiful];
                    break;

                case "Spirited Away":
                    results = [spirited];
                    break;

                case "Titanic":
                    results = [titanic];
                    break;
            }

            data = status === 503
                ? {
                    success:false,
                    status_message:"Controlled unavailable"
                }
                : {
                    page:1,
                    results,
                    total_pages:1,
                    total_results:results.length
                };

            searches.push({
                type:"movie",query,year,status
            });

        } else if (
            url.pathname === "/3/search/person"
        ) {

            const results =
                query === cuaron.name ? [cuaron] :
                query === nolan.name ? [nolan] : [];

            data = {
                page:1,
                results,
                total_pages:1,
                total_results:results.length
            };

            searches.push({
                type:"person",query,status
            });

        } else {

            const match = url.pathname.match(
                /^\/3\/movie\/(\d+)$/
            );

            if(!match) return route.fallback();

            data = [
                ...films,night,cuckoo,lambs,
                mother,beautiful,spirited,titanic
            ].find(f =>
                f.id === Number(match[1])
            );

            if(!data) return route.fallback();
        }

        await route.fulfill({
            status,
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
            "seen",JSON.stringify([])
        );

        localStorage.setItem(
            "kgHideWatchedCollections","false"
        );

        localStorage.setItem(
            "kgHideWatchedRoulette","false"
        );

        // Preserve the actual image cache on reload.

    },LOCAL_ORIGIN);

    const root = page.locator("#view-oscar");

    async function openOscar() {

        const response = await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:15000});

        await page.locator(
            '[data-view="collections"]:visible'
        ).first().click();

        await page.locator(
            '[data-collection-route="oscar"]:visible'
        ).click();

        await expect(root).toBeVisible();

        await expect(
            root.locator("#oscar-list-count")
        ).toHaveText("Показано 6 из 13");
    }

    const poster = key => root.locator(
        `[data-kgo-poster="${key}"]`
    );

    const person = key => root.locator(
        `[data-kgo-person="${key}"]`
    );

    const matching = query =>
        searches.filter(r=>r.query===query);

    async function cached(key) {

        return page.evaluate(key=>{

            const data = JSON.parse(
                localStorage.getItem(
                    "kgoDesignCache3"
                ) || "{}"
            );

            return {
                exists:Object.hasOwn(data,key),
                value:data[key] ?? null
            };

        },key);
    }

    async function imageReady(slot,path) {

        await slot.scrollIntoViewIfNeeded();

        const img = slot.locator("img");

        await expect(img).toHaveCount(1);

        const size = (
            await slot.getAttribute("data-kgo-person")
        ) !== null ? "w185" : "w342";

        await expect(img).toHaveAttribute(
            "src",
            `https://image.tmdb.org/t/p/${size}${path}`
        );

        await expect.poll(() =>
            img.evaluate(el=>
                el.complete && el.naturalWidth>0
            )
        ).toBe(true);

        await expect(
            slot.locator("[data-kgo-ph]")
        ).toHaveCount(0);
    }

    recover = true;

    await page.emulateMedia({
        reducedMotion:"reduce"
    });

    await openOscar();

    const details = root.locator(
        '[data-act="close-film"]:visible'
    );

    const catalog = root.locator("#oscar-list");

    const cards = catalog.locator(
        "[data-oscar-open]"
    );

    const count = root.locator(
        "#oscar-list-count"
    );

    async function catalogIds() {

        return cards.evaluateAll(nodes =>
            nodes.map(el=>el.dataset.oscarOpen)
        );
    }

    async function foreignIds() {

        return root.locator(
            "#kgo-foreign [data-kgo-open]"
        ).evaluateAll(nodes =>
            nodes.map(el=>el.dataset.kgoOpen)
        );
    }

    async function checkOverflow(label) {

        const widths = await root.evaluate(el=>({

            viewport:
                document.documentElement.clientWidth,

            document:
                document.documentElement.scrollWidth,

            client:el.clientWidth,

            scroll:el.scrollWidth

        }));

        console.log(
            "DETAIL_LAYOUT:",
            label,
            JSON.stringify(widths)
        );

        expect(widths.document)
            .toBeLessThanOrEqual(
                widths.viewport+2
            );

        expect(widths.scroll)
            .toBeLessThanOrEqual(
                widths.client+2
            );
    }

    async function resolveTarget(opener) {

        return opener.evaluate(el=>

            el.dataset.kgoTarget ||

            el.dataset.oscarHost ||

            el.closest("article")
                ?.querySelector(
                    "[data-oscar-detail-host]"
                )?.id ||

            "oscar-film-detail"
        );
    }

    async function openDetail(opener,film) {

        await expect(opener).toBeVisible();

        const target = await resolveTarget(opener);

        expect(target).toBeTruthy();

        const host = root.locator(
            `[id="${target}"]`
        );

        await expect(host).toHaveCount(1);

        await opener.scrollIntoViewIfNeeded();

        await opener.click();

        const close = host.locator(
            '[data-act="close-film"]'
        );

        await expect(close).toBeVisible();

        await expect(details).toHaveCount(1);

        await expect(host).toContainText(
            film.title
        );

        console.log(
            "DETAIL_OPEN:",
            JSON.stringify({
                id:film.id,
                title:film.title,
                target
            })
        );

        await checkOverflow(
            `open-${film.id}`
        );

        return {host,close,target};
    }

    async function closeDetail(state,opener) {

        await state.close.click();

        await expect(details).toHaveCount(0);

        await expect(
            state.host.locator(
                '[data-act="close-film"]'
            )
        ).toHaveCount(0);

        await expect(root).toBeVisible();

        await expect(opener).toBeVisible();

        await expect(opener).toBeInViewport();

        await checkOverflow(
            `closed-${state.target}`
        );

        console.log(
            "DETAIL_CLOSED:",
            state.target
        );
    }

    const thematic = key => root.locator(
        `[data-kgo-open="${key}"]`
    );

    await expect(details).toHaveCount(0);

    const listIds = await catalogIds();

    expect(listIds).toHaveLength(6);

    pass("01 Oscar opens with no stale film details");

    const first = cards.first();

    const firstId = Number(
        await first.getAttribute(
            "data-oscar-open"
        )
    );

    const firstFilm = films.find(
        f=>f.id===firstId
    );

    expect(firstFilm).toBeTruthy();

    let state = await openDetail(
        first,firstFilm
    );

    await closeDetail(state,first);

    expect(await catalogIds())
        .toEqual(listIds);

    await expect(count)
        .toHaveText("Показано 6 из 13");

    pass("02 Catalog list detail opens and closes");

    await root.locator(
        '[data-oscar-sort="pop"]'
    ).click();

    await root.locator(
        '[data-oscar-view="grid"]'
    ).click();

    await expect(cards).toHaveCount(9);

    const gridIds = await catalogIds();

    const gridFirst = cards.first();

    const gridId = Number(
        await gridFirst.getAttribute(
            "data-oscar-open"
        )
    );

    const gridFilm = films.find(
        f=>f.id===gridId
    );

    expect(gridFilm).toBeTruthy();

    state = await openDetail(
        gridFirst,gridFilm
    );

    await closeDetail(state,gridFirst);

    expect(await catalogIds())
        .toEqual(gridIds);

    pass("03 Catalog grid detail opens and closes");

    const foreign = root.locator(
        "#kgo-foreign [data-kgo-foreign-card]"
    );

    const more = root.locator(
        "[data-kgo-foreign-more]"
    );

    for(const total of [12,18,24,30]) {

        await more.click();

        await expect(foreign)
            .toHaveCount(total);
    }

    const foreignBefore = await foreignIds();

    expect(foreignBefore).toHaveLength(30);

    const motherCard = thematic("mother");

    await expect(motherCard).toHaveCount(1);

    await expect.poll(async ()=>
        (await cached("fmother")).value?.id
    ).toBe(mother.id);

    state = await openDetail(
        motherCard,mother
    );

    await closeDetail(state,motherCard);

    await expect(motherCard).toBeFocused();

    pass("04 Foreign film detail returns focus to opener");

    expect(await foreignIds())
        .toEqual(foreignBefore);

    await expect(foreign).toHaveCount(30);

    await expect(more).toBeHidden();

    pass("05 Foreign expansion and order preserved");

    const nightCard = thematic("night");
    const cuckooCard = thematic("cuckoo");

    state = await openDetail(
        nightCard,night
    );

    const big5Target = state.target;

    expect(big5Target)
        .toBe("oscar-kgo-detail-big5");

    await closeDetail(state,nightCard);

    pass("06 Big Five film detail uses correct host");

    state = await openDetail(
        nightCard,night
    );

    state = await openDetail(
        cuckooCard,cuckoo
    );

    expect(state.target)
        .toBe(big5Target);

    await expect(state.host)
        .not.toContainText(night.title);

    await expect(details).toHaveCount(1);

    await closeDetail(state,cuckooCard);

    pass("07 Switching films replaces previous detail");

    const animCard = thematic("spirited");

    state = await openDetail(
        animCard,spirited
    );

    expect(state.target)
        .toBe("oscar-kgo-detail-spirited");

    await closeDetail(state,animCard);

    pass("08 Animation detail opens and returns");

    const clubCard = thematic("titanic");

    state = await openDetail(
        clubCard,titanic
    );

    expect(state.target)
        .toBe("oscar-kgo-detail-titanic");

    await closeDetail(state,clubCard);

    pass("09 Eleven-award club detail opens and returns");

    state = await openDetail(
        motherCard,mother
    );

    await closeDetail(state,motherCard);

    await expect(motherCard).toBeFocused();

    await expect(details).toHaveCount(0);

    pass("10 Reopening a film preserves return behavior");

    expect(await foreignIds())
        .toEqual(foreignBefore);

    expect(await catalogIds())
        .toEqual(gridIds);

    await expect(cards).toHaveCount(9);

    await expect(count)
        .toHaveText("Показано 9 из 13");

    await expect(
        catalog.locator(".kg-film-grid-row")
    ).toHaveCount(3);

    await checkOverflow("final");

    pass("11 Catalog grid and foreign expansion preserved");

    expect(errors).toEqual([]);

    pass("12 No JavaScript errors");

    await page.screenshot({
        path:test.info().outputPath(
            "oscar-detail-return.png"
        ),
        // Keep tall WebKit captures below the Linux bitmap limit at high DPR.
        scale: 'css',
        fullPage:true
    });

    console.log("TOTAL_CHECKS:",checks);
    console.log("PAGE_ERRORS:",JSON.stringify(errors));

    expect(checks).toBe(12);

    console.log("RESULT: OSCAR_DETAILS_PASS");
});
