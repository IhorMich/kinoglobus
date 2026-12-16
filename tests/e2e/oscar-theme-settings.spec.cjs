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


test("FT-04.05 Oscar theme settings persistence",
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

    test.setTimeout(240000);

    await page.emulateMedia({
        reducedMotion:"reduce"
    });

    const themes = [
        ["steel","86 99 119"],
        ["cinema-amber","216 180 119"],
        ["cinematic","209 107 118"],
        ["oled","120 190 160"],
        ["golden-age","203 148 117"],
        ["midnight","125 187 218"]
    ];

    const html = page.locator("html");

    const controls = page.locator(
        'button:visible,'+
        '[role="button"]:visible,'+
        '[role="radio"]:visible,'+
        'input[type="radio"]:visible,'+
        'label:visible,'+
        'a:visible,'+
        'select:visible'
    );

    async function inventory() {

        return controls.evaluateAll(nodes =>

            nodes.map((el,index)=>({

                index,

                tag:el.tagName,

                text:(el.innerText||"")
                    .trim().slice(0,200),

                attributes:Object.fromEntries(
                    [...el.attributes].map(
                        a=>[a.name,a.value]
                    )
                ),

                options:el.tagName==="SELECT"
                    ? [...el.options].map(
                        o=>({
                            value:o.value,
                            text:o.text
                        })
                    )
                    : [],

                associatedValue:
                    el.tagName==="LABEL"
                    ? el.control?.value||null
                    : null

            }))
        );
    }

    async function findThemeControl(theme) {

        const items = await inventory();

        const matches = items.filter(item=>{

            const values = Object.entries(
                item.attributes
            ).filter(([key])=>

                key.startsWith("data-") ||
                key==="value" ||
                key==="id"

            ).map(([,value])=>value);

            return values.includes(theme)

                || item.associatedValue===theme

                || item.options.some(
                    option=>option.value===theme
                );
        });

        if(matches.length!==1)
            return null;

        return matches[0];
    }

    async function allThemesAvailable() {

        for(const [theme] of themes) {

            if(!await findThemeControl(theme))
                return false;
        }

        return true;
    }

    async function openSettings() {

        const response = await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:15000});

        const settings = page.locator(
            '[data-path="nastrojki"]:visible'
        ).first();

        await expect(settings).toBeVisible();

        await settings.click();

        // Discover the actual appearance controls.
        // Never set the theme through JavaScript.

        if(!await allThemesAvailable()) {

            const appearance = controls.filter({
                hasText:/^(Оформление|Внешний вид|Тема приложения|Цветовая тема|Цветовая схема|Темы оформления|Тема)$/i
            });

            if(await appearance.count()===1) {

                await appearance.click();
            }
        }

        try {

            await expect.poll(
                allThemesAvailable,
                {
                    timeout:5000,
                    message:"Six real theme controls"
                }
            ).toBe(true);

        } catch(error) {

            console.log(
                "SETTINGS_CONTROL_INVENTORY:",
                JSON.stringify(await inventory())
            );

            throw error;
        }
    }

    async function readStoredTheme() {

        return page.evaluate(()=>JSON.parse(
            localStorage.getItem("kgAppTheme")
        ));
    }

    async function chooseTheme(theme) {

        const match = await findThemeControl(theme);

        expect(match).toBeTruthy();

        console.log(
            "ACTUAL_THEME_CONTROL:",
            theme,
            JSON.stringify(match)
        );

        await page.evaluate(()=>{

            window.__movenPaletteEvents = 0;

            window.addEventListener(
                "kg-palette-change",
                ()=>{
                    window.__movenPaletteEvents++;
                }
            );
        });

        // The list of visible controls changes as the home page finishes rendering.
        const control = page.locator(`button[data-kgs-theme="${theme}"]:visible`);

        await expect(control).toHaveCount(1);
        await control.click();

        await expect(html).toHaveAttribute(
            "data-kg-theme",theme
        );

        await expect.poll(readStoredTheme)
            .toBe(theme);

        await expect.poll(()=>page.evaluate(
            ()=>window.__movenPaletteEvents
        )).toBeGreaterThan(0);
    }

    await openSettings();

    pass("01 All six real theme controls available");

    for(const [index,[theme,expectedPalette]]
        of themes.entries()) {

        if(index>0) {

            await openSettings();
        }

        const previousTheme = await html.getAttribute(
            "data-kg-theme"
        );

        // Ensure that the actual user action
        // changes the selected theme.

        if(previousTheme===theme) {

            const alternative = themes.find(
                ([candidate])=>candidate!==theme
            )[0];

            await chooseTheme(alternative);
        }

        await chooseTheme(theme);

        // openOscar performs a fresh document load,
        // followed by real collection navigation.

        await openOscar();

        await expect(html).toHaveAttribute(
            "data-kg-theme",theme
        );

        expect(await readStoredTheme())
            .toBe(theme);

        const palette = await html.evaluate(el=>

            getComputedStyle(el)
                .getPropertyValue(
                    "--kg-primary-container"
                )
                .trim()
                .replace(/\s+/g," ")
        );

        expect(palette).toBe(expectedPalette);

        await expect(
            root.locator("#oscar-list-count")
        ).toHaveText("Показано 6 из 13");

        await expect(
            root.locator("[data-kgo-pill]")
        ).toHaveCount(7);

        const geometry = await root.evaluate(el=>({

            viewport:
                document.documentElement.clientWidth,

            document:
                document.documentElement.scrollWidth,

            client:el.clientWidth,

            scroll:el.scrollWidth

        }));

        expect(geometry.document)
            .toBeLessThanOrEqual(
                geometry.viewport+2
            );

        expect(geometry.scroll)
            .toBeLessThanOrEqual(
                geometry.client+2
            );

        console.log(
            "THEME_PERSISTENCE:",
            JSON.stringify({
                theme,
                palette,
                restored:await readStoredTheme(),
                geometry
            })
        );

        pass(
            String(index+2).padStart(2,"0")+
            " Real theme selection and reload: "+
            theme
        );
    }

    expect(errors).toEqual([]);

    pass("08 No JavaScript errors");

    console.log("THEMES_VERIFIED:",themes.length);
    console.log("TOTAL_CHECKS:",checks);
    console.log("PAGE_ERRORS:",JSON.stringify(errors));

    expect(checks).toBe(8);

    console.log(
        "RESULT: OSCAR_THEME_SETTINGS_PASS"
    );
});
