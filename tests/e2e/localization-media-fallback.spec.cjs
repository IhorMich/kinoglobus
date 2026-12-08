
"use strict";

const {test,expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

const ID=992697;
const TV_KEY=1000000000000+ID;
const QUERY="MOVEN Original Locale";

const TEXT={
    fr:{
        title:"Les lumières du silence",
        overview:"Une histoire française au bord de la mer."
    },
    ru:{
        title:"Огни тишины",
        overview:"Русское описание истории."
    },
    en:{
        title:"The Lights of Silence",
        overview:"English description of the story."
    }
};

const ART={
    fr:"/ft05033-original-fr.svg",
    ru:"/ft05033-original-ru.svg",
    en:"/ft05033-original-en.svg",
    neutral:"/ft05033-original-neutral.svg",
    backdrop:"/ft05033-original-backdrop.svg"
};

function reply(body,status=200){
    return {
        status,
        headers:{"content-type":"application/json"},
        body:JSON.stringify(body)
    };
}

function poster(language){
    return {
        file_path:ART[language],
        iso_639_1:language==="neutral"?null:language,
        width:32,height:24,
        vote_average:7,
        vote_count:10
    };
}

function details(type,locale){
    const text=TEXT[locale]||TEXT.ru;

    return {
        id:ID,
        adult:false,
        media_type:type,
        title:text.title,
        name:text.title,
        original_title:TEXT.fr.title,
        original_name:TEXT.fr.title,
        original_language:"fr",
        overview:text.overview,
        tagline:"",
        poster_path:ART[locale]||ART.ru,
        backdrop_path:ART.backdrop,
        release_date:"2020-05-01",
        first_air_date:"2020-05-01",
        last_air_date:"2020-05-01",
        vote_average:8,
        vote_count:500,
        popularity:100,
        runtime:110,
        episode_run_time:[45],
        genre_ids:[18],
        genres:[{
            id:18,
            name:locale==="en"?"Drama":"Драма"
        }],
        origin_country:["FR"],
        production_countries:[{
            iso_3166_1:"FR",
            name:"France"
        }],
        production_companies:[],
        spoken_languages:[],
        credits:{cast:[],crew:[]},
        aggregate_credits:{cast:[],crew:[]},
        created_by:[],
        seasons:[],
        number_of_seasons:1,
        number_of_episodes:8,
        status:"Ended",
        in_production:false,
        networks:[],
        keywords:{keywords:[],results:[]},
        release_dates:{results:[]},
        content_ratings:{results:[]},
        translations:{
            translations:Object.entries(TEXT).map(
                ([language,value])=>({
                    iso_639_1:language,
                    iso_3166_1:{
                        fr:"FR",ru:"RU",en:"US"
                    }[language],
                    data:{
                        title:value.title,
                        name:value.title,
                        overview:value.overview,
                        tagline:""
                    }
                })
            )
        },
        images:{
            posters:[
                poster("ru"),
                poster("en"),
                poster("neutral")
            ],
            backdrops:[],
            logos:[]
        }
    };
}



const RAW_OVERVIEW="Catalog synopsis without translations.";

const cases=[
    {
        name:"original-to-english",
        locale:"en",film:"original",
        missing:["fr"],poster:"neutral",
        expectedOverview:"en"
    },
    {
        name:"original-to-russian",
        locale:"ru",film:"original",
        missing:["fr","en"],poster:"catalog",
        expectedOverview:"ru"
    },
    {
        name:"english-to-russian",
        locale:"en",film:"en",
        missing:["en"],poster:"neutral",
        expectedOverview:"ru"
    },
    {
        name:"russian-to-english",
        locale:"ru",film:"ru",
        missing:["ru"],poster:"neutral",
        expectedOverview:"en"
    },
    {
        name:"catalog-text-and-backdrop",
        locale:"en",film:"original",
        missing:["fr","en","ru"],
        poster:"backdrop",
        expectedOverview:"raw"
    },
    {
        name:"artwork-503-recovery",
        locale:"en",film:"original",
        missing:[],poster:"neutral",
        expectedOverview:"fr",
        recover:true
    }
];

function fixture(type,lang,cfg){
    const value=details(type,lang);

    for(const row of value.translations.translations){
        if(cfg.missing.includes(row.iso_639_1)){
            row.data.overview="";
        }
    }

    if(cfg.missing.includes(lang)){
        value.overview="";
    }

    if(cfg.expectedOverview==="raw"){
        value.translations.translations=[];
        value.overview=RAW_OVERVIEW;
    }

    const excluded=cfg.film==="original"
        ?"fr":cfg.film;

    value.images.posters=value.images.posters.filter(
        item=>item.iso_639_1!==excluded
    );

    if(cfg.poster==="catalog"){
        value.images.posters=value.images.posters.filter(
            item=>item.iso_639_1!==null
        );
    }

    if(cfg.poster==="backdrop"){
        value.poster_path=null;
        value.images.posters=[];
    }

    return value;
}

async function loadedDetails(page,key){
    return page.evaluate(async key=>{
        const data=await loadFilmDetails(key);

        return {
            title:data?.title,
            overview:data?.overview,
            overviewLang:data?.overviewLang,
            localizedPoster:data?.localizedPoster,
            backdrop:data?.backdrop_path
        };
    },key);
}

for(const cfg of cases){
    for(const type of ["movie","tv"]){
        test(`Media fallback ${type} ${cfg.name}`,
            async({page,context})=>{

            test.setTimeout(90000);

            const base=createCatalogHttpMock();
            const requests=[];
            const errors=[];
            const mediaPath=`/3/${type}/${ID}`;

            let recovered=false;

            page.on("pageerror",
                error=>errors.push(error.message)
            );

            await installHttpMock(context,{
                mock:{
                    async dispatch(input){
                        const url=new URL(input.url);
                        const language=url.searchParams
                            .get("language");
                        const lang=(language||"ru")
                            .slice(0,2);

                        if(
                            url.searchParams.get("query")===QUERY
                            && /^\/3\/search\/(movie|tv|person)$/
                                .test(url.pathname)
                        ){
                            const results=
                                url.pathname===`/3/search/${type}`
                                ?[fixture(type,lang,cfg)]
                                :[];

                            return reply({
                                page:1,
                                total_pages:1,
                                total_results:results.length,
                                results
                            });
                        }

                        if(url.pathname===mediaPath){
                            requests.push({
                                endpoint:"details",
                                language
                            });

                            return reply(fixture(type,lang,cfg));
                        }

                        if(url.pathname===mediaPath+"/images"){
                            const status=cfg.recover&&!recovered
                                ?503:200;

                            requests.push({
                                endpoint:"images",
                                language,
                                status
                            });

                            if(status===503){
                                return reply({
                                    success:false,
                                    status_message:"Unavailable"
                                },503);
                            }

                            return reply({
                                id:ID,
                                posters:recovered
                                    ?[poster("fr")]:[],
                                backdrops:[],
                                logos:[]
                            });
                        }

                        if(url.pathname===mediaPath+"/translations"){
                            return reply(
                                fixture(type,lang,cfg).translations
                            );
                        }

                        if([
                            "/videos","/similar","/recommendations"
                        ].some(suffix=>
                            url.pathname===mediaPath+suffix
                        )){
                            return reply({results:[]});
                        }

                        return base.dispatch(input);
                    }
                }
            });

            await page.addInitScript(
                ({origin,cfg})=>{
                    if(location.origin!==origin)return;

                    localStorage.setItem(
                        "tmdbKey",
                        JSON.stringify("moven-test-key")
                    );

                    localStorage.setItem(
                        "kgInterfaceLanguage",
                        JSON.stringify(cfg.locale)
                    );

                    localStorage.setItem(
                        "kgFilmLanguage",
                        JSON.stringify(cfg.film)
                    );

                    localStorage.setItem(
                        "kgGlobeQuality","economy"
                    );
                },
                {origin:LOCAL_ORIGIN,cfg}
            );

            const response=await page.goto("/",{
                waitUntil:"domcontentloaded"
            });

            expect(response.status()).toBe(200);

            await expect(page.locator("#kg-launch-splash"))
                .toHaveCount(0,{timeout:15000});

            await expect(page.locator("html"))
                .toHaveAttribute("lang",cfg.locale);

            expect(await page.evaluate(()=>filmLanguage))
                .toBe(cfg.film);

            await page.locator(
                "[data-kg-search-open]:visible"
            ).first().click();

            const search=page.locator("#kg-global-search");

            await search.locator('input[type="search"]')
                .fill(QUERY);

            const label=cfg.locale==="en"
                ?type==="movie"
                    ?/^Open film: /
                    :/^Open TV series /
                :type==="movie"
                    ?/^Открыть фильм /
                    :/^Открыть сериал /;

            const opener=search.locator("[data-kgs-item]")
                .and(search.getByRole("button",{name:label}));

            await expect(opener).toHaveCount(1,{
                timeout:15000
            });

            await opener.click();

            const key=type==="tv"?TV_KEY:ID;

            const card=page.locator(
                `dialog.kg-film-dialog[open] [data-selected-film="${key}"]`
            );

            await expect(card).toBeVisible();

            const expectedTitle=TEXT[
                cfg.film==="original"?"fr":cfg.film
            ].title;

            const expectedOverview=cfg.expectedOverview==="raw"
                ?RAW_OVERVIEW
                :TEXT[cfg.expectedOverview].overview;

            const expectedPoster=cfg.poster==="catalog"
                ?ART.ru
                :ART[cfg.poster];

            await expect.soft(
                card.locator("[data-kg-film-title]")
            ).toHaveText(expectedTitle);

            await expect.soft(
                card.locator("[data-kg-film-description]")
            ).toContainText(expectedOverview);

            const loaded=await loadedDetails(page,key);

            console.log("FALLBACK_EVIDENCE:",JSON.stringify({
                type,case:cfg.name,loaded,requests
            }));

            expect.soft(loaded.title).toBe(expectedTitle);
            expect.soft(loaded.overview).toBe(expectedOverview);

            if(cfg.expectedOverview!=="raw"){
                expect.soft(loaded.overviewLang)
                    .toBe(cfg.expectedOverview);
            }

            expect.soft(loaded.localizedPoster).toEqual({
                path:expectedPoster,
                showTitle:true
            });

            if(type==="tv"){
                await expect.soft(
                    card.locator(".kg-sd-hero > img")
                ).toHaveAttribute(
                    "src",
                    /ft05033-original-backdrop\.svg$/
                );
            }else{
                await expect.soft(
                    card.locator(
                        '[data-film-part="summary"] img[src$="'
                        +expectedPoster+'"]'
                    )
                ).toHaveCount(1);
            }

            const locale=cfg.film==="en"?"en-US":"ru-RU";

            const detailRequests=requests.filter(
                row=>row.endpoint==="details"
            );

            expect(detailRequests.length).toBeGreaterThan(0);

            expect.soft(detailRequests.every(
                row=>row.language===locale
            )).toBe(true);

            const imageRequests=requests.filter(
                row=>row.endpoint==="images"
            );

            if(cfg.film==="original"){
                expect.soft(imageRequests.length)
                    .toBeGreaterThan(0);

                expect.soft(imageRequests.every(
                    row=>row.language==="fr"
                )).toBe(true);
            }else{
                expect.soft(imageRequests).toEqual([]);
            }

            if(cfg.recover){
                expect.soft(imageRequests.some(
                    row=>row.status===503
                )).toBe(true);

                recovered=true;

                const next=await loadedDetails(page,key);

                console.log("RECOVERY_EVIDENCE:",JSON.stringify({
                    type,next,requests
                }));

                expect.soft(next.localizedPoster).toEqual({
                    path:ART.fr,
                    showTitle:false
                });

                expect.soft(requests.some(
                    row=>row.endpoint==="images"
                        && row.language==="fr"
                        && row.status===200
                )).toBe(true);
            }

            await expect(page.locator("html"))
                .toHaveAttribute("lang",cfg.locale);

            expect(errors).toEqual([]);

            console.log("PAGE_ERRORS:",JSON.stringify(errors));

            console.log("FALLBACK_CHECK_COMPLETE:",
                type,cfg.name);
        });
    }
}
