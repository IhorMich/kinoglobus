
const {test,expect} =
    require("../helpers/playwright-fixture.cjs");
const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

async function audit(root,name){
    const evidence=await root.evaluate(element=>{
        const visible=node=>
            node.getClientRects().length>0
            && getComputedStyle(node).visibility!=="hidden"
            && !node.closest('[aria-hidden="true"]');

        const text=element.innerText
            .split(/\n+/)
            .map(value=>value.trim())
            .filter(Boolean);

        const attributes=[...element.querySelectorAll(
            "[aria-label],[title],[placeholder],[alt]"
        )].filter(visible).flatMap(node=>
            ["aria-label","title","placeholder","alt"]
                .map(key=>({
                    key,
                    value:node.getAttribute(key),
                    tag:node.tagName,
                    id:node.id||null
                }))
                .filter(item=>item.value)
        );

        return {
            headings:[...element.querySelectorAll("h1,h2,h3")]
                .filter(visible)
                .map(node=>node.innerText.trim()),
            text,attributes
        };
    });

    console.log("SCREEN_EVIDENCE:",JSON.stringify({
        name,
        headings:evidence.headings,
        textLines:evidence.text.length,
        attributes:evidence.attributes.length
    }));

    const candidates=[...new Set([
        ...evidence.text,
        ...evidence.attributes.map(item=>item.value)
    ].filter(value=>/[А-Яа-яЁё]/.test(value)))];

    console.log("CYRILLIC_CANDIDATES:",
        JSON.stringify({name,candidates}));

    await test.info().attach(name,{
        body:JSON.stringify(evidence,null,2),
        contentType:"application/json"
    });
    return candidates;
}

async function startLocale(page,context,locale){
    const errors=[];
    const requests=[];

    page.on("pageerror",error=>
        errors.push(error.message)
    );

    page.on("request",request=>{
        const url=new URL(request.url());

        if(
            /(^|\.)themoviedb\.org$/.test(url.hostname)
            && url.pathname.startsWith("/3/")
        ){
            requests.push({
                path:url.pathname,
                language:url.searchParams.get("language")
            });
        }
    });

    await installHttpMock(context);

    await page.emulateMedia({
        reducedMotion:"reduce"
    });

    await page.addInitScript(
        ({origin,locale})=>{
            if(location.origin!==origin)return;

            localStorage.setItem(
                "tmdbKey",JSON.stringify("moven-test-key")
            );
            localStorage.setItem(
                "kgInterfaceLanguage",JSON.stringify(locale)
            );
            localStorage.setItem(
                "kgFilmLanguage",JSON.stringify("auto")
            );
            localStorage.setItem(
                "kgGlobeQuality","economy"
            );
            localStorage.setItem("seen","[]");
        },
        {origin:LOCAL_ORIGIN,locale}
    );

    const response=await page.goto("/",{
        waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(page.locator("#kg-launch-splash"))
        .toHaveCount(0,{timeout:30000});

    await expect(page.locator("html"))
        .toHaveAttribute("lang",locale);

    return {errors,requests};
}

for(const locale of ["ru","en"]){
    test(`Vibe localization ${locale}`,
        async({page,context})=>{

        test.setTimeout(90000);

        const {errors,requests}=await startLocale(
            page,context,locale
        );

        await page.locator(
            '[data-view="collections"]:visible'
        ).first().click();

        await expect(page.locator("#view-collections"))
            .toBeVisible();

        const offset=requests.length;

        await page.locator(
            '[data-collection-route="mood"]:visible'
        ).click();

        const root=page.locator("#view-mood");
        const palette=root.locator("#mood-cards");

        await expect(root).toBeVisible();
        await expect(palette).toBeVisible();

        await expect(root.getByRole("heading",{
            name:locale==="en"
                ?"Films for your mood"
                :"Кино под твоё настроение"
        }).first()).toBeVisible();

        const moods=palette.locator("[data-mood-id]:visible");

        await expect(moods.first()).toBeVisible();

        const inventory=await moods.evaluateAll(nodes=>
            nodes.map(node=>({
                id:node.getAttribute("data-mood-id"),
                title:node.innerText.trim()
            }))
        );

        expect(inventory.length).toBeGreaterThan(0);

        console.log("VIBE_PALETTE:",JSON.stringify({
            locale,inventory
        }));

        if(locale==="en"){
            expect(inventory.filter(item=>
                /[А-Яа-яЁё]/.test(item.title)
            )).toEqual([]);
        }

        await audit(root,"vibe-palette-"+locale);

        console.log("PASS: Localized mood palette");

        const id=await moods.first()
            .getAttribute("data-mood-id");

        expect(id).toBeTruthy();

        await moods.first().click();

        const card=root.locator(
            `[data-vibe-card="${id}"]`
        );

        await expect(card).toBeVisible();

        await expect(card.locator("[data-vibe-all]"))
            .toBeVisible();

        const poster=card.locator("[data-vibe-film] img[alt]:visible");
        const director=card.locator('[data-vibe-film] [data-kg-person-role="Режиссёр"]:visible');
        const prefix=locale==="en"?/^Poster for /:/^Постер «/;
        await expect(poster.first()).toHaveAttribute("alt",prefix);
        await expect(director.first().locator("..")).toContainText(locale==="en"?"Dir.":"Реж.");
        const candidates=await audit(card,"vibe-detail-"+locale);
        if(locale==="en")expect(candidates).toEqual([]);

        console.log("PASS: Localized poster alt text and director labels");

        await expect.poll(()=>
            requests.slice(offset).filter(item=>
                item.path==="/3/discover/movie"
            ).length
        ).toBeGreaterThan(0);

        const discovery=requests.slice(offset)
            .filter(item=>item.path==="/3/discover/movie");

        expect(discovery.every(item=>
            item.language===(locale==="en"?"en-US":"ru-RU")
        )).toBe(true);

        console.log("VIBE_DISCOVERY:",
            JSON.stringify(discovery));

        console.log("PASS: Mood selection and request language");

        await card.locator("[data-vibe-all]").click();

        await expect(palette).toBeVisible();

        console.log("PASS: Return to mood palette");

        expect(errors).toEqual([]);

        console.log("PASS: No JavaScript page errors");
    });
}

for (const locale of ["ru", "en"]) {
    test(`Vibe TV localization ${locale}`, async ({page, context}) => {
        test.setTimeout(90000);
        const {errors, requests} = await startLocale(page, context, locale);
        const english = locale === "en";

        await page.locator('[data-media-view="series"]:visible').first().click();
        await page.locator('[data-view="collections"]:visible').first().click();
        await page.locator('[data-collection-route="series-mood"]:visible').click();

        const root = page.locator("#view-mood");
        const palette = root.locator("#mood-cards");
        const heading = english ? "Series for your mood" : "Сериалы под твоё настроение";
        await expect(root.getByRole("heading", {name: heading, exact: true})).toBeVisible();
        const paletteCandidates = await audit(root, "tv-vibe-palette-" + locale);
        if (english) expect(paletteCandidates).toEqual([]);

        const offset = requests.length;
        await palette.locator('[data-mood-id="season-case"]').click();
        const card = root.locator('[data-vibe-card="season-case"]');
        await expect(card.getByRole("heading", {
            name: english ? "Series in this vibe" : "Сериалы в этом вайбе", exact: true
        })).toBeVisible();
        const results = card.locator('[data-vibe-film]:visible');
        await expect(results.first()).toBeVisible({timeout: 20000});
        const poster = results.locator('img[alt]:visible').first();
        await expect(poster).toHaveAttribute("alt", english ? /^Poster for / : /^Постер «/);
        const credits = results.locator('[data-kg-person-role="Режиссёр"]:visible');
        await expect(credits.first().locator("..")).toContainText(english ? "Dir." : "Реж.");
        const detailCandidates = await audit(card, "tv-vibe-detail-" + locale);
        if (english) {
            // The English TMDB fixture supplies these proper names in Cyrillic.
            const allowedCreditLine = "Dir. Тестовая персона 36, Тестовый создатель 41 · 45 min";
            expect(detailCandidates.filter(text => text !== allowedCreditLine)).toEqual([]);
        }

        const discovery = requests.slice(offset).filter(item => item.path.startsWith("/3/discover/"));
        expect(discovery.length).toBeGreaterThan(0);
        for (const item of discovery) {
            expect(item).toEqual({path: "/3/discover/tv", language: english ? "en-US" : "ru-RU"});
        }
        await card.locator("[data-vibe-all]").click();
        await expect(palette).toBeVisible();
        await expect(root.getByRole("heading", {name: heading, exact: true})).toBeVisible();
        expect(errors).toEqual([]);
        console.log("PASS: TV vibe palette, localized results and poster, request language and return");
    });
}
