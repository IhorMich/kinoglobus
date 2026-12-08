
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
            localStorage.setItem(
                "kgHallTab.v1",JSON.stringify("directors")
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
    test(`Hall localization ${locale}`,
        async({page,context})=>{

        test.setTimeout(90000);

        const {errors,requests}=await startLocale(
            page,context,locale
        );

        const offset=requests.length;

        await page.locator(
            '[data-view="hall"]:visible'
        ).click();

        const hall=page.locator("#kg-hall-of-fame");

        await expect(hall).toBeVisible();

        await expect(hall.locator("#kg-hof-title"))
            .toHaveText(
                locale==="en"?"Hall of Fame":"Зал славы"
            );

        const directors=hall.locator(
            '[data-hof-tab="directors"]'
        );

        const actors=hall.locator(
            '[data-hof-tab="actors"]'
        );

        await expect(directors)
            .toHaveAttribute("aria-pressed","true");

        await expect(hall.locator("#kg-hof-catalog-title"))
            .toHaveText(
                locale==="en"?"Directors":"Режиссёры"
            );

        console.log("PASS: Localized Hall headings");

        const initial=hall.locator(
            '[data-hof-favorite][aria-pressed="false"]:visible'
        );

        await expect(initial.first()).toBeVisible();

        const inactiveText=locale==="en"
            ?"Add to favorites":"В любимые";

        const activeText=locale==="en"
            ?"In favorites":"В любимых";

        const labels=await initial.allTextContents();

        expect(labels.length).toBeGreaterThan(0);

        for(const label of labels){
            expect(label.trim()).toBe(inactiveText);
        }

        console.log("PASS: All visible inactive favorite labels");

        const id=await initial.first()
            .getAttribute("data-hof-favorite");

        expect(id).toMatch(/^\d+$/);

        const favorite=hall.locator(
            `[data-hof-favorite="${id}"]:visible`
        ).first();

        await favorite.click();

        await expect(favorite)
            .toHaveAttribute("aria-pressed","true");

        await expect(favorite).toHaveText(activeText);

        console.log("PASS: Active favorite state localized");

        await audit(hall,"hall-directors-"+locale);

        await actors.click();

        await expect(actors)
            .toHaveAttribute("aria-pressed","true");

        await expect(directors)
            .toHaveAttribute("aria-pressed","false");

        await expect(hall.locator("#kg-hof-catalog-title"))
            .toHaveText(locale==="en"?"Actors":"Актёры");

        await audit(hall,"hall-actors-"+locale);

        console.log("PASS: Localized actor and director tabs");

        const personRequests=()=>requests.slice(offset)
            .filter(item=>
                /^\/3\/(?:person\/|search\/person)/.test(item.path)
            );

        await expect.poll(()=>
            personRequests().length
        ).toBeGreaterThan(0);

        expect(personRequests().every(item=>
            item.language===(locale==="en"?"en-US":"ru-RU")
        )).toBe(true);

        console.log("HALL_PERSON_REQUESTS:",
            JSON.stringify(personRequests()));

        console.log("PASS: Hall person request language");

        expect(errors).toEqual([]);

        console.log("PASS: No JavaScript page errors");
    });
}
