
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





const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const sandbox={window:{}};
vm.createContext(sandbox);

vm.runInContext(
    fs.readFileSync(
        path.resolve(__dirname,"../../interface-en.js"),
        "utf8"
    ),
    sandbox
);

const dictionary=sandbox.window.KGInterfaceDictionaries.en;

const KEYS={
    short:"Введите минимум две буквы",
    loading:"Ищем точные совпадения…",
    noKey:"Добавьте ключ TMDB в настройках, чтобы искать фильмы и людей.",
    voice:"Голосовой поиск недоступен."
};

function expected(locale,key){
    if(locale==="ru")return key;

    expect(Object.hasOwn(dictionary,key),
        "Missing translation: "+key).toBe(true);

    const translated=dictionary[key];

    expect(typeof translated).toBe("string");
    expect(translated.trim()).not.toBe("");
    expect(translated).not.toMatch(/[А-Яа-яЁё]/);

    return translated;
}

function mark(locale,state,value){
    console.log("SEARCH_TRANSIENT_PASS:",
        JSON.stringify({locale,state,value}));
}

async function setupState(
    page,context,locale,{key=true,voice=false}={}
){
    const errors=[];
    const requests=[];
    const base=createCatalogHttpMock();

    page.on("pageerror",
        error=>errors.push(error.message)
    );

    page.on("request",request=>{
        const url=new URL(request.url());

        if(
            url.hostname==="api.themoviedb.org"
            && /^\/3\/search\/(movie|tv|person)$/
                .test(url.pathname)
        ){
            requests.push({
                query:url.searchParams.get("query"),
                path:url.pathname
            });
        }
    });

    await installHttpMock(context,{
        mock:{
            async dispatch(input){
                const url=new URL(input.url);

                if(url.pathname===`/3/movie/${ID}`){
                    return reply(details("movie",locale));
                }

                return base.dispatch(input);
            }
        }
    });

    await page.addInitScript(
        ({origin,locale,key,voice})=>{
            if(location.origin!==origin)return;

            localStorage.setItem(
                "kgInterfaceLanguage",
                JSON.stringify(locale)
            );

            localStorage.setItem(
                "kgFilmLanguage",
                JSON.stringify("auto")
            );

            localStorage.setItem(
                "kgGlobeQuality","economy"
            );

            if(key){
                localStorage.setItem(
                    "tmdbKey",
                    JSON.stringify("moven-test-key")
                );
            }else{
                localStorage.removeItem("tmdbKey");
            }

            if(voice){
                class ControlledRecognition{
                    start(){
                        window.__voiceStarted=
                            (window.__voiceStarted||0)+1;

                        queueMicrotask(()=>
                            this.onerror?.({
                                error:"network"
                            })
                        );
                    }

                    abort(){}
                    stop(){}
                }

                Object.defineProperty(
                    window,"SpeechRecognition",
                    {
                        value:ControlledRecognition,
                        configurable:true
                    }
                );
            }
        },
        {origin:LOCAL_ORIGIN,locale,key,voice}
    );

    const response=await page.goto("/",{
        waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(page.locator("#kg-launch-splash"))
        .toHaveCount(0,{timeout:15000});

    await expect(page.locator("html"))
        .toHaveAttribute("lang",locale);

    await page.locator(
        "[data-kg-search-open]:visible"
    ).first().click();

    const search=page.locator("#kg-global-search");

    const input=search.locator('input[type="search"]');

    await expect(input).toBeVisible();

    return {
        search,input,errors,requests,
        heading:search.locator(".kgs-status h2")
    };
}

function gate(){
    let release;

    const promise=new Promise(resolve=>{
        release=resolve;
    });

    return {promise,release};
}

for(const locale of ["ru","en"]){

    test(`Search transitions ${locale}`,
        async({page,context})=>{

        test.setTimeout(90000);

        const ui=await setupState(
            page,context,locale
        );

        const loading=gate();
        const stale=gate();
        const started=[];
        const settled=[];
        const routeErrors=[];

        const queries={
            loading:"MOVEN delayed partial result",
            stale:"MOVEN stale result",
            fresh:"MOVEN fresh result"
        };

        const routePattern=
            /https:\/\/api\.themoviedb\.org\/3\/search\/(?:movie|tv|person)\?/;

        await page.route(routePattern,async route=>{
            const url=new URL(route.request().url());
            const query=url.searchParams.get("query");

            if(!Object.values(queries).includes(query)){
                await route.fallback();
                return;
            }

            started.push({
                query,path:url.pathname
            });

            try{
                if(query===queries.loading){
                    await loading.promise;
                }

                if(query===queries.stale){
                    await stale.promise;
                }

                if(
                    query===queries.loading
                    && url.pathname==="/3/search/person"
                ){
                    await route.fulfill({
                        status:503,
                        contentType:"application/json",
                        body:JSON.stringify({
                            success:false
                        })
                    });

                    return;
                }

                const results=
                    query!==queries.stale
                    && url.pathname==="/3/search/movie"
                    ?[details("movie",locale)]
                    :[];

                await route.fulfill({
                    status:200,
                    contentType:"application/json",
                    body:JSON.stringify({
                        page:1,
                        total_pages:1,
                        total_results:results.length,
                        results
                    })
                });

            }catch(error){
                if(query!==queries.stale){
                    routeErrors.push(String(error));
                }

            }finally{
                settled.push({
                    query,path:url.pathname
                });
            }
        });

        const count=(rows,query)=>new Set(
            rows.filter(row=>row.query===query)
                .map(row=>row.path)
        ).size;

        const title=TEXT[locale].title;

        async function expectResult(){
            await expect(
                ui.search.locator(".kgs-results-heading h2")
            ).toHaveText(
                locale==="en"
                    ?"Search results"
                    :"Результаты поиска"
            );

            await expect(
                ui.search.locator(".kgs-results-heading span")
            ).toHaveText(
                locale==="en"
                    ?"Results: 1"
                    :"Найдено: 1"
            );

            const item=ui.search.locator("[data-kgs-item]");

            await expect(item).toHaveCount(1);

            await expect(item).toContainText(title);
        }

        try{
            await ui.input.fill("x");

            await expect(ui.heading)
                .toHaveText(expected(locale,KEYS.short));

            mark(
                locale,"short",
                expected(locale,KEYS.short)
            );

            await ui.input.fill(queries.loading);

            await expect.poll(
                ()=>count(started,queries.loading)
            ).toBe(3);

            await expect(ui.heading)
                .toHaveText(expected(locale,KEYS.loading));

            await expect(ui.search.locator("[data-kgs-item]"))
                .toHaveCount(0);

            mark(
                locale,"loading",
                expected(locale,KEYS.loading)
            );

            loading.release();

            await expectResult();

            expect(
                ui.requests.filter(row=>row.query==="x")
            ).toEqual([]);

            expect(routeErrors).toEqual([]);

            mark(locale,"partial-failure",title);

            await ui.input.fill(queries.stale);

            await expect.poll(
                ()=>count(started,queries.stale)
            ).toBe(3);

            await ui.input.fill(queries.fresh);

            await expectResult();

            await expect.poll(
                ()=>count(settled,queries.fresh)
            ).toBe(3);

            stale.release();

            await expect.poll(
                ()=>count(settled,queries.stale)
            ).toBe(3);

            await page.evaluate(()=>
                new Promise(resolve=>
                    requestAnimationFrame(()=>
                        requestAnimationFrame(resolve)
                    )
                )
            );

            await expect(ui.input)
                .toHaveValue(queries.fresh);

            await expectResult();

            mark(locale,"stale-response",title);

            expect(routeErrors).toEqual([]);
            expect(ui.errors).toEqual([]);

            console.log("PAGE_ERRORS:",
                JSON.stringify(ui.errors));

        }finally{
            loading.release();
            stale.release();
        }
    });

    test(`Search missing key ${locale}`,
        async({page,context})=>{

        const ui=await setupState(
            page,context,locale,{key:false}
        );

        expect(await page.evaluate(()=>!!apiKey))
            .toBe(false);

        const query="MOVEN without key";

        await ui.input.fill(query);

        await expect(ui.heading)
            .toHaveText(expected(locale,KEYS.noKey));

        expect(
            ui.requests.filter(row=>row.query===query)
        ).toEqual([]);

        await expect(ui.search.locator("[data-kgs-item]"))
            .toHaveCount(0);

        mark(
            locale,"missing-key",
            expected(locale,KEYS.noKey)
        );

        expect(ui.errors).toEqual([]);

        console.log("PAGE_ERRORS:",
            JSON.stringify(ui.errors));
    });

    test(`Search voice error ${locale}`,
        async({page,context})=>{

        const ui=await setupState(
            page,context,locale,{voice:true}
        );

        const button=ui.search.locator("[data-kgs-voice]");

        await expect(button).toBeVisible();

        await button.click();

        const voiceStatus=ui.search.locator(
            ".kgs-voice-status"
        );

        await expect(voiceStatus).toBeVisible();

        await expect(voiceStatus)
            .toHaveText(expected(locale,KEYS.voice));

        expect(await page.evaluate(
            ()=>window.__voiceStarted
        )).toBe(1);

        mark(
            locale,"voice-error",
            expected(locale,KEYS.voice)
        );

        expect(ui.errors).toEqual([]);

        console.log("PAGE_ERRORS:",
            JSON.stringify(ui.errors));
    });
}
