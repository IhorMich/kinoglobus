const {test,expect} =
    require("../helpers/playwright-fixture.cjs");
const {prepareReelClock, spinAndSkip} = require("../helpers/reel-controls.cjs");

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

for(const scenario of scenarios.flatMap(
    item=>["35mm","projection","cassette"].map(
        reelMode=>({...item,reelMode})
    )
)){

    test(`FT-04.07 Vibe ${scenario.media} reel ${scenario.reelMode}`,async({
        page,context
    })=>{

        test.setTimeout(180000);

        await page.emulateMedia({
            reducedMotion:"no-preference"
        });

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

            localStorage.setItem("kgGlobeQuality", "economy");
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

        await page.addInitScript(({origin,mode})=>{
            if(location.origin!==origin)return;
            localStorage.setItem("reelStyle",JSON.stringify(mode));
        },{origin:LOCAL_ORIGIN,mode:scenario.reelMode});

        await prepareReelClock(page);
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


        await root.locator(
            '[data-runtime="any"]:visible'
        ).click();

        await openMood();
        await expectCount(entries);

        pass("Correct populated mood opened");

        const mode=scenario.reelMode;

        const readMode=()=>page.evaluate(()=>{
            const reel=window.KGCinemaReel;

            return {
                saved:JSON.parse(
                    localStorage.getItem("reelStyle")
                ),
                projection:reel.isProjectionMode(),
                cassette:reel.isCassetteMode(),
                ticket:reel.isTicketMode()
            };
        });

        const expectedMode={
            saved:mode,
            projection:mode==="projection",
            cassette:mode==="cassette",
            ticket:false
        };

        assert.deepEqual(
            await readMode(),expectedMode
        );

        console.log("REEL_MODE:",mode);

        pass("Requested real reel mode active");

        const modeSelectors={
            "35mm":".kg-reel-window",
            projection:".kg-projection",
            cassette:"[data-kg-cassette-deck]"
        };

        async function expectRealReel(){

            await expect(
                card.locator(
                    "[data-vibe-result]"
                ).locator(modeSelectors[mode])
            ).toBeVisible();

            for(const other of Object.keys(modeSelectors)){
                if(other===mode)continue;

                await expect(
                    card.locator(
                        "[data-vibe-result]"
                    ).locator(modeSelectors[other])
                ).toHaveCount(0);
            }
        }

        const countryItems=entries.filter(
            item=>item.country===countries[0]
        );

        await card.locator(
            `[data-vibe-country="${countries[0]}"]`
        ).click();

        await card.locator(
            '[data-kg-film-sort="new"]'
        ).click();

        await expectJewel(countryItems);
        await expectList(countryItems,"new",4);

        pass("Country and sorting selected");

        await more.click();

        await expectList(countryItems,"new",5);
        await expect(more).toBeHidden();

        pass("Selected country expanded completely");

        await card.locator(
            '[data-kg-layout="vibe-films"][data-mode="grid"]'
        ).click();

        await expect(
            list.locator(".kg-film-grid-row")
        ).toHaveCount(2);

        await expectList(countryItems,"new",5);

        pass("Grid preserves expanded filtered catalogue");

        const history=()=>page.evaluate(()=>{
            return Object.fromEntries(
                Object.keys(localStorage)
                    .filter(key=>/seen|watched/i.test(key))
                    .sort()
                    .map(key=>[
                        key,localStorage.getItem(key)
                    ])
            );
        });

        const historyBefore=await history();

        async function openDetails(container,item){

            const opener=container.locator(
                "[data-vibe-film]"
            ).filter({
                hasText:item.title
            });

            // Identity is authoritative, not title alone.
            const exact=container.locator(
                [
                    `[data-vibe-film="${item.id}"]`,
                    `[data-vibe-film="${1e12+item.id}"]`
                ].join(",")
            );

            await expect(exact).toHaveCount(1);

            const target=await exact.getAttribute(
                "data-detail-target"
            );

            assert.ok(target);

            await exact.click();

            const host=card.locator(
                `[id="${target}"]`
            );

            const selected=series
                ? page.getByRole("dialog",{
                    name:"Сериал",
                    exact:true
                })
                : host.locator(
                    "[data-selected-film]"
                );

            await expect(selected).toBeVisible({
                timeout:20000
            });

            await expect(selected).toContainText(
                item.title
            );

            if(series){
                await expect(
                    selected.getByRole("heading",{
                        name:item.title,
                        exact:true,
                        level:1
                    })
                ).toBeVisible();

                await expect(
                    host.locator("[data-selected-film]")
                ).toHaveCount(0);
            }

            return {selected,exact};
        }

        async function closeDetails(opened){

            if(series){
                await opened.selected.getByRole("button",{
                    name:"Назад",
                    exact:true
                }).click();
            }else{
                await opened.selected.locator(
                    '[data-act="close-film"]'
                ).click();
            }

            await expect(opened.selected).toBeHidden();
            await expect(opened.exact).toBeVisible();

            await expect(
                opened.exact
            ).toBeInViewport();

            await expectList(countryItems,"new",5);
            await expectJewel(countryItems);

            await expect(
                list.locator(".kg-film-grid-row")
            ).toHaveCount(2);

            await expect(
                card.locator(
                    '[data-kg-film-sort="new"]'
                )
            ).toHaveAttribute("aria-pressed","true");

            await expect(more).toBeHidden();
        }

        const selectedItem=ordered(
            countryItems,"new"
        )[0];

        const opened=await openDetails(
            list,selectedItem
        );

        pass("Exact grid item details opened");

        await closeDetails(opened);

        pass("Grid return restores country sort and expansion");

        const jewelItem=best(countryItems);

        const openedJewel=await openDetails(
            jewel,jewelItem
        );

        pass("Exact jewel details opened");

        await closeDetails(openedJewel);

        pass("Jewel return preserves catalogue state");

        const spin=card.locator("[data-vibe-spin]");
        const skip=card.locator("[data-vibe-skip]");

        const result=card.locator(
            "[data-vibe-result]"
        );

        const winner=result.locator(
            "[data-selected-film]"
        );

        async function verifyWinner(){

            await expect(winner).toBeVisible({
                timeout:20000
            });

            const content=await winner.innerText();

            const match=content.match(
                new RegExp(
                    "Vibe fixture "+media+" (\\d+)\\b",
                    series?"i":""
                )
            );

            assert.ok(match,content.slice(0,200));

            const rawId=base+Number(match[1]);

            if(series){
                await expect(winner).toHaveAttribute(
                    "data-selected-film",
                    String(1e12+rawId)
                );
            }

            assert.ok(
                countryItems.some(
                    item=>item.id===rawId
                ),
                "Roulette winner outside selected country"
            );

            console.log("VIBE_WINNER:",JSON.stringify({
                media,
                id:rawId,
                country:countries[0]
            }));

            await expect(spin).toBeEnabled();

            await expectList(countryItems,"new",5);
            await expectJewel(countryItems);

            return rawId;
        }

        const pills=card.locator("[data-vibe-pills]");
        const geometry=await pills.evaluate(node=>({
            left:node.getBoundingClientRect().left,
            right:node.getBoundingClientRect().right,
            width:document.documentElement.clientWidth
        }));
        expect(geometry.left).toBeGreaterThanOrEqual(-1);
        expect(geometry.right).toBeLessThanOrEqual(geometry.width+1);

        await spinAndSkip(page, async()=>{
            await spin.click();
            await expect(spin).toBeDisabled();
            await expect(skip).toBeVisible();
            await expectRealReel();
            pass("Correct reel interface rendered during skip");
        }, skip);

        pass("Roulette starts and skip is usable");

        await verifyWinner();

        pass("Skipped roulette selects only eligible result");

        await expect(skip).toBeHidden();
        await expect(spin).toBeEnabled();

        pass("Roulette controls restored after skip");

        if(!series){
            await winner.locator(
                '[data-act="close-film"]'
            ).click();

            await expect(winner).toBeHidden();
        }else{
            await expect(winner).toBeVisible();

            await expect(
                card.locator("[data-vibe-launch-label]")
            ).toHaveText("Крутить ещё раз");
        }

        await spin.click();

        await expect(spin).toBeDisabled();

        await expectRealReel();

        pass("Correct reel interface rendered during natural spin");

        if(series){
            await expect(winner).toBeHidden();
        }

        await verifyWinner();

        await expect(skip).toBeHidden();

        pass("Repeated roulette completes without skip");

        assert.deepEqual(
            await history(),
            historyBefore
        );

        pass("Opening and roulette preserve watched history");

        if(!series){
            await winner.locator(
                '[data-act="close-film"]'
            ).click();

            await expect(winner).toBeHidden();
        }

        await backToPalette();

        if(series){
            await expect(winner).toHaveCount(0);
        }

        await expect(
            palette.locator("[data-mood-select]")
        ).toHaveCount(series?20:17);

        pass("Return to original mood palette");

        assert.deepEqual(errors,[]);

        pass("No JavaScript errors");

        assert.deepEqual(
            await readMode(),expectedMode
        );

        pass("Reel preference preserved after both spins");

        assert.equal(checks,19);

        console.log("CHECKS:",checks);
        console.log("PAGE_ERRORS:",JSON.stringify(errors));
        console.log("VIBE_REEL_MODES:",media,mode,"PASS");
    });
}
