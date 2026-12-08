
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

for(const locale of ["ru","en"]){
    for(const type of ["movie","tv"]){
        test(`Original media ${locale} ${type}`,
            async({page,context})=>{

            test.setTimeout(60000);

            const base=createCatalogHttpMock();
            const requests=[];
            const errors=[];

            const mediaPath=`/3/${type}/${ID}`;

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
                                ?[details(type,lang)]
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
                                language,
                                images:url.searchParams.get(
                                    "include_image_language"
                                )
                            });

                            return reply(details(type,lang));
                        }

                        if(url.pathname===mediaPath+"/images"){
                            requests.push({
                                endpoint:"images",
                                language,
                                images:url.searchParams.get(
                                    "include_image_language"
                                )
                            });

                            const frenchRequested=
                                lang==="fr"
                                || (
                                    url.searchParams.get(
                                        "include_image_language"
                                    )||""
                                ).split(",").includes("fr");

                            return reply({
                                id:ID,
                                posters:frenchRequested
                                    ?[poster("fr")]
                                    :[
                                        poster("ru"),
                                        poster("en"),
                                        poster("neutral")
                                    ],
                                backdrops:[],
                                logos:[]
                            });
                        }

                        if(url.pathname===mediaPath+"/translations"){
                            return reply(
                                details(type,lang).translations
                            );
                        }

                        if([
                            "/videos",
                            "/similar",
                            "/recommendations"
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
                ({origin,locale})=>{
                    if(location.origin!==origin)return;

                    localStorage.setItem(
                        "tmdbKey",
                        JSON.stringify("moven-test-key")
                    );

                    localStorage.setItem(
                        "kgInterfaceLanguage",
                        JSON.stringify(locale)
                    );

                    localStorage.setItem(
                        "kgFilmLanguage",
                        JSON.stringify("original")
                    );

                    localStorage.setItem(
                        "kgGlobeQuality","economy"
                    );
                },
                {origin:LOCAL_ORIGIN,locale}
            );

            const response=await page.goto("/",{
                waitUntil:"domcontentloaded"
            });

            expect(response.status()).toBe(200);

            await expect(page.locator("#kg-launch-splash"))
                .toHaveCount(0,{timeout:15000});

            await expect(page.locator("html"))
                .toHaveAttribute("lang",locale);

            expect(await page.evaluate(()=>filmLanguage))
                .toBe("original");

            await page.locator(
                "[data-kg-search-open]:visible"
            ).first().click();

            const search=page.locator("#kg-global-search");

            await search.locator('input[type="search"]')
                .fill(QUERY);

            const label=locale==="en"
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

            await expect.poll(
                ()=>requests.filter(
                    row=>row.endpoint==="details"
                ).length
            ).toBeGreaterThan(0);

            const loaded=await page.evaluate(async key=>{
                const data=await loadFilmDetails(key);

                return {
                    title:data?.title,
                    titleLang:data?.titleLang,
                    overview:data?.overview,
                    overviewLang:data?.overviewLang,
                    originalLanguage:data?.originalLang,
                    localizedPoster:data?.localizedPoster,
                    backdrop:data?.backdrop_path
                };
            },key);

            const observed={
                locale,
                type,
                loaded,
                requests,
                errors
            };

            console.log("ORIGINAL_MEDIA_EVIDENCE:",
                JSON.stringify(observed));

            await test.info().attach(
                "original-media-evidence",
                {
                    body:JSON.stringify(observed,null,2),
                    contentType:"application/json"
                }
            );

            expect.soft(loaded.title)
                .toBe(TEXT.fr.title);

            expect.soft(loaded.overview)
                .toBe(TEXT.fr.overview);

            expect.soft(loaded.originalLanguage)
                .toBe("fr");

            expect.soft(loaded.localizedPoster)
                .toEqual({
                    path:ART.fr,
                    showTitle:false
                });

            expect.soft(requests.some(row=>
                row.endpoint==="images"
                && (
                    row.language?.startsWith("fr")
                    || row.images?.split(",").includes("fr")
                )
            )).toBe(true);

            await expect.soft(
                card.locator("[data-kg-film-title]")
            ).toHaveText(TEXT.fr.title);

            await expect.soft(
                card.locator("[data-kg-film-description]")
            ).toContainText(TEXT.fr.overview,{
                timeout:5000
            });

            if(type==="tv"){
                await expect.soft(
                    card.locator(".kg-sd-hero > img")
                ).toHaveAttribute(
                    "src",
                    /ft05033-original-backdrop\.svg$/
                );
            }else{
                const image=card.locator(
                    '[data-film-part="summary"] img[src$="'+ART.fr+'"]'
                );

                await expect.soft(image).toHaveCount(1);
            }

            await expect(page.locator("html"))
                .toHaveAttribute("lang",locale);

            expect(errors).toEqual([]);

            console.log("PAGE_ERRORS:",
                JSON.stringify(errors));

            console.log("ORIGINAL_MEDIA_CHECK_COMPLETE:",
                locale,type);
        });
    }
}
