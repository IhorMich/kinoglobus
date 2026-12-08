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

    test(`FT-04.07 Vibe ${scenario.media} repeated recovery`,async({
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

        const expectedIds=entries.map(item=>item.id)
            .sort((a,b)=>a-b);

        const outageIds=expectedIds.slice(6);
        let blockedIds=new Set(outageIds);
        let retryPhase=0;
        const phaseRequests=[];
        const phaseResponses=[];
        const healthyIds=expectedIds.slice(0,6);
        const failedDetails=[];
        const recoveredDetails=[];
        const successfulDuringOutage=[];
        const successfulDiscovery=[];

        let outage=true;

        function detailId(url){

            const path=new URL(url).pathname;
            const match=path.match(
                new RegExp("^/3/"+media+"/(\\d+)$")
            );

            if(!match)return null;

            const id=Number(match[1]);

            return expectedIds.includes(id)?id:null;
        }

        page.on("response",response=>{

            const url=new URL(response.url());

            if(url.hostname!=="api.themoviedb.org")return;

            const id=detailId(response.url());

            if(id!==null){

                if(retryPhase>0){
                    phaseResponses.push({
                        phase:retryPhase,
                        id,
                        status:response.status()
                    });
                }

                if(response.status()===503){
                    failedDetails.push(id);
                }

                if(response.status()===200){
                    if(outage){
                        successfulDuringOutage.push(id);
                    }else{
                        recoveredDetails.push(id);
                    }
                }
            }

            if(
                url.pathname==="/3/discover/"+media
                &&response.status()===200
            ){
                successfulDiscovery.push({
                    country:url.searchParams.get(
                        "with_origin_country"
                    ),
                    page:url.searchParams.get("page")
                });
            }
        });

        await context.route(
            new RegExp(
                "^https://api\\.themoviedb\\.org/3/"
                +media+"/\\d+(?:\\?|$)"
            ),
            async route=>{

                const id=detailId(
                    route.request().url()
                );

                if(retryPhase>0&&id!==null
                    &&route.request().method()==="GET"){
                    phaseRequests.push({
                        phase:retryPhase,id
                    });
                }

                if(
                    route.request().method()!=="GET"
                    ||id===null
                    ||!blockedIds.has(id)
                ){
                    await route.fallback();
                    return;
                }

                await route.fulfill({
                    status:503,
                    contentType:"application/json",
                    headers:{
                        "Access-Control-Allow-Origin":"*"
                    },
                    body:JSON.stringify({
                        success:false,
                        status_code:9,
                        status_message:"Service unavailable"
                    })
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

        const history=()=>page.evaluate(()=>{
            return {
                seen:localStorage.getItem("seen"),
                watched:localStorage.getItem("watched"),
                series:localStorage.getItem("kgSeries.watched")
            };
        });

        const historyBefore=await history();


        await page.evaluate(()=>{
            window.__vibeDetailRecoveryMarker="same-document";
        });

        const failures=[];
        async function verify(label,fn){
            try{
                await fn();
                pass(label);
                return true;
            }catch(error){

                failures.push({
                    label,
                    message:String(error.message)
                });

                console.log(
                    "CHECK_FAIL:",
                    label,
                    String(error.message)
                );

                return false;
            }
        }

        const unique=items=>[...new Set(items)]
            .sort((a,b)=>a-b);

        await root.locator(
            '[data-runtime="any"]:visible'
        ).click();

        await openMood();

        const errorBox=card.locator("[data-vibe-error]");
        const retry=card.locator("[data-vibe-retry]");
        const spin=card.locator("[data-vibe-spin]");
        const skip=card.locator("[data-vibe-skip]");
        const result=card.locator("[data-vibe-result]");
        const winner=result.locator("[data-selected-film]");


        const healthyEntries=entries.filter(
            item=>healthyIds.includes(item.id)
        );

        const available=series?entries:healthyEntries;

        await verify(
            "Exact five failures and six successful details observed",
            async()=>{

                await expect.poll(
                    ()=>unique(failedDetails),
                    {timeout:30000}
                ).toEqual(outageIds);

                await expect.poll(
                    ()=>unique(successfulDuringOutage)
                ).toEqual(healthyIds);
            }
        );

        await verify(
            "Successful catalogue entries preserved during partial outage",
            async()=>{

                await expect(
                    card.locator("[data-mv-count]")
                ).toHaveText(
                    new RegExp("^"+available.length+"\\s")
                );

                await expectJewel(available);
                await expectList(available,"rating",4);

                const visible=[
                    ...await ids(jewel),
                    ...await ids(list)
                ];

                assert.equal(
                    new Set(visible).size,
                    visible.length
                );

                assert.ok(
                    visible.every(id=>
                        available.some(item=>item.id===id)
                    )
                );
            }
        );

        await verify(
            "Partial detail failure visible to user",
            async()=>{

                await expect(errorBox).toBeVisible({
                    timeout:4000
                });

                assert.ok(
                    (await errorBox.innerText()).trim()
                );
            }
        );

        const canRetry=await verify(
            "Partial failure provides enabled retry control",
            async()=>{

                await expect(retry).toBeVisible({
                    timeout:3000
                });

                await expect(retry).toBeEnabled();
            }
        );

        console.log("PARTIAL_OUTAGE_STATE:",JSON.stringify({
            media,
            errorVisible:await errorBox.isVisible(),
            errorText:await errorBox.innerText(),
            retryVisible:await retry.isVisible(),
            count:await card.locator(
                "[data-mv-count]"
            ).innerText()
        }));

        await verify(
            "Controls remain unlocked and no unexpected winner",
            async()=>{

                await expect(spin).toBeEnabled();
                await expect(skip).toBeHidden();
                await expect(winner).toHaveCount(0);
            }
        );

        await verify(
            "Watched history preserved during partial outage",
            async()=>{

                assert.deepEqual(
                    await history(),historyBefore
                );
            }
        );

        assert.equal(canRetry,true);

        // First retry: two recover, three remain unavailable.
        outage=false;
        blockedIds=new Set(outageIds.slice(2));
        retryPhase=1;

        await retry.click();

        await expect.poll(
            ()=>phaseResponses.filter(
                r=>r.phase===1
            ).length,
            {timeout:15000}
        ).toBe(5);

        await expect(errorBox).toBeVisible();
        await expect(retry).toBeVisible();
        await expect(retry).toBeEnabled();

        assert.deepEqual(
            phaseRequests.filter(r=>r.phase===1)
                .map(r=>r.id).sort((a,b)=>a-b),
            outageIds
        );

        assert.deepEqual(
            phaseResponses.filter(
                r=>r.phase===1&&r.status===200
            ).map(r=>r.id).sort((a,b)=>a-b),
            outageIds.slice(0,2)
        );

        assert.deepEqual(
            phaseResponses.filter(
                r=>r.phase===1&&r.status===503
            ).map(r=>r.id).sort((a,b)=>a-b),
            outageIds.slice(2)
        );

        pass("First retry requests exactly five unresolved details");

        const intermediate=series?entries:entries.filter(
            item=>healthyIds.includes(item.id)
                ||outageIds.slice(0,2).includes(item.id)
        );

        await expect(
            card.locator("[data-mv-count]")
        ).toHaveText(
            new RegExp("^"+intermediate.length+"\\s")
        );

        await expectJewel(intermediate);
        await expectList(intermediate,"rating",4);

        assert.deepEqual(
            unique(recoveredDetails),
            outageIds.slice(0,2)
        );

        pass("Partial retry preserves healthy and newly recovered entries");

        await expect(errorBox).toBeVisible();
        await expect(retry).toBeEnabled();
        await expect(spin).toBeEnabled();
        await expect(skip).toBeHidden();

        assert.deepEqual(await history(),historyBefore);

        pass("Repeated outage retains retry and preserves history");

        // Second retry: only three unresolved details remain.
        blockedIds.clear();
        retryPhase=2;

        let recovered=false;

        if(canRetry){

            recovered=await verify(
                "Retry restores all five failed details",
                async()=>{

                    await retry.click();

                    await expect.poll(
                        ()=>unique(
                            recoveredDetails.filter(
                                id=>outageIds.includes(id)
                            )
                        ),
                        {timeout:15000}
                    ).toEqual(outageIds);
                }
            );

        }else{

            console.log("BLOCKED: No partial recovery control");
        }

        if(recovered){

            await verify(
                "All eleven identities restored without duplicates",
                async()=>{

                    await expectCount(entries);
                    await expectJewel(entries);
                    await expectList(entries,"rating",4);

                    await more.click();
                    await expectList(entries,"rating",8);

                    await more.click();
                    await expectList(entries,"rating",10);

                    await expect(more).toBeHidden();

                    const actual=[
                        ...await ids(jewel),
                        ...await ids(list)
                    ].sort((a,b)=>a-b);

                    assert.deepEqual(actual,expectedIds);
                }
            );

            await verify(
                "Partial error and retry control cleared",
                async()=>{

                    await expect(errorBox).toBeHidden();
                    await expect(retry).toBeHidden();
                    await expect(spin).toBeEnabled();
                }
            );

        }else{

            console.log("BLOCKED: Missing details not recovered");
        }

        assert.equal(recovered,true);

        assert.deepEqual(
            phaseRequests.filter(r=>r.phase===2)
                .map(r=>r.id).sort((a,b)=>a-b),
            outageIds.slice(2)
        );

        assert.deepEqual(
            phaseResponses.filter(
                r=>r.phase===2&&r.status===200
            ).map(r=>r.id).sort((a,b)=>a-b),
            outageIds.slice(2)
        );

        assert.equal(
            phaseResponses.filter(
                r=>r.phase===2&&r.status!==200
            ).length,
            0
        );

        pass("Second retry requests only three remaining details");

        console.log(
            "RETRY_REQUESTS:",
            JSON.stringify(phaseRequests)
        );

        console.log(
            "RETRY_RESPONSES:",
            JSON.stringify(phaseResponses)
        );

        retryPhase=0;

        await verify(
            "Same document history preserved and no JavaScript errors",
            async()=>{

                assert.equal(
                    await page.evaluate(
                        ()=>window.__vibeDetailRecoveryMarker
                    ),
                    "same-document"
                );

                assert.deepEqual(
                    await history(),historyBefore
                );

                await backToPalette();

                await expect(
                    palette.locator("[data-mood-select]")
                ).toHaveCount(series?20:17);

                assert.deepEqual(errors,[]);
            }
        );

        console.log(
            "PARTIAL_FAILED_DETAILS:",
            JSON.stringify(unique(failedDetails))
        );

        console.log(
            "PARTIAL_HEALTHY_DETAILS:",
            JSON.stringify(unique(successfulDuringOutage))
        );

        console.log(
            "PARTIAL_RECOVERED_DETAILS:",
            JSON.stringify(unique(
                recoveredDetails.filter(
                    id=>outageIds.includes(id)
                )
            ))
        );

        console.log("CHECKS:",checks);
        console.log("PAGE_ERRORS:",JSON.stringify(errors));

        console.log(
            "VIBE_REPEATED_FINDINGS:",
            JSON.stringify(failures)
        );

        console.log(
            "VIBE_REPEATED_RECOVERY:",media,
            checks===14&&!failures.length?"PASS":"FAIL"
        );

        assert.deepEqual(failures,[]);
        assert.equal(checks,14);
    });
}
