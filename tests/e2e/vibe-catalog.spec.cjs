const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const assert = require("node:assert/strict");

const movies = [
    ["wine","FR IT ES PT AR","18|10749",""],
    ["mindfuck","JP KR GB US FR","53|9648|878",""],
    ["adrenaline","HK KR ID US","28|80|53",""],
    ["melancholy","DK SE IS NO FI","18|9648",""],
    ["sunshine","MX BR AR ES IN","35|12|10751",""],
    ["slow-evening","JP FR GB IT","18|10749",""],
    ["mystery","GB US KR FR","9648|53|80",""],
    ["fantasy","NZ GB US JP","12|14|10751",""],
    ["laughs","FR IT US GB","35",""],
    ["animation","JP US FR GB","16|14|10751",""],
    ["catharsis","US GB FR JP","18","grief|mourning"],
    ["chemistry","US FR KR GB","10749",""],
    ["goosebumps","US GB JP ES","27","haunted house|ghost|psychological horror"],
    ["roadtrip","US FR DE AU","18|35|12","road trip"],
    ["awkward-comedy","GB US FR SE","35","dark comedy|black humor|satire"],
    ["deep-space","US GB CA JP","878","space travel|astronaut|space station|first contact"],
    ["last-second","US GB KR FR","53","race against time|hostage|countdown"]
];

const television = [
    ["season-case","GB SE DK KR US","9648|80",""],
    ["familiar-faces","US GB CA AU KR","35|10751",""],
    ["rewind-time","US GB DE KR JP","10765","time travel|time loop|parallel universe"],
    ["night-shift","US GB KR CA","18","hospital|medical drama|emergency room"],
    ["palace-walls","GB KR CN TR US","18|10768","palace|royalty|royal family|power struggle"],
    ["long-romance","KR TR JP US","18|35|10766","romance|love triangle|forbidden love"],
    ["locker-room","JP US GB KR","16|18|35","sports|soccer|basketball"],
    ["after-midnight","US FR KR ES GB","80|9648","organized crime|drug cartel|mafia|gangster"],
    ["alien-signal","US GB CA JP","10765","alien|first contact|space travel|space exploration"],
    ["growing-pains","GB US FR JP KR","18|35|16","coming of age|high school"],
    ["trust-no-one","US GB KR DE","9648|18|80","psychological thriller|paranoia|conspiracy"],
    ["after-apocalypse","US GB CA KR JP","10765|18|10759","post-apocalyptic|apocalypse|survival"],
    ["billion-dollar-game","US GB KR JP","18","business|corporation|wealthy family"],
    ["strange-town","US GB DE FR DK","9648|10765|18","small town|mysterious disappearance|supernatural"],
    ["another-era","GB US FR KR JP","18","period drama|historical drama|aristocracy"],
    ["under-oath","US GB KR JP","18|80","lawyer|courtroom|legal drama"],
    ["shift-at-limit","US GB KR CA","18|35","workplace|restaurant|office"],
    ["back-in-the-day","US GB DE KR FR","18|35","1980s|1990s|1970s"],
    ["beyond-reality","US GB CA KR JP","10765|9648","supernatural|magic|mythology"],
    ["behind-power","US GB FR DE KR","18|10768|80","political thriller|political intrigue|espionage"]
];

const keywordIds = new Map(
    [...new Set(
        [...movies,...television]
            .flatMap(row=>row[3].split("|"))
            .filter(Boolean)
    )].map((word,i)=>[word,980000+i])
);

const sorted = items => [...items].sort();

for(const [media,contracts] of [
    ["movie",movies],
    ["tv",television]
]){
    test(`FT-04.07 Vibe ${media} catalogue`,async({
        page,context
    })=>{
        test.setTimeout(180000);

        const pageErrors=[];
        const completed=[];
        let checks=0;
        let requests=[];
        let recording=false;

        function pass(label){
            checks++;
            console.log("PASS:",label);
        }

        page.on("pageerror",error=>{
            pageErrors.push(error.message);
        });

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

        const response=await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        assert.ok(response?.ok());

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:30000});

        if(media==="tv"){
            await page.locator(
                '[data-media-view="series"]:visible'
            ).first().click();
        }

        await page.locator(
            '[data-view="collections"]:visible'
        ).first().click();

        await context.route(
            "https://api.themoviedb.org/3/**",
            async route=>{
                const request=route.request();
                const url=new URL(request.url());

                const isDiscover=
                    /^\/3\/discover\/(movie|tv)$/
                        .test(url.pathname);

                const isKeyword=
                    url.pathname==="/3/search/keyword";

                // Collection previews keep loading after switching to the mood palette.
                // Pass their distinct catalogue queries through to the normal HTTP mock.
                const p = url.searchParams;
                if (isDiscover && p.get("vote_average.gte")==="6.5" &&
                    ["20","60","300"].includes(p.get("vote_count.gte")) &&
                    p.has("with_origin_country") && p.has("with_genres")) {
                    return route.fallback();
                }

                if(!isDiscover&&!isKeyword){
                    await route.fallback();
                    return;
                }

                const headers={
                    "access-control-allow-origin":LOCAL_ORIGIN,
                    "access-control-allow-methods":"GET, OPTIONS",
                    "access-control-allow-headers":"*"
                };

                if(request.method()==="OPTIONS"){
                    await route.fulfill({
                        status:204,
                        headers
                    });
                    return;
                }

                if(recording){
                    const params={};

                    for(const key of [
                        "query",
                        "with_origin_country",
                        "with_genres",
                        "without_genres",
                        "with_keywords",
                        "vote_count.gte",
                        "vote_average.gte",
                        "sort_by",
                        "include_adult",
                        "page"
                    ]){
                        if(url.searchParams.has(key)){
                            params[key]=url.searchParams.get(key);
                        }
                    }

                    requests.push({
                        path:url.pathname,
                        params
                    });
                }

                const query=url.searchParams.get("query");

                const results=isKeyword&&keywordIds.has(query)
                    ? [{
                        id:keywordIds.get(query),
                        name:query
                    }]
                    : [];

                await route.fulfill({
                    status:200,
                    headers,
                    json:{
                        page:1,
                        total_pages:1,
                        total_results:results.length,
                        results
                    }
                });
            }
        );

        const route=media==="tv"?"series-mood":"mood";

        await page.locator(
            `[data-collection-route="${route}"]:visible`
        ).click();

        const root=page.locator("#view-mood");
        const palette=root.locator("#mood-cards");
        const buttons=palette.locator("[data-mood-select]");
        const detail=root.locator("#mood-vibe-root");

        await expect(palette).toBeVisible();

        await expect(buttons).toHaveCount(
            contracts.length
        );

        assert.deepEqual(
            await buttons.evaluateAll(elements=>
                elements.map(e=>e.dataset.moodId)
            ),
            contracts.map(row=>row[0])
        );

        // Wait until the initial palette request finishes.
        await expect(
            palette.locator(
                `[data-mood-card="${contracts[0][0]}"] [data-mood-films]`
            )
        ).toContainText(
            "Нет фильмов для выбранного настроения",
            {timeout:30000}
        );

        pass(`${media} exact palette identities`);

        for(const [
            id,countries,genres,keywordText
        ] of contracts){

            const button=palette.locator(
                `[data-mood-id="${id}"]`
            );

            await expect(button).toBeVisible();

            const image=button.locator("img");

            await expect(image).toHaveAttribute(
                "src",
                `assets/vibes/${id}.jpg`
            );

            await expect.poll(
                ()=>image.evaluate(img=>
                    img.complete&&img.naturalWidth>0
                )
            ).toBe(true);

            pass(`${id} palette cover decoded`);

            requests=[];
            recording=true;

            await button.click();

            const card=detail.locator(
                `[data-vibe-card="${id}"]`
            );

            await expect(card).toBeVisible();
            await expect(palette).toBeHidden();

            await expect(card.locator("h1"))
                .not.toHaveText("");

            pass(`${id} correct detail opened`);

            const cover=card.locator(
                '[style*="background-image"]'
            ).first();

            await expect(cover).toBeVisible();

            const coverUrl=await cover.evaluate(el=>{
                return getComputedStyle(el)
                    .backgroundImage;
            });

            assert.ok(
                coverUrl.includes(
                    `/assets/vibes/${id}.jpg`
                ),
                coverUrl
            );

            assert.equal(
                await cover.evaluate(async el=>{
                    const background=
                        getComputedStyle(el)
                            .backgroundImage;

                    const match=background.match(
                        /^url\(["']?(.*?)["']?\)$/
                    );

                    if(!match)return false;

                    const img=new Image();
                    img.src=match[1];

                    await img.decode();

                    return img.naturalWidth>0;
                }),
                true
            );

            pass(`${id} detail cover decoded`);

            await expect(
                card.locator("[data-mv-count]")
            ).toHaveText(/^0\s/,{timeout:30000});

            const captured=[...requests];
            recording=false;

            const keywords=keywordText
                ?keywordText.split("|"):[ ];

            const searches=captured.filter(
                r=>r.path==="/3/search/keyword"
            );

            assert.deepEqual(
                sorted(searches.map(r=>r.params.query)),
                sorted(keywords)
            );

            const discover=captured.filter(
                r=>r.path.startsWith("/3/discover/")
            );

            assert.deepEqual(
                sorted(discover.map(
                    r=>r.params.with_origin_country
                )),
                sorted(countries.split(" "))
            );

            for(const request of discover){

                assert.equal(
                    request.path,
                    `/3/discover/${media}`
                );

                const p=request.params;

                assert.deepEqual(
                    sorted((p.with_genres||"").split("|")),
                    sorted(genres.split("|"))
                );

                assert.equal(
                    p.include_adult,"false"
                );

                assert.equal(p["vote_count.gte"],"30");
                assert.equal(p["vote_average.gte"],"5.5");
                assert.equal(p.sort_by,"popularity.desc");
                assert.equal(p.page,"1");

                if(media==="tv"){
                    assert.deepEqual(
                        sorted(
                            (p.without_genres||"").split(",")
                        ),
                        ["10763","10764","10767"]
                    );
                }

                assert.deepEqual(
                    sorted(
                        (p.with_keywords||"")
                            .split("|").filter(Boolean)
                    ),
                    sorted(
                        keywords.map(word=>
                            String(keywordIds.get(word))
                        )
                    )
                );
            }

            pass(`${id} exact discovery request contract`);

            await expect(
                card.locator("[data-vibe-films]")
            ).toContainText(
                media==="tv"
                    ?"Нет сериалов для выбранного настроения"
                    :"Нет фильмов для выбранного настроения"
            );

            await expect(
                card.locator("[data-vibe-error]")
            ).toBeHidden();

            await expect(
                card.locator("[data-vibe-jewel]")
            ).toBeHidden();

            await expect(
                card.locator("[data-vibe-more]")
            ).toBeHidden();

            pass(`${id} correct empty state`);

            await card.locator(
                "[data-vibe-all]"
            ).click();

            await expect(detail).toHaveCount(0);

            await expect(palette).toBeVisible();

            await expect(buttons).toHaveCount(
                contracts.length
            );

            pass(`${id} return to original palette`);

            completed.push(id);

            console.log(
                "VIBE_CATEGORY:",
                media,id,
                "PASS"
            );
        }

        assert.deepEqual(
            completed,
            contracts.map(row=>row[0])
        );

        assert.deepEqual(pageErrors,[]);

        pass(`${media} no JavaScript errors`);

        assert.equal(
            checks,
            contracts.length*6+2
        );

        console.log("CHECKS:",checks);
        console.log("CATEGORIES:",completed.length);
        console.log("PAGE_ERRORS:",JSON.stringify(pageErrors));
        console.log("VIBE_CATALOG:",media,"PASS");
    });
}
