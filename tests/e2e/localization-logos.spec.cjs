
const {test,expect} =
    require("../helpers/playwright-fixture.cjs");

const cases=[
    {name:"ru-auto",locale:"ru",film:"auto",mode:"all"},
    {name:"en-auto",locale:"en",film:"auto",mode:"all"},
    {name:"en-ru",locale:"en",film:"ru",mode:"all"},
    {name:"ru-en",locale:"ru",film:"en",mode:"all"},
    {name:"en-single",locale:"en",film:"auto",mode:"single"},
    {name:"en-empty",locale:"en",film:"auto",mode:"empty"}
];

function logoFixture(image,mode){
    if(mode==="empty")return [];
    if(mode==="single")return [image("logo-neutral")];

    return [
        image("logo-neutral"),
        image("logo-en","en"),
        image("logo-ru","ru")
    ];
}

function observeRequests(page,path){
    const requests=[];

    page.on("request",request=>{
        const url=new URL(request.url());

        if(
            /(^|\.)themoviedb\.org$/.test(url.hostname)
            && url.pathname===path
        ){
            const append=url.searchParams
                .get("append_to_response");

            if(append?.split(",").includes("images")){
                requests.push({
                    language:url.searchParams.get("language"),
                    images:url.searchParams.get("include_image_language")
                });
            }
        }
    });

    return requests;
}

async function verifyLogos(
    page,card,gallery,logos,cfg,type,requests,errors
){
    await expect(page.locator("html"))
        .toHaveAttribute("lang",cfg.locale);

    const effective=cfg.film==="auto"
        ?cfg.locale:cfg.film;

    expect(await page.evaluate(()=>filmLanguage))
        .toBe(effective);

    const tab=gallery.locator(
        '[data-kg-extras-tab="logos"]'
    );

    const shots=gallery.locator(
        '[data-kg-extras-tab="shots"]'
    );

    await expect(shots).toBeVisible();

    if(!logos.length){
        await expect(tab).toHaveCount(0);
        await expect(card).toBeVisible();

        console.log("PASS: Missing logos do not create an empty tab");
    }else{
        await expect(tab).toBeVisible();

        const label=cfg.locale==="en"
            ?"Logos":"Логотипы";

        await expect(tab).toHaveText(
            new RegExp("^"+label+"\\s*"+logos.length+"$")
        );

        await expect(tab.locator("span"))
            .toHaveText(String(logos.length));

        await tab.click();

        await expect(tab)
            .toHaveAttribute("aria-selected","true");

        const thumbs=gallery.locator("[data-kg-extras-open]");

        await expect(thumbs).toHaveCount(logos.length);

        const actual=await thumbs.locator("img").evaluateAll(
            nodes=>nodes.map(img=>img.getAttribute("src"))
        );

        for(const logo of logos){
            expect(actual.filter(
                src=>src?.endsWith(logo.file_path)
            )).toHaveLength(1);
        }

        console.log("LOGO_INVENTORY:",JSON.stringify({
            type,case:cfg.name,actual
        }));

        const lightbox=page.locator(
            "dialog.kg-extras-lightbox[open]"
        );

        for(const logo of logos){
            const opener=thumbs.filter({
                has:page.locator(
                    `img[src$="${logo.file_path}"]`
                )
            });

            await expect(opener).toHaveCount(1);

            await opener.click();

            const slide=lightbox.locator(
                ".kg-extras-stage img"
            );

            await expect(slide).toBeVisible();

            await expect(slide).toHaveAttribute(
                "src",
                new RegExp(
                    logo.file_path.replace(".svg","\\.svg")+"$"
                )
            );

            await expect.poll(
                ()=>slide.evaluate(img=>img.naturalWidth)
            ).toBeGreaterThan(0);

            const position=actual.findIndex(
                src=>src.endsWith(logo.file_path)
            )+1;

            await expect(
                lightbox.locator(".kg-extras-count")
            ).toHaveText(`${position} / ${logos.length}`);

            const navigation=lightbox.locator(
                "[data-lb-prev],[data-lb-next]"
            );

            if(logos.length===1){
                await expect(navigation).toHaveCount(0);
            }else{
                await expect(navigation).toHaveCount(2);

                await lightbox.locator("[data-lb-next]").click();

                const next=actual[position%logos.length]
                    .split("/").pop();

                await expect(slide).toHaveAttribute(
                    "src",
                    new RegExp(next.replace(".svg","\\.svg")+"$")
                );

                await lightbox.locator("[data-lb-prev]").click();

                await expect(slide).toHaveAttribute(
                    "src",
                    new RegExp(
                        logo.file_path.replace(".svg","\\.svg")+"$"
                    )
                );
            }

            const labels=await lightbox.locator(
                "button[aria-label],button[title]"
            ).evaluateAll(nodes=>nodes.flatMap(node=>[
                node.getAttribute("aria-label"),
                node.getAttribute("title")
            ]).filter(Boolean));

            console.log("LIGHTBOX_LABELS:",JSON.stringify({
                type,case:cfg.name,labels
            }));

            if(cfg.locale==="en"){
                expect(labels.filter(
                    label=>/[А-Яа-яЁё]/.test(label)
                )).toEqual([]);
            }

            await lightbox.locator("[data-lb-close]").click();

            await expect(lightbox).toHaveCount(0);

            await expect(card).toBeVisible();

            await expect(tab)
                .toHaveAttribute("aria-selected","true");
        }

        console.log("PASS: Localized logo tab and image navigation");
    }

    expect(requests.length).toBeGreaterThan(0);

    const locale=effective==="en"?"en-US":"ru-RU";

    for(const request of requests){
        expect(request.language).toBe(locale);

        expect(request.images?.split(","))
            .toEqual(expect.arrayContaining([
                effective,"null"
            ]));
    }

    console.log("LOGO_REQUESTS:",JSON.stringify({
        type,case:cfg.name,requests
    }));

    expect(errors).toEqual([]);

    console.log("PAGE_ERRORS:",JSON.stringify(errors));
    console.log("PASS: Media language and page integrity");
}

{
"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const MOVIE_ID = 910001;
const MOVIE_TITLE = "Итальянский фронтир";
const MEDIA_PATH = `/3/movie/${MOVIE_ID}`;
const IMAGE_ORIGIN = "https://image.tmdb.org";
const IMAGE_BODY = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect width="32" height="24" fill="navy"/></svg>';

function image(name, language = null) {
    return {file_path: `/ft0502-${name}.svg`, iso_639_1: language, width: 32, height: 24};
}

function reportCheck(message) {
    console.log("PASS:", message);
}

async function openMovie({page, context}, images, cfg) {
    const base = createCatalogHttpMock();
    const detailQueries = [];
    const errors = [];
    const videoLanguages = [];
    page.on("pageerror", error => errors.push(error.message));

    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                const response = await base.dispatch(input);
                const append = (url.searchParams.get("append_to_response") || "").split(",");
                if (url.pathname === MEDIA_PATH && response.status === 200 && append.includes("images")) {
                    detailQueries.push(url.searchParams.get("include_image_language"));
                    const details = typeof response.body === "string" ? JSON.parse(response.body) : response.body;
                    const {images: originalImages, ...movie} = details;
                    return {...response, body: JSON.stringify(images === undefined ? movie : {...movie, images})};
                }
                if (url.pathname === MEDIA_PATH + "/videos" && url.searchParams.has("include_video_language")) {
                    videoLanguages.push(url.searchParams.get("include_video_language"));
                    return {...response, status: 200, body: JSON.stringify({id: MOVIE_ID, results: []})};
                }
                return response;
            }
        }
    });
    await page.route(/^https:\/\/image\.tmdb\.org\/t\/p\/w\d+\/ft0502-[a-z0-9-]+\.svg$/, route =>
        route.fulfill({contentType: "image/svg+xml", body: IMAGE_BODY})
    );
    await page.addInitScript(({origin,cfg}) => {
        if(location.origin!==origin)return;
        localStorage.setItem("tmdbKey",JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage",JSON.stringify(cfg.locale));
        localStorage.setItem("kgFilmLanguage",JSON.stringify(cfg.film));
    }, {origin:LOCAL_ORIGIN,cfg});

    const response = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator("[data-kg-search-open]:visible").first().click();

    const search = page.locator("#kg-global-search");
    const localizedTitle=await page.evaluate(async id=>{
        const details=await requestTmdb("movie/"+id,{
            language:filmLocale
        });
        return details.title;
    },MOVIE_ID);

    expect(localizedTitle).toBeTruthy();

    await search.locator('input[type="search"]')
        .fill(localizedTitle);
    const opener = search.locator("[data-kgs-item]").and(
        search.getByRole("button",{
            name:cfg.locale==="en"?/^Open film: /:/^Открыть фильм /
        })
    );
    await expect(opener).toHaveCount(1, {timeout: 15000});
    await opener.click();

    const card = page.locator(`dialog.kg-film-dialog[open] [data-selected-film="${MOVIE_ID}"]`);
    await expect(card).toBeVisible();
    await expect.poll(() => detailQueries.length).toBeGreaterThan(0);
    expect(detailQueries).toEqual(["ru,en,null"]);
    reportCheck("Correct film details requested with the image languages");
    return {card, gallery: card.locator('[data-film-part="extras"]'), errors, videoLanguages};
}

async function expectSlide(lightbox, position, total, size, name) {
    await expect(lightbox.locator(".kg-extras-count")).toHaveText(`${position} / ${total}`);
    const slide = lightbox.locator(".kg-extras-stage img");
    await expect(slide).toHaveAttribute("src", `${IMAGE_ORIGIN}/t/p/${size}/ft0502-${name}.svg`);
    await expect.poll(() => slide.evaluate(element => element.naturalWidth)).toBe(32);
}


for(const cfg of cases){
    test(`Logo localization movie ${cfg.name}`,
        async({page,context})=>{
        test.setTimeout(60000);

        const requests=observeRequests(page,MEDIA_PATH);
        const logos=logoFixture(image,cfg.mode);

        const ui=await openMovie(
            {page,context},
            {
                backdrops:[image("reference-shot")],
                posters:[],
                logos
            },
            cfg
        );

        await verifyLogos(
            page,ui.card,ui.gallery,logos,
            cfg,"movie",requests,ui.errors
        );
    });
}

}
{
"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ROOT = {id: 992691, name: "Острова тумана", overview: "История первого острова и команды маяка."};
const CHILD = {id: 992692, name: "Северный маяк", overview: "Отдельная история о смотрителях маяка."};
const GRANDCHILD = {id: 992693, name: "Город под водой", overview: "Отдельная история о подводном городе."};
const IMAGE_ORIGIN = "https://image.tmdb.org";
const IMAGE_BODY = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect width="32" height="24" fill="navy"/></svg>';
const idFor = show => String(1_000_000_000_000 + show.id);

function image(name, language = null) {
    return {file_path: `/ft05033-${name}.svg`, iso_639_1: language, width: 32, height: 24};
}

function media(show) {
    return {
        ...show, adult: false, media_type: "tv", original_name: show.name, original_language: "en",
        first_air_date: "2020-01-02", origin_country: ["CA"], vote_average: 8.1
    };
}

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json", "cache-control": "no-store"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, {images = {}, related = () => reply({results: []}), language = "ru", film = "auto"} = {}) {
    const base = createCatalogHttpMock();
    const shows = new Map([ROOT, CHILD, GRANDCHILD].map(show => [show.id, show]));
    const requests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === ROOT.name) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [media(ROOT)]});
                }
                const match = /^\/3\/(tv|movie)\/(\d+)(?:\/(videos|recommendations|similar))?$/.exec(url.pathname);
                const show = match && shows.get(Number(match[2]));
                if (!show) return base.dispatch(input);
                const endpoint = match[3] || "details";
                requests.push({family: match[1], id: show.id, endpoint,
                    imageLanguages: url.searchParams.get("include_image_language")});
                if (match[1] !== "tv") return reply({success: false}, 404);
                if (endpoint === "details") {
                    return reply({...media(show), images: images[show.id] || {}});
                }
                if (endpoint === "videos") return reply({id: show.id, results: []});
                return related(show, endpoint);
            }
        }
    });
    await page.route(/^https:\/\/image\.tmdb\.org\/t\/p\/w\d+\/ft05033-[a-z0-9-]+\.svg$/, route =>
        route.fulfill({contentType: "image/svg+xml", body: IMAGE_BODY})
    );
    await page.addInitScript(({origin, language, film}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(language));
        localStorage.setItem("kgFilmLanguage", JSON.stringify(film));
    }, {origin: LOCAL_ORIGIN, language, film});
    const response = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator("[data-kg-search-open]:visible").first().click();

    const search = page.locator("#kg-global-search");
    await search.locator('input[type="search"]').fill(ROOT.name);
    const dialog = page.locator("dialog.kg-film-dialog[open]");
    const card = show => dialog.locator(`.kg-series-detail[data-selected-film="${idFor(show)}"]`);
    const openLabel = language === "en" ? "Open TV series " + ROOT.name : "Открыть сериал " + ROOT.name;
    const opener = search.locator("[data-kgs-item]").and(
        search.getByRole("button", {name: openLabel, exact: true})
    );
    return {
        async open() {
            await expect(opener).toHaveCount(1, {timeout: 15000});
            await opener.click();
            await expect(card(ROOT)).toBeVisible();
        },
        back: () => dialog.locator("[data-kg-film-back]").click(),
        requests, errors, search, dialog, card, opener,
        gallery: show => card(show).locator('[data-film-part="extras"]'),
        related: show => card(show).locator('[data-film-part="related"]'),
        lightbox: page.locator("dialog.kg-extras-lightbox[open]")
    };
}

async function expectSlide(lightbox, position, total, size, name) {
    await expect(lightbox.locator(".kg-extras-count")).toHaveText(`${position} / ${total}`);
    const slide = lightbox.locator(".kg-extras-stage img");
    await expect(slide).toHaveAttribute("src", `${IMAGE_ORIGIN}/t/p/${size}/ft05033-${name}.svg`);
    await expect.poll(() => slide.evaluate(element => element.naturalWidth)).toBe(32);
}




for(const cfg of cases){
    test(`Logo localization tv ${cfg.name}`,
        async({page,context})=>{
        test.setTimeout(60000);

        const requests=observeRequests(
            page,`/3/tv/${ROOT.id}`
        );

        const logos=logoFixture(image,cfg.mode);

        const ui=await setup({page,context},{
            language:cfg.locale,
            film:cfg.film,
            images:{
                [ROOT.id]:{
                    backdrops:[image("reference-shot")],
                    posters:[],
                    logos
                }
            }
        });

        await expect(ui.opener).toHaveCount(1);
        await ui.opener.click();

        const card=ui.card(ROOT);

        await expect(card).toBeVisible();

        await verifyLogos(
            page,card,ui.gallery(ROOT),logos,
            cfg,"tv",requests,ui.errors
        );
    });
}

}
