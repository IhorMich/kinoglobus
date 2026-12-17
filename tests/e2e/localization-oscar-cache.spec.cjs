
"use strict";

const {test,expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const contracts={
    "ru-RU":{
        title:"Это случилось однажды ночью",
        overview:"Контрольное русское описание.",
        poster:"/ft090416-oscar-ru.jpg",
        person:"Пон Чжун Хо",
        profile:"/ft090416-person-ru.jpg",
        key:"kgoDesignCache3"
    },
    "en-US":{
        title:"It Happened One Night",
        overview:"Controlled English synopsis.",
        poster:"/ft090416-oscar-en.jpg",
        person:"Bong Joon Ho",
        profile:"/ft090416-person-en.jpg",
        key:"kgoDesignCache3:en-US"
    }
};

test("Oscar search and independent language cache",
    async ({page,context})=>{

    test.setTimeout(180000);

    const errors=[];
    const requests=[];

    // Navigating while the catalogue is hydrating can abort unrelated detail
    // fetches in WebKit. Track them without filtering any page errors.
    const detailsInFlight = new Set();
    let lastDetailActivity = 0;
    page.on("request", request => {
        const url = new URL(request.url());
        if (url.hostname === "api.themoviedb.org" &&
            /^\/3\/(movie|tv)\/\d+$/.test(url.pathname)) {
            lastDetailActivity = Date.now();
            detailsInFlight.add(request);
        }
    });
    const finished = request => {
        if (detailsInFlight.delete(request)) lastDetailActivity = Date.now();
    };
    page.on("requestfinished", finished);
    page.on("requestfailed", finished);

    page.on("pageerror",error=>
        errors.push(error.message)
    );

    await installHttpMock(context);

    await page.emulateMedia({
        reducedMotion:"reduce"
    });

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route=>{

        const url=new URL(route.request().url());

        const query=url.searchParams.get("query")||"";

        const movie=
            url.pathname==="/3/search/movie"
            && query==="It Happened One Night";

        const person=
            url.pathname==="/3/search/person"
            && query==="Bong Joon Ho";

        if(!movie&&!person)return route.fallback();

        const language=url.searchParams.get("language");

        const observed={
            type:movie?"movie":"person",
            query,language
        };

        requests.push(observed);

        console.log(
            "OSCAR_FIXTURE_REQUEST:",
            JSON.stringify(observed)
        );

        const item=contracts[language];

        if(!item){
            return route.fulfill({
                status:400,
                contentType:"application/json",
                body:JSON.stringify({
                    error:"Unexpected language"
                })
            });
        }

        const result=movie?{
            id:3078,
            adult:false,
            title:item.title,
            original_title:"It Happened One Night",
            original_language:"en",
            overview:item.overview,
            poster_path:item.poster,
            backdrop_path:null,
            release_date:"1934-02-22",
            vote_average:8.5,
            vote_count:1000,
            genre_ids:[18],
            origin_country:["US"]
        }:{
            id:21684,
            adult:false,
            media_type:"person",
            known_for_department:"Directing",
            known_for:[],
            name:item.person,
            profile_path:item.profile
        };

        console.log(
            "OSCAR_FIXTURE_RESPONSE:",
            JSON.stringify({
                type:movie?"movie":"person",
                language,result
            })
        );

        await route.fulfill({
            status:200,
            contentType:"application/json",
            headers:{
                "access-control-allow-origin":"*"
            },
            body:JSON.stringify({
                page:1,
                total_pages:1,
                total_results:1,
                results:[result]
            })
        });
    });

    await page.addInitScript(origin=>{
        if(location.origin!==origin)return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.setItem(
            "kgGlobeQuality","economy"
        );

        // Initialize this test only once.
        if(!sessionStorage.getItem("ft090416-ready")){
            localStorage.setItem(
                "kgInterfaceLanguage",
                JSON.stringify("ru")
            );

            localStorage.setItem(
                "kgFilmLanguage",
                JSON.stringify("auto")
            );

            localStorage.removeItem("kgoDesignCache3");
            localStorage.removeItem("kgoDesignCache3:en-US");

            sessionStorage.setItem(
                "ft090416-ready","1"
            );
        }
    },LOCAL_ORIGIN);

    async function openOscar(locale,film){
        const response=await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(page.locator("#kg-launch-splash"))
            .toHaveCount(0,{timeout:15000});

        await expect(page.locator("html"))
            .toHaveAttribute("lang",locale);

        const effective=film==="auto"?locale:film;

        await expect.poll(()=>
            page.evaluate(()=>filmLanguage)
        ).toBe(effective);

        await page.locator(
            '[data-view="collections"]:visible'
        ).first().click();

        await expect(page.locator("#view-collections"))
            .toBeVisible();

        await page.locator(
            '[data-collection-route="oscar"]:visible'
        ).click();

        const oscar=page.locator("#view-oscar");

        await expect(oscar).toBeVisible();

        await expect(oscar.locator(
            '[data-kgo-poster="night"]'
        ).first()).toBeVisible();

        await expect(oscar.locator(
            '[data-kgo-person="bong"]'
        ).first()).toBeVisible();

        const safetyEvidence=await page.evaluate(()=>{
            const partial={
                id:21684,
                name:"Bong Joon Ho",
                profile_path:"/fixture-person.jpg"
            };

            const explicit={
                ...partial,
                adult:false,
                media_type:"person",
                known_for_department:"Directing",
                known_for:[]
            };

            return {
                partialAllowed:movieCatalog.allows(partial),
                completeAllowed:movieCatalog.allows(explicit),
                adultAllowed:movieCatalog.allows({
                    ...explicit,adult:true
                })
            };
        });

        console.log(
            "OSCAR_PERSON_SAFETY_EVIDENCE:",
            JSON.stringify(safetyEvidence)
        );

        console.log("OSCAR_SCREEN_READY:",locale,film);

        return oscar;
    }

    async function setLocale(locale,film){
        // Hydration sends requests in batches. A momentary empty set between
        // batches is not sufficient to navigate away from the previous language.
        await expect.poll(() => detailsInFlight.size === 0 &&
            Date.now() - lastDetailActivity >= 750, {timeout: 15000}).toBe(true);
        await page.evaluate(({locale,film})=>{
            localStorage.setItem(
                "kgInterfaceLanguage",
                JSON.stringify(locale)
            );

            localStorage.setItem(
                "kgFilmLanguage",
                JSON.stringify(film)
            );
        },{locale,film});
    }

    async function checkCache(oscar,language){
        const expected=contracts[language];

        await expect.poll(async()=>
            page.evaluate(key=>{
                const disk=JSON.parse(
                    localStorage.getItem(key)||"{}"
                );

                return {
                    film:disk.fnight||null,
                    person:disk.pbong||null
                };
            },expected.key),
            {timeout:20000}
        ).toMatchObject({
            film:{
                id:3078,
                title:expected.title,
                overview:expected.overview,
                poster_path:expected.poster
            },
            person:{
                id:21684,
                name:expected.person,
                profile_path:expected.profile
            }
        });

        await expect(oscar.locator(
            '[data-kgo-poster="night"] img'
            + `[src$="${expected.poster}"]`
        ).first()).toBeVisible();

        await expect(oscar.locator(
            '[data-kgo-person="bong"] img'
            + `[src$="${expected.profile}"]`
        ).first()).toBeVisible();

        await expect(oscar.locator(
            '[data-kgo-person-card]'
        ).filter({
            has:page.locator('[data-kgo-person="bong"]')
        })).toHaveAttribute(
            "data-kg-person-name",expected.person
        );

        console.log("PASS: Localized cache and hydrated images",language);
    }

    try {
    let oscar=await openOscar("ru","auto");

    await checkCache(oscar,"ru-RU");

    expect(requests.some(item=>
        item.type==="movie"&&item.language==="ru-RU"
    )).toBe(true);

    expect(requests.some(item=>
        item.type==="person"&&item.language==="ru-RU"
    )).toBe(true);

    expect(requests.every(item=>
        item.language==="ru-RU"
    )).toBe(true);

    const russianCache=await page.evaluate(()=>
        JSON.parse(localStorage.getItem("kgoDesignCache3"))
    );

    console.log("PASS: Initial Russian cache");

    let offset=requests.length;

    await setLocale("en","auto");

    oscar=await openOscar("en","auto");

    await checkCache(oscar,"en-US");

    const englishRequests=requests.slice(offset);

    expect(englishRequests.some(item=>
        item.type==="movie"
    )).toBe(true);

    expect(englishRequests.some(item=>
        item.type==="person"
    )).toBe(true);

    expect(englishRequests.every(item=>
        item.language==="en-US"
    )).toBe(true);

    const englishCache=await page.evaluate(()=>
        JSON.parse(
            localStorage.getItem("kgoDesignCache3:en-US")
        )
    );

    const preservedRussian=await page.evaluate(()=>
        JSON.parse(localStorage.getItem("kgoDesignCache3"))
    );

    expect(preservedRussian.fnight)
        .toEqual(russianCache.fnight);

    expect(preservedRussian.pbong)
        .toEqual(russianCache.pbong);

    console.log("PASS: English cache isolated from Russian cache");

    offset=requests.length;

    await setLocale("en","ru");

    oscar=await openOscar("en","ru");

    await checkCache(oscar,"ru-RU");

    expect(requests.slice(offset)).toEqual([]);

    console.log("PASS: English interface reuses Russian media cache");

    offset=requests.length;

    await setLocale("en","auto");

    oscar=await openOscar("en","auto");

    await checkCache(oscar,"en-US");

    expect(requests.slice(offset)).toEqual([]);

    const restoredEnglish=await page.evaluate(()=>
        JSON.parse(
            localStorage.getItem("kgoDesignCache3:en-US")
        )
    );

    expect(restoredEnglish.fnight)
        .toEqual(englishCache.fnight);

    expect(restoredEnglish.pbong)
        .toEqual(englishCache.pbong);

    console.log("PASS: English cache reused after switching languages");

    console.log("OSCAR_LANGUAGE_REQUESTS:",
                JSON.stringify(requests));

    expect(errors).toEqual([]);

    console.log("PASS: No JavaScript page errors");

    } finally {
        console.log(
            "OSCAR_INTERCEPTED_REQUESTS_FINAL:",
            JSON.stringify(requests)
        );

        console.log(
            "OSCAR_PAGE_ERRORS_FINAL:",
            JSON.stringify(errors)
        );

        if (!page.isClosed()) {
            try {
                const evidence=await page.evaluate(()=>{
                    const keys=[
                        "kgoDesignCache3",
                        "kgoDesignCache3:en-US"
                    ];

                    return {
                        interfaceLanguage,
                        filmLanguage,
                        filmLocale,
                        caches:keys.map(key=>{
                            const disk=JSON.parse(
                                localStorage.getItem(key)||"{}"
                            )||{};

                            return {
                                key,
                                entries:Object.keys(disk),
                                film:disk.fnight||null,
                                person:disk.pbong||null
                            };
                        }),
                        filmCards:document.querySelectorAll(
                            '[data-kgo-poster="night"]'
                        ).length,
                        personCards:document.querySelectorAll(
                            '[data-kgo-person="bong"]'
                        ).length
                    };
                });

                console.log(
                    "OSCAR_CACHE_FINAL_EVIDENCE:",
                    JSON.stringify(evidence)
                );

                await test.info().attach("oscar-cache-evidence",{
                    body:JSON.stringify(evidence,null,2),
                    contentType:"application/json"
                });

            } catch (error) {
                console.log(
                    "OSCAR_DIAGNOSTIC_ERROR:",
                    error.message
                );
            }
        }
    }
});
