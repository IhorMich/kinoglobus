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


test("FT-04.05 Oscar images and recovery",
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
                mother,beautiful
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

    await openOscar();

    pass("01 Oscar opened through real navigation");

    await imageReady(poster("night"),night.poster_path);

    expect(matching(night.title).some(r=>
        r.year==="1934" && r.status===200
    )).toBe(true);

    expect((await cached("fnight")).value.id)
        .toBe(night.id);

    pass("02 Poster loaded with correct film and year");

    await imageReady(
        poster("cuckoo"),cuckoo.poster_path
    );

    expect(matching(cuckoo.title).map(r=>r.year))
        .toEqual(["1975",null]);

    pass("03 Search without year restores missing result");

    await expect.poll(()=>
        matching(lambs.title).some(r=>r.status===503)
    ).toBe(true);

    await expect(
        poster("lambs").locator("[data-kgo-ph]")
    ).toBeVisible();

    expect((await cached("flambs")).exists)
        .toBe(false);

    pass("04 HTTP 503 preserves placeholder and is not cached");

    const foreign = root.locator(
        "#kgo-foreign [data-kgo-foreign-card]"
    );

    const more = root.locator(
        "[data-kgo-foreign-more]"
    );

    for(const total of [12,18,24,30]) {

        await more.click();

        await expect(foreign).toHaveCount(total);
    }

    await imageReady(
        poster("mother"),mother.poster_path
    );

    pass("05 Foreign movie poster is hydrated");

    const rating = root.locator(
        '[data-kgo-rate="mother"]'
    );

    await expect(rating).toBeVisible();

    await expect(rating).toHaveText("★ 8.4");

    pass("06 Rating badge displayed after hydration");

    await expect.poll(async ()=>
        (await cached("fbeautiful")).value?.id
    ).toBe(beautiful.id);

    await expect(
        poster("beautiful").locator("[data-kgo-ph]")
    ).toBeVisible();

    await expect(
        poster("beautiful").locator("img")
    ).toHaveCount(0);

    pass("07 Film without poster retains placeholder");

    await expect.poll(()=>
        matching("Cinema Paradiso").map(r=>r.year)
    ).toEqual(["1988",null]);

    await expect(
        poster("paradiso").locator("[data-kgo-ph]")
    ).toBeVisible();

    expect((await cached("fparadiso")).exists)
        .toBe(false);

    pass("08 Empty movie search preserves placeholder");

    await imageReady(
        person("cuaron"),cuaron.profile_path
    );

    const cuaronCard = root.locator(
        '[data-kgo-person-card]:has([data-kgo-person="cuaron"])'
    );

    await expect(cuaronCard).toHaveAttribute(
        "data-kg-person-id",String(cuaron.id)
    );

    await expect(cuaronCard).toHaveAttribute(
        "data-kg-person-name",cuaron.name
    );

    pass("09 Director photo and identity are correct");

    await expect.poll(()=>
        cached("pinarritu")
    ).toEqual({exists:true,value:null});

    await expect(
        person("inarritu").locator("[data-kgo-ph]")
    ).toBeVisible();

    pass("10 Missing director result retains placeholder");

    await expect.poll(async ()=>
        (await cached("pnolan")).value?.id
    ).toBe(nolan.id);

    const nolanFallback = person("nolan").locator(
        "[data-kgo-ph]"
    );

    await expect(
        person("nolan").locator("img")
    ).toHaveCount(0);

    await expect.soft(
        nolanFallback,
        "Director without profile_path must retain placeholder"
    ).toBeVisible();

    if(await nolanFallback.isVisible()) {

        pass("11 Director without photo retains placeholder");

    } else {

        console.log(
            "FAIL: 11 Director without photo loses placeholder"
        );

        console.log(
            "DIRECTOR_FALLBACK_ACTUAL:",
            await person("nolan").innerHTML()
        );
    }

    const nightBefore = matching(night.title).length;
    const cuckooBefore = matching(cuckoo.title).length;
    const cuaronBefore = matching(cuaron.name).length;

    recover = true;

    await openOscar();

    await imageReady(
        poster("lambs"),lambs.poster_path
    );

    expect(matching(lambs.title).map(r=>r.status))
        .toEqual([503,200]);

    expect((await cached("flambs")).value.id)
        .toBe(lambs.id);

    pass("12 Failed poster request recovers on reload");

    await imageReady(
        poster("night"),night.poster_path
    );

    await imageReady(
        poster("cuckoo"),cuckoo.poster_path
    );

    await imageReady(
        person("cuaron"),cuaron.profile_path
    );

    expect(matching(night.title).length)
        .toBe(nightBefore);

    expect(matching(cuckoo.title).length)
        .toBe(cuckooBefore);

    expect(matching(cuaron.name).length)
        .toBe(cuaronBefore);

    pass("13 Cached films and directors avoid repeated searches");

    expect(errors).toEqual([]);

    pass("14 No JavaScript errors");

    console.log("SEARCH_REQUESTS:",
        JSON.stringify(searches));

    console.log("IMAGE_REQUESTS:",
        JSON.stringify(images));

    console.log("TOTAL_CHECKS:",checks);
    console.log("PAGE_ERRORS:",JSON.stringify(errors));

    expect(checks).toBe(14);

    console.log("RESULT: OSCAR_IMAGES_PASS");
});
