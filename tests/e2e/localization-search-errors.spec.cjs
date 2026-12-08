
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



const NETWORK_RU="Не удалось подключиться к TMDB. Проверьте соединение и повторите поиск.";
const NETWORK_EN="Could not connect to TMDB. Check your connection and try searching again.";
const CASES=[
    {name:"unauthorized",status:401},
    {name:"rate-limit",status:429},
    {name:"unavailable",status:503},
    {name:"network-abort",status:0},
    {name:"empty",status:200},
    {name:"recovered",status:200}
];

for(const locale of ["ru","en"]){
    test(`Search system states ${locale}`,
        async({page,context})=>{

        test.setTimeout(90000);

        const base=createCatalogHttpMock();
        const errors=[];
        const completed=[];
        const observations=[];

        page.on("pageerror",
            error=>errors.push(error.message)
        );

        await installHttpMock(context,{
            mock:{
                async dispatch(input){
                    const url=new URL(input.url);

                    if(url.pathname===`/3/movie/${ID}`){
                        return reply(details("movie",locale));
                    }

                    if([
                        `/3/movie/${ID}/videos`,
                        `/3/movie/${ID}/similar`,
                        `/3/movie/${ID}/recommendations`
                    ].includes(url.pathname)){
                        return reply({results:[]});
                    }

                    return base.dispatch(input);
                }
            }
        });

        const queryFor=cfg=>
            "MOVEN system audit "+cfg.name;

        const resolveCase=url=>
            CASES.find(cfg=>
                url.searchParams.get("query")===queryFor(cfg)
            );

        function observe(request,failed){
            const url=new URL(request.url());
            const cfg=resolveCase(url);

            if(!cfg)return;

            if(!/^\/3\/search\/(movie|tv|person)$/
                .test(url.pathname))return;

            completed.push({
                name:cfg.name,
                endpoint:url.pathname,
                language:url.searchParams.get("language"),
                failed
            });
        }

        page.on("requestfinished",
            request=>observe(request,false)
        );

        page.on("requestfailed",
            request=>observe(request,true)
        );

        await page.route(
            /https:\/\/api\.themoviedb\.org\/3\/search\/(?:movie|tv|person)\?/,
            async route=>{
                const url=new URL(route.request().url());
                const cfg=resolveCase(url);

                if(!cfg){
                    await route.fallback();
                    return;
                }

                if(cfg.status===0){
                    await route.abort("failed");
                    return;
                }

                if(cfg.status!==200){
                    await route.fulfill({
                        status:cfg.status,
                        contentType:"application/json",
                        body:JSON.stringify({
                            success:false,
                            status_message:"Controlled TMDB failure"
                        })
                    });
                    return;
                }

                const results=
                    cfg.name==="recovered"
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
            }
        );

        await page.addInitScript(
            ({origin,locale})=>{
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
                    "tmdbKey",
                    JSON.stringify("moven-test-key")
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

        await page.locator(
            "[data-kg-search-open]:visible"
        ).first().click();

        const search=page.locator("#kg-global-search");
        const input=search.locator('input[type="search"]');

        await expect(input).toBeVisible();

        for(const cfg of CASES){
            const query=queryFor(cfg);

            await input.fill(query);

            await expect.poll(
                ()=>new Set(
                    completed.filter(
                        row=>row.name===cfg.name
                    ).map(row=>row.endpoint)
                ).size,
                {timeout:15000}
            ).toBe(3);

            const headings={
                ru:{
                    unauthorized:"Ключ TMDB не принят. Проверьте его в настройках.",
                    "rate-limit":"Ошибка TMDB (429).",
                    unavailable:"Ошибка TMDB (503).",
                    "network-abort":NETWORK_RU,
                    empty:"Ничего не нашлось",
                    recovered:"Результаты поиска"
                },
                en:{
                    unauthorized:"TMDB rejected your key. Check it in Settings.",
                    "rate-limit":"TMDB error (429).",
                    unavailable:"TMDB error (503).",
                    "network-abort":NETWORK_EN,
                    empty:"No results found",
                    recovered:"Search results"
                }
            };

            const heading=search.locator(
                ".kgs-status h2, .kgs-results-heading h2"
            );

            await expect(heading).toBeVisible();

            await expect(heading).toHaveText(
                headings[locale][cfg.name],
                {timeout:15000}
            );

            if(cfg.name==="empty"){
                await expect(
                    search.locator(".kgs-status p")
                ).toHaveText(
                    locale==="en"
                    ?"Try a different or shorter search."
                    :"Попробуйте изменить или сократить запрос."
                );
            }

            if(cfg.name==="recovered"){
                await expect(
                    search.locator(".kgs-results-heading span")
                ).toHaveText(
                    locale==="en"?"Results: 1":"Найдено: 1"
                );
            }

            if(cfg.name==="network-abort"){
                await expect(heading)
                    .not.toContainText("Failed to fetch");
            }

            expect(
                completed.filter(
                    row=>row.name===cfg.name
                ).every(row=>
                    row.language===(locale==="en"
                        ?"en-US":"ru-RU")
                )
            ).toBe(true);

            console.log("SEARCH_MESSAGE_PASS:",
                JSON.stringify({
                    locale,
                    case:cfg.name,
                    heading:headings[locale][cfg.name]
                })
            );

            const state=await search.evaluate(root=>{
                const visible=node=>
                    node.getClientRects().length>0
                    && getComputedStyle(node).visibility!=="hidden";

                return {
                    text:root.innerText,
                    statuses:[...root.querySelectorAll(
                        '[role="status"],[role="alert"],[aria-live]'
                    )].filter(visible).map(node=>({
                        text:node.innerText,
                        role:node.getAttribute("role"),
                        live:node.getAttribute("aria-live")
                    })),
                    controls:[...root.querySelectorAll(
                        "button"
                    )].filter(visible).map(node=>({
                        text:node.innerText,
                        label:node.getAttribute("aria-label"),
                        title:node.getAttribute("title"),
                        disabled:node.disabled
                    })),
                    busy:root.getAttribute("aria-busy"),
                    results:root.querySelectorAll(
                        "[data-kgs-item]"
                    ).length
                };
            });

            const record={
                locale,
                case:cfg.name,
                status:cfg.status,
                ...state,
                requests:completed.filter(
                    row=>row.name===cfg.name
                )
            };

            observations.push(record);

            console.log("SEARCH_STATE:",
                JSON.stringify(record));

            await test.info().attach(
                cfg.name+"-state",
                {
                    body:JSON.stringify(record,null,2),
                    contentType:"application/json"
                }
            );

            await expect(input).toHaveValue(query);

            if(cfg.name!=="recovered"){
                await expect(
                    search.locator("[data-kgs-item]")
                ).toHaveCount(0);
            }

            expect(
                record.requests.every(row=>
                    row.failed===(cfg.status===0)
                )
            ).toBe(true);
        }

        const title=TEXT[locale].title;

        const label=locale==="en"
            ?"Open film: "+title
            :"Открыть фильм "+title;

        const opener=search.locator("[data-kgs-item]")
            .and(search.getByRole("button",{
                name:label,exact:true
            }));

        await expect(opener).toHaveCount(1);

        await opener.click();

        const card=page.locator(
            `dialog.kg-film-dialog[open] [data-selected-film="${ID}"]`
        );

        await expect(card).toBeVisible();

        await expect(
            card.locator("[data-kg-film-title]")
        ).toHaveText(title);

        await expect(page.locator("html"))
            .toHaveAttribute("lang",locale);

        expect(errors).toEqual([]);

        expect(observations).toHaveLength(6);

        console.log("PASS: Search recovers after failures");
        console.log("SEARCH_STATES_OBSERVED:",observations.length);
        console.log("PAGE_ERRORS:",JSON.stringify(errors));
    });
}
