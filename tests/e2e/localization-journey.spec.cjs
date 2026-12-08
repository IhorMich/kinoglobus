
const {test,expect} =
    require("../helpers/playwright-fixture.cjs");
const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

async function audit(root,name){
    const evidence=await root.evaluate(element=>{
        const visible=node=>
            node.getClientRects().length>0
            && getComputedStyle(node).visibility!=="hidden"
            && !node.closest('[aria-hidden="true"]');

        const text=element.innerText
            .split(/\n+/)
            .map(value=>value.trim())
            .filter(Boolean);

        const attributes=[...element.querySelectorAll(
            "[aria-label],[title],[placeholder],[alt]"
        )].filter(visible).flatMap(node=>
            ["aria-label","title","placeholder","alt"]
                .map(key=>({
                    key,
                    value:node.getAttribute(key),
                    tag:node.tagName,
                    id:node.id||null
                }))
                .filter(item=>item.value)
        );

        return {
            headings:[...element.querySelectorAll("h1,h2,h3")]
                .filter(visible)
                .map(node=>node.innerText.trim()),
            text,attributes
        };
    });

    console.log("SCREEN_EVIDENCE:",JSON.stringify({
        name,
        headings:evidence.headings,
        textLines:evidence.text.length,
        attributes:evidence.attributes.length
    }));

    const candidates=[...new Set([
        ...evidence.text,
        ...evidence.attributes.map(item=>item.value)
    ].filter(value=>/[А-Яа-яЁё]/.test(value)))];

    console.log("CYRILLIC_CANDIDATES:",
        JSON.stringify({name,candidates}));

    await test.info().attach(name,{
        body:JSON.stringify(evidence,null,2),
        contentType:"application/json"
    });
}

async function startLocale(page,context,locale){
    const errors=[];
    const requests=[];

    page.on("pageerror",error=>
        errors.push(error.message)
    );

    page.on("request",request=>{
        const url=new URL(request.url());

        if(
            /(^|\.)themoviedb\.org$/.test(url.hostname)
            && url.pathname.startsWith("/3/")
        ){
            requests.push({
                path:url.pathname,
                language:url.searchParams.get("language")
            });
        }
    });

    await installHttpMock(context);

    await page.emulateMedia({
        reducedMotion:"reduce"
    });

    await page.addInitScript(
        ({origin,locale})=>{
            if(location.origin!==origin)return;

            localStorage.setItem(
                "tmdbKey",JSON.stringify("moven-test-key")
            );
            localStorage.setItem(
                "kgInterfaceLanguage",JSON.stringify(locale)
            );
            localStorage.setItem(
                "kgFilmLanguage",JSON.stringify("auto")
            );
            localStorage.setItem(
                "kgGlobeQuality","economy"
            );
            localStorage.setItem(
                "kgHallTab.v1",JSON.stringify("directors")
            );
            localStorage.setItem("seen","[]");
        },
        {origin:LOCAL_ORIGIN,locale}
    );

    const response=await page.goto("/",{
        waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(page.locator("#kg-launch-splash"))
        .toHaveCount(0,{timeout:30000});

    await expect(page.locator("html"))
        .toHaveAttribute("lang",locale);

    return {errors,requests};
}

{
const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

test("Journey localization ru", async ({page, context}) => {
    test.setTimeout(180000);

    const errors = [];
    let checks = 0;

    page.on("pageerror", error => errors.push(error.message));

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    const fixture = {
        id: 990001,
        adult: false,
        title: "FT01 Spain watched fixture",
        original_title: "FT01 Spain watched fixture",
        cc: "ES",
        countries: ["ES"],
        productionCountries: ["ES"],
        year: 2020,
        release_date: "2020-01-01",
        overview: "Dedicated country tap test fixture",
        score: 7.5,
        watchedAt: "2026-01-01T12:00:00.000Z"
    };

    const localeErrors=[];
    page.on("pageerror",error=>
        localeErrors.push(error.message)
    );
    await installHttpMock(context);

    await page.addInitScript(({origin, fixture}) => {
        if (location.origin !== origin) return;

        localStorage.setItem("kgInterfaceLanguage",JSON.stringify("ru"));
localStorage.setItem("kgFilmLanguage",JSON.stringify("auto"));
localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.setItem(
            "watched",
            JSON.stringify([fixture])
        );

        localStorage.setItem(
            "visited",
            JSON.stringify({ES: 1})
        );

        localStorage.setItem(
            "lastCC",
            JSON.stringify("ES")
        );
    }, {origin: LOCAL_ORIGIN, fixture});

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);


    const locale="ru";

    await expect(page.locator("html"))
        .toHaveAttribute("lang",locale);

    const journey=page.locator("#journey");

    await page.locator(
        'body > nav.kg-bottom-nav [data-view="journey"]'
    ).click();

    await expect(journey).toBeVisible();

    const atlas=journey.locator("#kg-country-app");

    await expect(atlas).toBeVisible();

    const headings=locale==="en"
        ?["Most watched","Latest discovery","Film location atlas"]
        :["Чаще всего в зале","Последнее открытие","Атлас кинолокаций"];

    for(const heading of headings){
        await expect(journey.getByRole("heading",{
            name:new RegExp(heading,"i")
        }).first()).toBeVisible();
    }

    console.log("PASS: Localized Journey headings");
    await audit(journey,"journey-"+locale);

    await atlas.locator("[data-atlas-scroll-map]").click();

    await expect(atlas.locator(".kgc-map")).toBeInViewport();

    const scale=atlas.locator("[data-atlas-map-scale]");

    await expect(scale).toHaveText("100%");

    await atlas.locator('[data-atlas-map-zoom="1"]').click();
    await expect(scale).not.toHaveText("100%");

    await atlas.locator('[data-atlas-map-zoom="-1"]').click();
    await expect(scale).toHaveText("100%");

    console.log("PASS: Journey map controls");

    const country=atlas.locator(
        '[data-open-country="ES"]:visible'
    ).first();

    await expect(country).toBeVisible();
    await country.click();

    const back=atlas.locator("[data-atlas-back]:visible");

    await expect(back.first()).toBeVisible();

    await expect(atlas.getByText(
        locale==="en"?"Spain":"Испания",
        {exact:true}
    ).filter({visible:true}).first()).toBeVisible();

    await audit(atlas,"passport-"+locale);

    await back.first().click();
    await expect(country).toBeVisible();

    console.log("PASS: Localized Spain passport and return");

    await atlas.locator("[data-atlas-history]").click();

    const history=journey.locator("#kg-watch-history");

    await expect(history).toBeVisible();

    await audit(history,"history-"+locale);

    await history.locator("[data-atlas-close]:visible")
        .first().click();

    await expect(history).toBeHidden();
    await expect(atlas).toBeVisible();

    console.log("PASS: Journey history and return");

    expect(localeErrors).toEqual([]);

    console.log("PASS: No JavaScript page errors");
});

}

{
const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");

test("Journey localization en", async ({page, context}) => {
    test.setTimeout(180000);

    const errors = [];
    let checks = 0;

    page.on("pageerror", error => errors.push(error.message));

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    const fixture = {
        id: 990001,
        adult: false,
        title: "FT01 Spain watched fixture",
        original_title: "FT01 Spain watched fixture",
        cc: "ES",
        countries: ["ES"],
        productionCountries: ["ES"],
        year: 2020,
        release_date: "2020-01-01",
        overview: "Dedicated country tap test fixture",
        score: 7.5,
        watchedAt: "2026-01-01T12:00:00.000Z"
    };

    const localeErrors=[];
    page.on("pageerror",error=>
        localeErrors.push(error.message)
    );
    await installHttpMock(context);

    await page.addInitScript(({origin, fixture}) => {
        if (location.origin !== origin) return;

        localStorage.setItem("kgInterfaceLanguage",JSON.stringify("en"));
localStorage.setItem("kgFilmLanguage",JSON.stringify("auto"));
localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.setItem(
            "watched",
            JSON.stringify([fixture])
        );

        localStorage.setItem(
            "visited",
            JSON.stringify({ES: 1})
        );

        localStorage.setItem(
            "lastCC",
            JSON.stringify("ES")
        );
    }, {origin: LOCAL_ORIGIN, fixture});

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);


    const locale="en";

    await expect(page.locator("html"))
        .toHaveAttribute("lang",locale);

    const journey=page.locator("#journey");

    await page.locator(
        'body > nav.kg-bottom-nav [data-view="journey"]'
    ).click();

    await expect(journey).toBeVisible();

    const atlas=journey.locator("#kg-country-app");

    await expect(atlas).toBeVisible();

    const headings=locale==="en"
        ?["Most watched","Latest discovery","Film location atlas"]
        :["Чаще всего в зале","Последнее открытие","Атлас кинолокаций"];

    for(const heading of headings){
        await expect(journey.getByRole("heading",{
            name:new RegExp(heading,"i")
        }).first()).toBeVisible();
    }

    console.log("PASS: Localized Journey headings");
    await audit(journey,"journey-"+locale);

    await atlas.locator("[data-atlas-scroll-map]").click();

    await expect(atlas.locator(".kgc-map")).toBeInViewport();

    const scale=atlas.locator("[data-atlas-map-scale]");

    await expect(scale).toHaveText("100%");

    await atlas.locator('[data-atlas-map-zoom="1"]').click();
    await expect(scale).not.toHaveText("100%");

    await atlas.locator('[data-atlas-map-zoom="-1"]').click();
    await expect(scale).toHaveText("100%");

    console.log("PASS: Journey map controls");

    const country=atlas.locator(
        '[data-open-country="ES"]:visible'
    ).first();

    await expect(country).toBeVisible();
    await country.click();

    const back=atlas.locator("[data-atlas-back]:visible");

    await expect(back.first()).toBeVisible();

    await expect(atlas.getByText(
        locale==="en"?"Spain":"Испания",
        {exact:true}
    ).filter({visible:true}).first()).toBeVisible();

    await audit(atlas,"passport-"+locale);

    await back.first().click();
    await expect(country).toBeVisible();

    console.log("PASS: Localized Spain passport and return");

    await atlas.locator("[data-atlas-history]").click();

    const history=journey.locator("#kg-watch-history");

    await expect(history).toBeVisible();

    await audit(history,"history-"+locale);

    await history.locator("[data-atlas-close]:visible")
        .first().click();

    await expect(history).toBeHidden();
    await expect(atlas).toBeVisible();

    console.log("PASS: Journey history and return");

    expect(localeErrors).toEqual([]);

    console.log("PASS: No JavaScript page errors");
});

}
