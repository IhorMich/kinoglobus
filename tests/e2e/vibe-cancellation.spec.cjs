const {test,expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const assert = require("node:assert/strict");

const scenarios = [
    {
        media:"movie",
        mood:"wine",
        route:"mood",
        countries:["FR","IT"],
        genres:[18,10749],
        durations:[60,89,90,120,121,150,149,75,100,160,50]
    },
    {
        media:"tv",
        mood:"season-case",
        route:"series-mood",
        countries:["GB","SE"],
        genres:[9648,80],
        durations:[20,30,31,60,61,90,45,25,40,65,15]
    }
];

for(const scenario of scenarios){

    test(`FT-04.07 Vibe ${scenario.media} cancellation`,async({
        page,context
    })=>{

        test.setTimeout(180000);

        const {
            media,mood,countries,genres,durations
        }=scenario;

        const series=media==="tv";

        const base=series?993200:993100;

        const errors=[];
        const discoveryRequests=[];

        let checks=0;

        function pass(label){
            checks++;
            console.log("PASS:",label);
        }

        page.on("pageerror",error=>{
            errors.push(error.message);
        });

        const ratings=[
            6.1,8.9,7.2,9.5,6.8,8.3,
            7.7,8.6,6.4,9.1,7.0
        ];

        const entries=durations.map((runtime,i)=>({
            id:base+i+1,
            title:`Vibe fixture ${media} ${i+1}`,
            country:countries[i<6?0:1],
            year:2010+i,
            runtime,
            rating:ratings[i],
            popularity:100+i*11,
            votes:500+i*100
        }));

        const byId=new Map(
            entries.map(item=>[item.id,item])
        );

        function snapshot(item){

            const date=`${item.year}-06-15`;

            return {
                id:item.id,
                adult:false,
                media_type:media,
                title:item.title,
                name:item.title,
                original_title:item.title,
                original_name:item.title,
                original_language:"en",
                release_date:date,
                first_air_date:date,
                origin_country:[item.country],
                genre_ids:genres,
                overview:"Controlled Vibe fixture",
                poster_path:"/fixture-vibe.jpg",
                backdrop_path:"/fixture-vibe.jpg",
                popularity:item.popularity,
                vote_average:item.rating,
                vote_count:item.votes
            };
        }

        function details(item){

            return {
                ...snapshot(item),
                runtime:item.runtime,
                episode_run_time:[item.runtime],
                last_episode_to_air:{
                    id:item.id+100000,
                    runtime:item.runtime
                },
                number_of_seasons:1,
                number_of_episodes:8,
                production_countries:[{
                    iso_3166_1:item.country,
                    name:item.country
                }],
                production_companies:[],
                spoken_languages:[],
                genres:genres.map(id=>({
                    id,name:"Test genre"
                })),
                credits:{
                    cast:[],
                    crew:[]
                },
                aggregate_credits:{
                    cast:[],
                    crew:[]
                },
                created_by:[],
                videos:{results:[]},
                release_dates:{results:[]},
                content_ratings:{results:[]},
                external_ids:{},
                "watch/providers":{results:{}}
            };
        }

        await installHttpMock(context);

        await context.addInitScript(origin=>{
            if(location.origin!==origin)return;

            localStorage.setItem(
                "tmdbKey",
                JSON.stringify("moven-test-key")
            );

            localStorage.setItem("seen","[]");

            localStorage.setItem(
                "kgHideWatchedCollections","false"
            );

            localStorage.setItem(
                "kgHideWatchedRoulette","false"
            );
        },LOCAL_ORIGIN);

        await context.route(
            "https://api.themoviedb.org/3/**",
            async route=>{

                const request=route.request();
                const url=new URL(request.url());

                const headers={
                    "access-control-allow-origin":LOCAL_ORIGIN,
                    "access-control-allow-methods":"GET, OPTIONS",
                    "access-control-allow-headers":"*"
                };

                const isDiscover=
                    /^\/3\/discover\/(movie|tv)$/
                        .test(url.pathname);

                const detailMatch=url.pathname.match(
                    /^\/3\/(movie|tv)\/(\d+)(\/.*)?$/
                );

                const item=detailMatch
                    ?byId.get(Number(detailMatch[2]))
                    :null;

                if(!isDiscover&&!item){
                    await route.fallback();
                    return;
                }

                if(request.method()==="OPTIONS"){
                    await route.fulfill({
                        status:204,
                        headers
                    });
                    return;
                }

                let payload;

                if(isDiscover){

                    const cc=url.searchParams.get(
                        "with_origin_country"
                    );

                    const pageNumber=Number(
                        url.searchParams.get("page")||1
                    );

                    const actualGenres=(
                        url.searchParams.get("with_genres")||""
                    ).split("|").sort();

                    const match=(
                        url.pathname===`/3/discover/${media}`
                        && countries.includes(cc)
                        && JSON.stringify(actualGenres)
                            ===JSON.stringify(
                                genres.map(String).sort()
                            )
                    );

                    let items=[];
                    let totalPages=1;

                    if(match){

                        discoveryRequests.push({
                            country:cc,
                            page:pageNumber
                        });

                        if(cc===countries[0]){

                            totalPages=2;

                            if(pageNumber===1){
                                items=entries.slice(0,5);
                            }else if(pageNumber===2){
                                items=[
                                    entries[2],
                                    entries[5]
                                ];
                            }

                        }else if(pageNumber===1){

                            items=entries.slice(6);

                        }
                    }

                    payload={
                        page:pageNumber,
                        total_pages:totalPages,
                        total_results:match
                            ?(cc===countries[0]?7:5)
                            :0,
                        results:items.map(snapshot)
                    };

                }else if(detailMatch[3]){

                    payload={
                        id:item.id,
                        results:[],
                        cast:[],
                        crew:[]
                    };

                }else{

                    payload=details(item);

                }

                await route.fulfill({
                    status:200,
                    headers,
                    json:payload
                });
            }
        );

        const response=await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        assert.ok(response?.ok());

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:30000});

        if(series){
            await page.locator(
                '[data-media-view="series"]:visible'
            ).first().click();
        }

        await page.locator(
            '[data-view="collections"]:visible'
        ).first().click();

        await page.locator(
            `[data-collection-route="${scenario.route}"]:visible`
        ).click();

        const root=page.locator("#view-mood");
        const palette=root.locator("#mood-cards");

        const card=root.locator(
            `[data-vibe-card="${mood}"]`
        );

        const list=card.locator("[data-vibe-films]");
        const jewel=card.locator("[data-vibe-jewel]");
        const more=card.locator("[data-vibe-more]");

        function best(items){
            return [...items].sort(
                (a,b)=>b.rating-a.rating
            )[0];
        }

        function ordered(items,mode="rating"){

            const winner=best(items);

            const key={
                rating:"rating",
                pop:"popularity",
                new:"year"
            }[mode];

            return items.filter(
                item=>item.id!==winner.id
            ).sort(
                (a,b)=>b[key]-a[key]
            );
        }

        async function ids(locator){

            return locator.locator(
                "[data-vibe-film]"
            ).evaluateAll(nodes=>
                nodes.map(node=>
                    Number(node.dataset.vibeFilm)%1e12
                )
            );
        }

        async function expectList(items,mode,count){

            await expect.poll(
                ()=>ids(list)
            ).toEqual(
                ordered(items,mode)
                    .slice(0,count)
                    .map(item=>item.id)
            );
        }

        async function expectJewel(items){

            await expect.poll(
                ()=>ids(jewel)
            ).toEqual(
                items.length?[best(items).id]:[]
            );
        }

        async function expectCount(items){

            await expect(
                card.locator("[data-mv-count]")
            ).toHaveText(
                new RegExp("^"+items.length+"\\s"),
                {timeout:30000}
            );

            const average=items.length
                ?(
                    items.reduce(
                        (sum,item)=>sum+item.rating,0
                    )/items.length
                ).toFixed(1).replace(".", ",")
                :"—";

            await expect(
                card.locator("[data-mv-avg]")
            ).toHaveText(average);

            await expect(
                card.locator("[data-vibe-error]")
            ).toBeHidden();
        }

        async function openMood(){

            await palette.locator(
                `[data-mood-id="${mood}"]`
            ).click();

            await expect(card).toBeVisible();
        }

        async function backToPalette(){

            await card.locator(
                "[data-vibe-all]"
            ).click();

            await expect(card).toHaveCount(0);
            await expect(palette).toBeVisible();
        }


        await page.emulateMedia({
            reducedMotion:"reduce"
        });

        await root.locator(
            '[data-runtime="any"]:visible'
        ).click();

        const snapshotHistory=()=>page.evaluate(()=>({
            seen:localStorage.getItem("seen"),
            watched:localStorage.getItem("watched"),
            series:localStorage.getItem("kgSeries.watched")
        }));

        const historyBefore=await snapshotHistory();

        await page.evaluate(()=>{
            window.__vibeCancellationMarker="same-document";
        });

        // Warm up the accepted catalogue fixture.
        // The cancellation scenarios start after normal loading.
        await openMood();
        await expectCount(entries);
        await backToPalette();

        let armedGate=null;
        let alternateMode=false;

        const gates=[];
        const evidence=[];
        const expectedIds=entries.map(e=>e.id);

        const cors={
            "Access-Control-Allow-Origin":"*",
            "Content-Type":"application/json"
        };

        function arm(label,status){
            let release;

            const promise=new Promise(resolve=>{
                release=resolve;
            });

            const gate={
                label,
                status,
                promise,
                release,
                request:null
            };

            gates.push(gate);
            armedGate=gate;

            return gate;
        }

        function isVibeQuery(url){
            const q=url.searchParams;

            return (
                q.get("vote_count.gte")==="30"
                &&q.get("vote_average.gte")==="5.5"
                &&q.get("sort_by")==="popularity.desc"
            );
        }

        const genreKey=value=>String(value||"")
            .split(/[|,]/)
            .filter(Boolean)
            .sort()
            .join(",");

        await context.route(
            new RegExp(
                "^https://api\\.themoviedb\\.org/3/discover/"
                +media+"(?:\\?|$)"
            ),
            async route=>{

                const request=route.request();
                const url=new URL(request.url());
                const q=url.searchParams;

                if(request.method()!=="GET"
                    ||!isVibeQuery(url)){
                    await route.fallback();
                    return;
                }

                if(armedGate
                    &&q.get("with_origin_country")===countries[0]
                    &&q.get("page")==="1"
                    &&genreKey(q.get("with_genres"))
                        ===genreKey(scenario.genres.join("|"))){

                    const gate=armedGate;
                    armedGate=null;
                    gate.request=request;

                    // The response is released only by the test.
                    await gate.promise;

                    if(gate.status===503){
                        await route.fulfill({
                            status:503,
                            headers:cors,
                            json:{
                                success:false,
                                status_code:9,
                                status_message:"Service unavailable"
                            }
                        });
                    }else{
                        await route.fallback();
                    }

                    return;
                }

                // An independent empty catalogue for the new mood.
                if(alternateMode){
                    await route.fulfill({
                        status:200,
                        headers:cors,
                        json:{
                            page:Number(q.get("page")||1),
                            results:[],
                            total_pages:1,
                            total_results:0
                        }
                    });

                    return;
                }

                await route.fallback();
            }
        );

        // Preserve exact keyword resolution for alternate moods.
        await context.route(
            /^https:\/\/api\.themoviedb\.org\/3\/search\/keyword(?:\?|$)/,
            async route=>{

                if(!alternateMode
                    ||route.request().method()!=="GET"){
                    await route.fallback();
                    return;
                }

                const q=new URL(route.request().url())
                    .searchParams.get("query")||"";

                let id=880000;

                for(const char of q){
                    id=880000+(
                        (id*31+char.charCodeAt(0))%100000
                    );
                }

                await route.fulfill({
                    status:200,
                    headers:cors,
                    json:{
                        page:1,
                        total_pages:1,
                        total_results:1,
                        results:[{id,name:q}]
                    }
                });
            }
        );

        const loadingText=/Загружаем (фильмы|сериалы)/;
        const emptyText=/Нет (фильмов|сериалов) для выбранного настроения/;

        async function waitForGate(gate){
            await expect.poll(
                ()=>Boolean(gate.request),
                {timeout:15000}
            ).toBe(true);
        }

        async function deliver(gate){

            assert.ok(gate.request);

            const pendingResponse=page.waitForResponse(
                response=>response.request()===gate.request,
                {timeout:15000}
            );

            gate.release();

            const response=await pendingResponse;

            assert.equal(response.status(),gate.status);
            assert.equal(await response.finished(),null);

            const payload=await response.json();

            const record={
                label:gate.label,
                status:response.status(),
                country:new URL(response.url())
                    .searchParams.get("with_origin_country"),
                ids:(payload.results||[]).map(item=>item.id)
            };

            evidence.push(record);

            console.log(
                "LATE_RESPONSE:",
                JSON.stringify(record)
            );

            // Observe the DOM after the actual response completes.
            await page.waitForTimeout(500);

            return record;
        }

        try{

            // Scenario A: close while discovery is still pending.
            const closing=arm("close",503);

            await openMood();
            await waitForGate(closing);

            await expect(list).toContainText(loadingText);

            pass("Closing scenario holds a real discovery request");

            const spin=card.locator("[data-vibe-spin]");

            await spin.click();

            await expect(
                card.locator("[data-vibe-error]")
            ).toContainText(
                "Подборка загружается"
            );

            pass("Roulette is queued while catalogue loads");

            await backToPalette();

            await expect(
                root.locator("#mood-vibe-root")
            ).toHaveCount(0);

            await expect(palette).toBeVisible();

            pass("User closes Vibe before delayed response");

            const lateFailure=await deliver(closing);

            assert.equal(lateFailure.status,503);

            pass("Delayed HTTP 503 delivered after closing");

            await expect(
                root.locator("#mood-vibe-root")
            ).toHaveCount(0);

            await expect(palette).toBeVisible();

            await expect(
                palette.locator("[data-mood-select]")
            ).toHaveCount(series?20:17);

            await expect(
                root.locator(
                    "[data-mood-result] [data-selected-film]"
                )
            ).toHaveCount(0);

            assert.deepEqual(
                await snapshotHistory(),historyBefore
            );

            pass("Closed Vibe stays closed without queued roulette");

            // Scenario B: replace the old mood while loading.
            const switching=arm("switch",200);

            await openMood();
            await waitForGate(switching);

            await expect(list).toContainText(loadingText);

            pass("Switching scenario holds original discovery request");

            const other=card.locator(
                "[data-vibe-goto]:visible"
            ).first();

            const nextMood=await other.getAttribute(
                "data-vibe-goto"
            );

            assert.ok(nextMood);
            assert.notEqual(nextMood,mood);

            alternateMode=true;

            await other.click();

            const nextCard=root.locator(
                `[data-vibe-card="${nextMood}"]`
            );

            const nextList=nextCard.locator(
                "[data-vibe-films]"
            );

            await expect(nextCard).toBeVisible();
            await expect(card).toHaveCount(0);

            await expect(nextList).toContainText(
                emptyText,{timeout:15000}
            );

            await expect(
                nextCard.locator("[data-mv-count]")
            ).toHaveText(/^0\s/);

            await expect(
                nextCard.locator("[data-vibe-error]")
            ).toBeHidden();

            pass("New mood finishes independently of held old request");

            const oldSuccess=await deliver(switching);

            assert.equal(oldSuccess.status,200);
            assert.ok(oldSuccess.ids.length>0);

            assert.ok(oldSuccess.ids.every(
                id=>expectedIds.includes(id)
            ));

            pass("Delayed HTTP 200 contains original catalogue identities");

            await expect(nextCard).toBeVisible();
            await expect(card).toHaveCount(0);

            await expect(nextList).toContainText(emptyText);

            await expect(
                nextCard.locator("[data-mv-count]")
            ).toHaveText(/^0\s/);

            await expect(
                nextCard.locator("[data-vibe-film]")
            ).toHaveCount(0);

            await expect(
                nextCard.locator("[data-vibe-error]")
            ).toBeHidden();

            await expect(
                nextCard.locator("[data-vibe-retry]")
            ).toBeHidden();

            await expect(
                nextCard.locator("[data-vibe-spin]")
            ).toBeEnabled();

            await expect(
                nextCard.locator("[data-vibe-skip]")
            ).toBeHidden();

            await expect(
                nextCard.locator(
                    "[data-vibe-result] [data-selected-film]"
                )
            ).toHaveCount(0);

            console.log("ALTERNATE_MOOD:",nextMood);

            pass("Late old response cannot contaminate the new mood");

            alternateMode=false;

            await nextCard.locator("[data-vibe-all]").click();

            await expect(palette).toBeVisible();

            await openMood();
            await expectCount(entries);
            await expectJewel(entries);
            await expectList(entries,"rating",4);

            await backToPalette();

            assert.equal(
                await page.evaluate(
                    ()=>window.__vibeCancellationMarker
                ),
                "same-document"
            );

            assert.deepEqual(
                await snapshotHistory(),historyBefore
            );

            assert.deepEqual(errors,[]);

            pass("Original catalogue reopens with history intact and no JS errors");

            console.log(
                "CANCELLATION_EVIDENCE:",
                JSON.stringify(evidence)
            );

            console.log("CHECKS:",checks);
            console.log("PAGE_ERRORS:",JSON.stringify(errors));

            console.log(
                "VIBE_CANCELLATION:",media,"PASS"
            );

            assert.equal(checks,10);

        }finally{
            alternateMode=false;
            armedGate=null;

            // Never leave an intercepted request blocked
            // if a test assertion fails.
            for(const gate of gates)gate.release();
        }
    });
}
