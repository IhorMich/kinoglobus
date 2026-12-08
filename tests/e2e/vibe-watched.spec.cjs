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

    test(`FT-04.07 Vibe ${scenario.media} watched`,async({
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

                        totalPages=1;

                        if(pageNumber===1){
                            items=entries.filter(
                                item=>item.country===cc
                            ).slice(0,1);
                        }

                    }

                    payload={
                        page:pageNumber,
                        total_pages:totalPages,
                        total_results:match
                            ?1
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


        const candidates=[entries[0],entries[6]];
        const watchedItem=candidates[0];
        const unseenItem=candidates[1];

        const normalized=id=>series?1e12+id:id;

        const watchedId=normalized(watchedItem.id);
        const unseenId=normalized(unseenItem.id);

        const failures=[];

        async function verify(label,fn){
            try{
                await fn();
                pass(label);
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
            }
        }

        const history=()=>page.evaluate(()=>{
            return {
                seen:localStorage.getItem("seen"),
                watched:localStorage.getItem("watched"),
                series:localStorage.getItem("kgSeries.watched")
            };
        });

        const isWatched=id=>page.evaluate(
            id=>window.KGIsFilmWatched(id),id
        );

        async function preferences(collections,roulette){

            await page.evaluate(({collections,roulette})=>{
                window.KGViewingPreferences.set(
                    "collections",collections
                );

                window.KGViewingPreferences.set(
                    "roulette",roulette
                );
            },{collections,roulette});

            assert.deepEqual(
                await page.evaluate(()=>[
                    window.KGViewingPreferences.get("collections"),
                    window.KGViewingPreferences.get("roulette")
                ]),
                [collections,roulette]
            );
        }

        async function visibleIds(){
            return [
                ...await ids(jewel),
                ...await ids(list)
            ].sort((a,b)=>a-b);
        }

        async function expectVisible(items){
            await expect.poll(
                visibleIds,
                {timeout:5000}
            ).toEqual(
                items.map(item=>item.id)
                    .sort((a,b)=>a-b)
            );
        }

        async function reopen(){
            await backToPalette();
            await openMood();

            await expect.poll(
                async()=>await jewel.locator(
                    "[data-vibe-film]"
                ).count(),
                {timeout:30000}
            ).toBe(1);
        }

        async function country(cc){
            await card.locator(
                `[data-vibe-country="${cc}"]`
            ).click();
        }

        const spin=card.locator("[data-vibe-spin]");
        const skip=card.locator("[data-vibe-skip]");
        const result=card.locator("[data-vibe-result]");
        const winner=result.locator("[data-selected-film]");
        const errorBox=card.locator("[data-vibe-error]");

        async function finishSpin(){

            await spin.click();

            if(await skip.isVisible()){
                await skip.click();
            }

            await expect(spin).toBeEnabled({
                timeout:20000
            });
        }

        async function expectWinner(id){

            await expect(winner).toBeVisible({
                timeout:20000
            });

            await expect(winner).toHaveAttribute(
                "data-selected-film",String(id)
            );

            await expect(skip).toBeHidden();

            console.log("VIBE_WATCHED_WINNER:",JSON.stringify({
                media,id
            }));
        }

        await root.locator(
            '[data-runtime="any"]:visible'
        ).click();

        await openMood();
        await expectCount(candidates);
        await expectVisible(candidates);

        assert.equal(await isWatched(watchedId),false);
        assert.equal(await isWatched(unseenId),false);

        // Real UI viewing action. Do not mock watched history.
        const opener=card.locator(
            `[data-vibe-film="${watchedId}"]`
        );

        await expect(opener).toHaveCount(1);

        const target=await opener.getAttribute(
            "data-detail-target"
        );

        await opener.click();

        const detailsPanel=series
            ?page.getByRole("dialog",{
                name:"Сериал",exact:true
            })
            :card.locator(
                `[id="${target}"] [data-selected-film]`
            );

        await expect(detailsPanel).toBeVisible();

        await detailsPanel.getByRole("button",{
            name:"Отметить как просмотренный",
            exact:true
        }).click();

        const sheet=page.locator(
            "#kg-viewing-note[open]"
        );

        await expect(sheet).toBeVisible();

        await sheet.locator(
            '[data-date-preset="today"]'
        ).click();

        await sheet.locator(
            'button[type="submit"]'
        ).click();

        await expect(sheet).toHaveCount(0);

        await expect.poll(
            ()=>isWatched(watchedId)
        ).toBe(true);

        assert.equal(await isWatched(unseenId),false);

        pass("Real confirmed viewing stored");

        const oppositeId=series
            ?watchedItem.id
            :1e12+watchedItem.id;

        assert.equal(await isWatched(oppositeId),false);

        pass("Movie and TV watched identities independent");

        if(series){
            await detailsPanel.getByRole("button",{
                name:"Назад",exact:true
            }).click();
        }else{
            await detailsPanel.locator(
                '[data-act="close-film"]'
            ).click();
        }

        await expect(detailsPanel).toBeHidden();

        const historyBefore=await history();

        await preferences(false,false);
        await reopen();

        await verify("Disabled collection filter shows both items",async()=>{
            await expectVisible(candidates);
        });

        await preferences(true,false);
        await reopen();

        await verify("Collection filter excludes watched item",async()=>{
            await expectVisible([unseenItem]);
            await expectJewel([unseenItem]);
        });

        await preferences(false,true);
        await reopen();

        await verify("Disabling collection filter restores watched item",async()=>{
            await expectVisible(candidates);

            assert.equal(
                await isWatched(watchedId),true
            );
        });

        // Roulette preference is independent of collection
        // preference. First country contains only watched item.
        await country(countries[0]);

        await expectVisible([watchedItem]);

        await finishSpin();

        console.log("WATCHED_ONLY_COUNTRY:",JSON.stringify({
            media,
            country:countries[0],
            winnerCount:await winner.count(),
            errorVisible:await errorBox.isVisible(),
            errorText:await errorBox.innerText()
        }));

        await verify("Roulette excludes fully watched country",async()=>{
            await expect(winner).toHaveCount(0,{
                timeout:3000
            });

            await expect(errorBox).toBeVisible();

            assert.ok(
                (await errorBox.innerText()).trim()
            );
        });

        await country(countries[1]);

        await finishSpin();

        await verify("Roulette returns only unwatched eligible item",async()=>{
            await expectWinner(unseenId);

            await expect(errorBox).toBeHidden();
        });

        await preferences(false,false);

        await reopen();
        await country(countries[0]);

        await finishSpin();

        await verify("Disabled roulette filter restores watched item",async()=>{
            await expectWinner(watchedId);
        });

        await verify("Filtering and roulette preserve confirmed history",async()=>{
            assert.deepEqual(
                await history(),historyBefore
            );

            assert.equal(
                await isWatched(watchedId),true
            );

            assert.equal(
                await isWatched(unseenId),false
            );
        });

        await backToPalette();

        await verify("No JavaScript errors",async()=>{
            assert.deepEqual(errors,[]);
        });

        assert.equal(checks+failures.length,10);

        console.log("CHECKS:",checks);
        console.log("FAILED_CHECKS:",failures.length);

        console.log(
            "PAGE_ERRORS:",JSON.stringify(errors)
        );

        console.log(
            "VIBE_WATCHED_FINDINGS:",
            JSON.stringify(failures)
        );

        console.log(
            "VIBE_WATCHED:",media,
            failures.length?"FAIL":"PASS"
        );

        assert.deepEqual(
            failures,[],
            "Vibe watched exclusion contract"
        );
    });
}
