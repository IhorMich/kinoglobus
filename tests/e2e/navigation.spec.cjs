"use strict";

const { test, expect } =
    require("../helpers/playwright-fixture.cjs");

const { installHttpMock } =
    require("../helpers/playwright-http-mock.cjs");

const { API_KEY } =
    require("../helpers/tmdb-http-mock.cjs");

test("NAV-01 application section navigation",
    async ({ page, context }) => {

    const longSession=process.env.MOVEN_LONG_SESSION==="1";
    test.setTimeout(longSession?900000:180000);

    const errors = [];

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    await installHttpMock(context);

    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem(
                "tmdbKey",
                JSON.stringify(key)
            );
        }
    }, API_KEY);

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response).not.toBeNull();
    expect(response.status()).toBe(200);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, { timeout: 15000 });

    await expect(
        page.locator("html")
    ).not.toHaveClass(/kg-launch-pending/);

    const bottom = page.locator(
        "body > nav.kg-bottom-nav"
    );

    const section = page.locator(
        'nav:has([data-collection-route])'
    );

    const mediaSwitch = page.locator(
        ".kg-media-switch"
    );

    const panels = {
        home: "#view-films",
        series: "#view-series",
        collections: "#view-collections",
        collection: "#view-collection",
        mood: "#view-mood",
        oscar: "#view-oscar",
        seriesCollections: "#view-series-collections",
        calendar: ".kg-cal",
        gold: ".kg-gold"
    };

    let transitions = 0;
    let mediaSwitched = false;

    function bottomLink(route) {
        return bottom.locator(
            `[data-view="${route}"]`
        );
    }

    function sectionLink(route) {
        return section.locator(
            `[data-collection-route="${route}"]`
        );
    }

    async function verifyBottom(route) {
        await expect(
            bottom.locator('[aria-current="page"]')
        ).toHaveCount(1);

        await expect(
            bottomLink(route)
        ).toHaveAttribute("aria-current", "page");
    }

    async function verifyLayout() {
        const layout = await page.evaluate(() => ({
            viewport: document.documentElement.clientWidth,
            document: document.documentElement.scrollWidth,
            body: document.body.scrollWidth
        }));

        expect(layout.document)
            .toBeLessThanOrEqual(layout.viewport + 2);

        expect(layout.body)
            .toBeLessThanOrEqual(layout.viewport + 2);
    }

    async function verifyScreen({
        panel,
        bottomRoute,
        media,
        sectionRoute = null
    }) {
        for (const [name, selector] of Object.entries(panels)) {
            const target = page.locator(selector);

            if (name === panel) {
                await expect(target).toBeVisible({
                    timeout: 30000
                });
            } else {
                await expect(target).toBeHidden();
            }
        }

        await verifyBottom(bottomRoute);

        await expect.poll(async () =>
            page.evaluate(() => window.KGSeries.active)
        ).toBe(media === "tv");

        const mediaAttribute = await page.locator("html")
            .getAttribute("data-kg-media");

        if (!mediaSwitched && media === "movie") {
            expect([null, "movie"]).toContain(mediaAttribute);
        } else {
            await expect(
                page.locator("html")
            ).toHaveAttribute("data-kg-media", media);
        }

        console.log(
            "MEDIA_CONTRACT:",
            JSON.stringify({
                expected: media,
                attribute: mediaAttribute,
                switched: mediaSwitched
            })
        );

        if (sectionRoute) {
            await expect(section).toBeVisible();

            await expect(section).toHaveAttribute(
                "data-media", media
            );

            await expect(
                section.locator('[aria-current="true"]')
            ).toHaveCount(1);

            await expect(
                sectionLink(sectionRoute)
            ).toHaveAttribute("aria-current", "true");

            await expect(mediaSwitch).toBeHidden();

            await expect(
                section.locator("[data-collection-route]")
            ).toHaveCount(3);

        } else {
            await expect(section).toBeHidden();
            await expect(mediaSwitch).toBeVisible();
        }

        await verifyLayout();

        console.log(
            "PASS SCREEN:",
            media,
            panel,
            sectionRoute || "-"
        );
    }

    async function navigate(control, expected) {
        await expect(control).toBeVisible();
        await control.click();
        await verifyScreen(expected);
        transitions++;
    }

    // Primary navigation structure.
    await expect(bottom).toBeVisible();

    await expect(
        bottom.locator("[data-view]")
    ).toHaveCount(4);

    for (const route of [
        "home",
        "collections",
        "hall",
        "journey"
    ]) {
        await expect(bottomLink(route)).toHaveCount(1);
        await expect(bottomLink(route)).toBeVisible();
    }

    console.log("PASS Primary navigation controls");

    await verifyScreen({
        panel: "home",
        bottomRoute: "home",
        media: "movie"
    });


    const cycles=longSession?10:1;
    const snapshots=[];

    const requests={
        started:0,finished:0,failed:0,http404:0
    };

    const inflight=new Map();

    function settle(req,failed){
        if(!inflight.delete(req))return;
        requests[failed?"failed":"finished"]++;
    }

    page.on("request",req=>{
        if(req.url().startsWith(
            "https://api.themoviedb.org/"
        )){
            requests.started++;
            inflight.set(req,{
                path:new URL(req.url()).pathname,
                started:Date.now(),
                status:null
            });
        }
    });

    page.on("requestfinished",req=>settle(req,false));
    page.on("requestfailed",req=>settle(req,true));

    context.on("requestfinished",req=>settle(req,false));
    context.on("requestfailed",req=>settle(req,true));

    page.on("response",response=>{
        const req=response.request();
        const entry=inflight.get(req);
        if(!entry)return;

        entry.status=response.status();

        if(entry.status===404)requests.http404++;

        response.finished().then(error=>{
            settle(req,Boolean(error));
        }).catch(()=>{
            settle(req,true);
        });
    });

    const documentId=await page.evaluate(()=>{
        window.__movenLongSessionDocument=crypto.randomUUID();
        return window.__movenLongSessionDocument;
    });


    let cdp=null;
    const cdpPending=new Map();
    const cdpTerminal=new Map();
    const cdpFailures=[];
    const cdpRequests={
        started:0,finished:0,failed:0,http404:0
    };

    function completeCDP(event,failed){
        const item=cdpPending.get(event.requestId);
        if(!item)return;

        cdpPending.delete(event.requestId);
        cdpRequests[failed?"failed":"finished"]++;

        const key=item.path+":"+item.status;
        cdpTerminal.set(key,(cdpTerminal.get(key)||0)+1);

        if(failed){
            cdpFailures.push({
                ...item,error:event.errorText
            });
        }
    }


    if(longSession &&
       test.info().project.use.browserName==="chromium"){
        cdp=await context.newCDPSession(page);

        await cdp.send("HeapProfiler.enable");

        cdp.on("Network.requestWillBeSent",event=>{
            const url=new URL(event.request.url);
            if(url.hostname!=="api.themoviedb.org")return;

            if(cdpPending.has(event.requestId)){
                completeCDP(event,false);
            }

            cdpRequests.started++;
            cdpPending.set(event.requestId,{
                path:url.pathname,
                status:null,
                started:Date.now()
            });
        });

        cdp.on("Network.responseReceived",event=>{
            const item=cdpPending.get(event.requestId);
            if(!item)return;

            item.status=event.response.status;
            if(item.status===404)cdpRequests.http404++;
        });

        cdp.on("Network.loadingFinished",
            event=>completeCDP(event,false));

        cdp.on("Network.loadingFailed",
            event=>completeCDP(event,true));

        await cdp.send("Network.enable");

    }

    if(longSession &&
       test.info().project.name==="mobile-samsung"){
        expect(cdp,"Chromium CDP required").not.toBeNull();
    }

    console.log("FT1105_CDP:",Boolean(cdp));

    async function sessionSnapshot(cycle){

        if(cdp){
            try{
                await expect.poll(
                    ()=>cdpPending.size,
                    {timeout:30000}
                ).toBe(0);

                await page.waitForTimeout(500);

                await expect.poll(
                    ()=>cdpPending.size,
                    {timeout:30000}
                ).toBe(0);
            }catch(error){
                console.log("FT1105_CDP_PENDING:",
                    JSON.stringify([...cdpPending.values()]));
                throw error;
            }

            expect(cdpRequests.started).toBeGreaterThan(0);

            expect(cdpRequests.started).toBe(
                cdpRequests.finished+cdpRequests.failed
            );


            expect(inflight.size,
                "Unfinished Playwright requests"
            ).toBe(0);

            const pendingCounts=new Map();

            for(const item of inflight.values()){
                expect(item.status,
                    "Unexplained Playwright pending request"
                ).toBe(404);

                const key=item.path+":"+item.status;
                pendingCounts.set(
                    key,(pendingCounts.get(key)||0)+1
                );
            }

            for(const [key,count] of pendingCounts){
                expect(cdpTerminal.get(key)||0,
                    "CDP terminal evidence: "+key
                ).toBeGreaterThanOrEqual(count);
            }

            console.log("FT1105_NETWORK:",JSON.stringify({
                cdp:cdpRequests,
                playwright:requests,
                playwrightPending:inflight.size,
                cdpPending:cdpPending.size,
                cdpFailures
            }));
        }else{
        try{
            await expect.poll(
                ()=>inflight.size,
                {timeout:30000}
            ).toBe(0);

            await page.waitForTimeout(500);

            await expect.poll(
                ()=>inflight.size,
                {timeout:30000}
            ).toBe(0);
        }catch(error){
            console.log("FT1105_PENDING:",JSON.stringify(
                [...inflight.values()].map(item=>({
                    path:item.path,
                    status:item.status,
                    ageMs:Date.now()-item.started
                }))
            ));
            console.log("FT1105_REQUESTS:",
                JSON.stringify(requests));
            throw error;
        }

        expect(requests.started).toBe(
            requests.finished+requests.failed
        );


        }

        const sample=await page.evaluate(()=>({
            documentId:window.__movenLongSessionDocument,
            elements:document.querySelectorAll("*").length,
            dialogs:document.querySelectorAll("dialog[open]").length
        }));

        expect(sample.documentId).toBe(documentId);
        expect(sample.dialogs).toBe(0);

        if(cdp){
            await cdp.send("HeapProfiler.collectGarbage");

            const heap=await cdp.send("Runtime.getHeapUsage");
            const dom=await cdp.send("Memory.getDOMCounters");

            sample.heap=heap.usedSize;
            sample.nodes=dom.nodes;
            sample.listeners=dom.jsEventListeners;
            sample.documents=dom.documents;
        }

        sample.cycle=cycle;

        sample.requests=cdp
            ? {...cdpRequests}
            : {...requests};

        if(cdp){
            sample.playwrightPending=inflight.size;
            sample.networkSource="CDP";
        }

        snapshots.push(sample);

        console.log("FT1105_SAMPLE:",JSON.stringify(sample));
    }

    for(let cycle=1;cycle<=cycles;cycle++){

    // Movie collections navigation.
    const movieCollections = {
        panel: "collections",
        bottomRoute: "collections",
        media: "movie",
        sectionRoute: "collections"
    };

    await navigate(
        bottomLink("collections"),
        movieCollections
    );

    await navigate(
        sectionLink("mood"),
        {
            panel: "mood",
            bottomRoute: "collections",
            media: "movie",
            sectionRoute: "mood"
        }
    );

    await navigate(
        sectionLink("oscar"),
        {
            panel: "oscar",
            bottomRoute: "collections",
            media: "movie",
            sectionRoute: "oscar"
        }
    );

    await navigate(
        sectionLink("collections"),
        movieCollections
    );

    await navigate(
        bottomLink("home"),
        {
            panel: "home",
            bottomRoute: "home",
            media: "movie"
        }
    );

    // Enter series mode as a prerequisite.
    // Full media switching is covered by MEDIA-01.
    await page.locator("#kg-mode-series").click();
    mediaSwitched = true;

    await expect(
        page.locator("#view-series")
    ).toBeVisible();

    // Series collections navigation.
    const seriesCollections = {
        panel: "seriesCollections",
        bottomRoute: "collections",
        media: "tv",
        sectionRoute: "series-collections"
    };

    await navigate(
        bottomLink("collections"),
        seriesCollections
    );

    await expect(
        sectionLink("oscar")
    ).toHaveCount(0);

    await navigate(
        sectionLink("series-mood"),
        {
            panel: "mood",
            bottomRoute: "collections",
            media: "tv",
            sectionRoute: "series-mood"
        }
    );

    await navigate(
        sectionLink("series-gold"),
        {
            panel: "gold",
            bottomRoute: "collections",
            media: "tv",
            sectionRoute: "series-gold"
        }
    );

    await navigate(
        sectionLink("series-collections"),
        seriesCollections
    );

    await navigate(
        bottomLink("home"),
        {
            panel: "series",
            bottomRoute: "home",
            media: "tv"
        }
    );

    // Return to movie mode for dialog navigation.
    await page.locator("#kg-mode-films").click();

    await expect(
        page.locator("#view-films")
    ).toBeVisible();

    // Both dialog destinations reuse the bottom nav.
    for (const route of ["hall", "journey"]) {

        await bottomLink(route).click();

        const dialogNav = page.locator(
            `dialog[open] .kg-dialog-bottom-nav[data-current-view="${route}"]`
        );

        await expect(dialogNav).toBeVisible({
            timeout: 30000
        });

        await expect(
            dialogNav.locator(
                `[data-view="${route}"]`
            )
        ).toHaveAttribute("aria-current", "page");

        await expect(
            dialogNav.locator('[aria-current="page"]')
        ).toHaveCount(1);

        console.log("PASS DIALOG:", route);

        transitions++;

        // Direct navigation, not a Back action.
        await dialogNav.locator(
            '[data-view="collections"]'
        ).click();

        await expect(dialogNav).toBeHidden();

        await verifyScreen(movieCollections);

        transitions++;

        await navigate(
            bottomLink("home"),
            {
                panel: "home",
                bottomRoute: "home",
                media: "movie"
            }
        );
    }


        if(longSession){
            await sessionSnapshot(cycle);
            expect(errors).toEqual([]);

            console.log("PASS SESSION CYCLE:",cycle);
        }
    }

    expect(transitions).toBe(16*cycles);

    if(longSession){
        expect(snapshots).toHaveLength(10);

        // First two cycles warm application caches.
        const base=snapshots[1];
        const last=snapshots.at(-1);

        const growth={};

        for(const [name,absolute,relative] of [
            ["elements",500,0.20],
            ["heap",5*1024*1024,0.20],
            ["nodes",500,0.20],
            ["listeners",50,0.20]
        ]){
            if(base[name]===undefined)continue;

            const delta=last[name]-base[name];
            growth[name]={
                before:base[name],
                after:last[name],
                delta,
                limit:Math.max(absolute,base[name]*relative)
            };
        }

        console.log("FT1105_GROWTH:",JSON.stringify(growth));

        for(const [name,item] of Object.entries(growth)){
            expect(item.delta,
                "Resource growth: "+name
            ).toBeLessThanOrEqual(item.limit);
        }

        console.log("PASS Same document");
        console.log("PASS No open dialogs after cycles");
        console.log("PASS Resource growth within diagnostic limits");
        console.log("FT1105_SESSION_PASS");
    }


    expect(
        await page.evaluate(() =>
            JSON.parse(
                localStorage.getItem("tmdbKey") || "null"
            )
        )
    ).toBe(API_KEY);

    expect(errors, errors.join("\n")).toEqual([]);

    console.log("NAVIGATION_TRANSITIONS:", transitions);
    console.log("PAGE_ERRORS:", errors.length);
    console.log("NAV-01: PASS");
});
