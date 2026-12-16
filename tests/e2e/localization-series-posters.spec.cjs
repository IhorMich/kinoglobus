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
    const slide = lightbox.locator(".kg-extras-slide[aria-current] img");
    await expect(slide).toHaveAttribute("src", `${IMAGE_ORIGIN}/t/p/${size}/ft05033-${name}.svg`);
    await expect.poll(() => slide.evaluate(element => element.naturalWidth)).toBe(32);
}



const posterCases=[
    {
        name:"ru-auto",
        locale:"ru",film:"auto",
        expected:"ru",neutralOnly:false
    },
    {
        name:"en-auto",
        locale:"en",film:"auto",
        expected:"en",neutralOnly:false
    },
    {
        name:"en-ru",
        locale:"en",film:"ru",
        expected:"ru",neutralOnly:false
    },
    {
        name:"ru-en",
        locale:"ru",film:"en",
        expected:"en",neutralOnly:false
    },
    {
        name:"en-neutral-fallback",
        locale:"en",film:"auto",
        expected:"en",neutralOnly:true
    }
];

for(const cfg of posterCases){
    test(`Series poster localization ${cfg.name}`,
        async({page,context})=>{

        test.setTimeout(60000);

        const network=[];

        page.on("request",request=>{
            const url=new URL(request.url());

            if(
                /(^|\.)themoviedb\.org$/.test(url.hostname)
                && url.pathname===`/3/tv/${ROOT.id}`
            ){
                network.push({
                    path:url.pathname,
                    language:url.searchParams.get("language"),
                    append:url.searchParams.get("append_to_response"),
                    images:url.searchParams.get("include_image_language")
                });
            }
        });

        const posters=[
            image("neutral-poster"),
            image("russian-poster","ru")
        ];

        if(!cfg.neutralOnly){
            posters.push(image("english-poster","en"));
        }

        const expectedPoster=cfg.neutralOnly
            ? "neutral-poster"
            : cfg.expected==="en"
                ? "english-poster"
                : "russian-poster";

        Object.assign(ROOT,{
            backdrop_path:image("hero-backdrop").file_path,
            poster_path:image("hero-default").file_path
        });

        console.log("SERIES_ART_FIXTURE:",JSON.stringify({
            id:ROOT.id,
            backdrop:ROOT.backdrop_path,
            poster:ROOT.poster_path
        }));

        const ui=await setup({page,context},{
            language:cfg.locale,
            film:cfg.film,
            images:{
                [ROOT.id]:{
                    posters,
                    backdrops:[image("reference-backdrop")],
                    logos:[]
                }
            }
        });

        await expect(page.locator("html"))
            .toHaveAttribute("lang",cfg.locale);

        await expect(ui.opener).toHaveCount(1);
        await ui.opener.click();

        const card=ui.card(ROOT);
        await expect(card).toBeVisible();

        const gallery=ui.gallery(ROOT);
        const tab=gallery.locator(
            '[data-kg-extras-tab="posters"]'
        );

        await expect(tab).toBeVisible();

        // The hero remains a landscape backdrop, not a poster.
        const hero=card.locator(".kg-sd-hero > img");

        await expect(hero).toHaveCount(1);

        await expect(hero).toHaveAttribute(
            "src",
            /ft05033-hero-backdrop\.svg$/
        );

        await expect.poll(
            ()=>hero.evaluate(img=>img.naturalWidth)
        ).toBeGreaterThan(0);

        await expect(hero).toHaveAttribute("alt","");

        console.log("PASS: Existing series hero preserved");

        const tabLabel=cfg.locale==="en"
            ?"Posters":"Постеры";

        await expect(tab).toHaveText(
            new RegExp(
                "^"+tabLabel+"\\s*"+posters.length+"$"
            )
        );

        console.log("PASS: Localized poster tab label");

        await expect(tab.locator("span"))
            .toHaveText(String(posters.length));

        const selection=await page.evaluate(posters=>{
            const source={
                original_language:"en",
                poster_path:"/fallback-default.svg",
                backdrop_path:"/fallback-backdrop.svg",
                images:{posters}
            };

            return {
                effectiveLanguage:filmLanguage,
                locale:filmLocale,
                selected:selectFilmPoster(source),
                neutral:selectFilmPoster({
                    ...source,
                    images:{
                        posters:posters.filter(
                            p=>p.iso_639_1==null
                        )
                    }
                }),
                missing:selectFilmPoster({
                    ...source,images:{posters:[]}
                }),
                backdrop:selectFilmPoster({
                    ...source,poster_path:null,
                    images:{posters:[]}
                })
            };
        },posters);

        console.log("POSTER_SELECTION:",
            JSON.stringify({case:cfg.name,...selection}));

        expect.soft(selection.effectiveLanguage)
            .toBe(cfg.expected);

        expect.soft(selection.selected.showTitle)
            .toBe(cfg.neutralOnly);

        expect.soft(selection.neutral.showTitle)
            .toBe(true);

        expect.soft(selection.missing.showTitle)
            .toBe(true);

        expect.soft(selection.backdrop.showTitle)
            .toBe(true);

        expect.soft(selection.selected.path)
            .toBe(image(expectedPoster).file_path);

        expect.soft(selection.neutral.path)
            .toBe(image("neutral-poster").file_path);

        expect.soft(selection.missing.path)
            .toBe("/fallback-default.svg");

        expect.soft(selection.backdrop.path)
            .toBe("/fallback-backdrop.svg");

        const loaded=await page.evaluate(async id=>{
            const details=await loadFilmDetails(id);

            return {
                title:details?.title,
                localizedPoster:details?.localizedPoster,
                backdrop:details?.backdrop_path,
                poster:details?.posterPath
            };
        },idFor(ROOT));

        console.log("LOADED_TV_ARTWORK:",JSON.stringify({
            case:cfg.name,...loaded
        }));

        expect.soft(loaded.localizedPoster).toEqual({
            path:image(expectedPoster).file_path,
            showTitle:cfg.neutralOnly
        });

        expect.soft(loaded.backdrop)
            .toBe(image("hero-backdrop").file_path);

        const mainImages=await card.evaluate(element=>
            [...element.querySelectorAll("img")]
                .filter(img=>
                    !img.closest('[data-film-part="extras"]')
                    && img.getClientRects().length>0
                )
                .map(img=>({
                    src:img.getAttribute("src"),
                    alt:img.getAttribute("alt"),
                    part:img.closest("[data-film-part]")
                        ?.getAttribute("data-film-part"),
                    className:img.className,
                    parentClass:img.parentElement?.className
                }))
        );

        console.log("SERIES_CARD_IMAGES:",
            JSON.stringify({case:cfg.name,images:mainImages}));

        await test.info().attach("series-card-images",{
            body:JSON.stringify(mainImages,null,2),
            contentType:"application/json"
        });

        await tab.click();

        await expect(tab)
            .toHaveAttribute("aria-selected","true");

        const thumbs=gallery.locator("[data-kg-extras-open]");

        await expect(thumbs).toHaveCount(posters.length);

        const actual=await thumbs.locator("img").evaluateAll(
            nodes=>nodes.map(node=>({
                src:node.getAttribute("src"),
                alt:node.getAttribute("alt")
            }))
        );

        console.log("GALLERY_POSTERS:",
            JSON.stringify({case:cfg.name,images:actual}));

        for(const poster of posters){
            expect(actual.filter(
                item=>item.src?.endsWith(poster.file_path)
            )).toHaveLength(1);
        }

        const suffix=image(expectedPoster).file_path;

        const selectedThumb=thumbs.filter({
            has:page.locator(`img[src$="${suffix}"]`)
        });

        await expect(selectedThumb).toHaveCount(1);
        await selectedThumb.click();

        const slide=ui.lightbox.locator(".kg-extras-slide[aria-current] img");

        await expect(slide).toBeVisible();

        await expect(slide).toHaveAttribute(
            "src",
            new RegExp(
                expectedPoster+"\\.svg$"
            )
        );

        await expect.poll(
            ()=>slide.evaluate(img=>img.naturalWidth)
        ).toBeGreaterThan(0);

        await ui.lightbox.locator("[data-lb-close]").click();

        await expect(ui.lightbox).toHaveCount(0);
        await expect(card).toBeVisible();

        await expect(tab)
            .toHaveAttribute("aria-selected","true");

        console.log("PASS: Gallery images and lightbox");

        const expectedLocale=cfg.expected==="en"
            ?"en-US":"ru-RU";

        const detailRequests=network.filter(row=>
            row.append?.split(",").includes("images")
        );

        console.log("TV_DETAIL_REQUESTS:",
            JSON.stringify({
                case:cfg.name,requests:detailRequests
            }));

        expect(detailRequests.length).toBeGreaterThan(0);

        for(const request of detailRequests){
            expect(request.language).toBe(expectedLocale);
            expect(request.images?.split(","))
                .toEqual(expect.arrayContaining([
                    cfg.expected,"null"
                ]));
        }

        expect(ui.errors).toEqual([]);

        console.log("PAGE_ERRORS:",JSON.stringify(ui.errors));
        console.log("PASS: Request language and page integrity");
    });
}
