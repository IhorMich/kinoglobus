const {test,expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

test("FT-03.08 Oscar Emmy controls",
async ({page,context}) => {
    test.setTimeout(180000);

    let checks=0;
    const errors=[];
    const awardRequests=[];

    function pass(message){
        checks++;
        console.log("PASS:",message);
    }

    page.on("pageerror",error=>
        errors.push(error.message)
    );

    page.on("request",request=>{
        const url=new URL(request.url());
        if(url.pathname==="/3/list/101353")
            awardRequests.push(url.pathname);
    });

    await installHttpMock(context);

    async function clickCentered(locator){
        await locator.evaluate(el=>
            el.scrollIntoView({
                block:"center",
                inline:"nearest",
                behavior:"instant"
            })
        );
        await locator.click();
    }

    const awards=page.locator("#btn-oscar-laureate");
    const top=page.locator("#btn-top-one");
    const surprise=page.locator("#btn-mode-surprise");
    const levels=page.locator("#surprise-levels-panel");
    const movie=page.locator("#kg-mode-films");
    const tv=page.locator("#kg-mode-series");
    const launch=page.locator("#btn-spin-roulette");

    async function ready(){
        await expect(page.locator("html"))
            .not.toHaveClass(/kg-launch-pending/,{
                timeout:15000
            });

        await expect(page.locator("#kg-launch-splash"))
            .toHaveCount(0,{timeout:15000});
    }

    async function media(series){
        await expect.poll(()=>
            page.evaluate(()=>window.KGSeries?.active)
        ).toBe(series);
    }

    async function pressed(locator,value){
        await expect(locator)
            .toHaveAttribute("aria-pressed",String(value));
    }

    async function exclusiveAward(){
        await pressed(awards,true);
        await pressed(top,false);
        await pressed(surprise,false);
        await expect(levels).toBeHidden();
    }

    try {
        const response=await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);
        await ready();
        await media(false);

        await expect(awards).toBeVisible();
        await expect(awards).toContainText(/Оскар/i);
        await pressed(awards,false);
        pass("01 Oscar available in Movie mode");

        await clickCentered(awards);
        await exclusiveAward();
        pass("02 Oscar selected exclusively");

        await expect(launch).toBeEnabled();
        pass("03 Movie award launch enabled");

        await clickCentered(awards);
        await pressed(awards,false);
        pass("04 Oscar can be deselected");

        await clickCentered(top);
        await pressed(top,true);
        await pressed(awards,false);
        pass("05 Movie Top-1 selected");

        await clickCentered(awards);
        await exclusiveAward();
        pass("06 Oscar replaces Movie Top-1");

        await clickCentered(surprise);
        await pressed(surprise,true);
        await pressed(awards,false);
        await expect(levels).toBeVisible();
        pass("07 Movie Surprise replaces Oscar");

        await clickCentered(awards);
        await exclusiveAward();
        pass("08 Oscar exits Movie Surprise");

        await clickCentered(tv);
        await media(true);
        await expect(awards).toContainText(/Эмми/i);
        await pressed(awards,false);
        pass("09 TV has independent Emmy mode");

        await clickCentered(awards);
        await exclusiveAward();
        pass("10 Emmy selected exclusively");

        await expect(launch).toBeEnabled();
        pass("11 TV award launch enabled");

        await clickCentered(awards);
        await pressed(awards,false);
        pass("12 Emmy can be deselected");

        await clickCentered(top);
        await pressed(top,true);
        await pressed(awards,false);
        pass("13 TV Top-1 selected");

        await clickCentered(awards);
        await exclusiveAward();
        pass("14 Emmy replaces TV Top-1");

        await clickCentered(surprise);
        await pressed(surprise,true);
        await pressed(awards,false);
        await expect(levels).toBeVisible();
        pass("15 TV Surprise replaces Emmy");

        await clickCentered(awards);
        await exclusiveAward();
        pass("16 Emmy exits TV Surprise");

        await clickCentered(movie);
        await media(false);
        await expect(awards).toContainText(/Оскар/i);
        await exclusiveAward();
        pass("17 Movie Oscar state restored");

        await clickCentered(top);
        await pressed(top,true);
        await pressed(awards,false);
        pass("18 Movie mode independently changed");

        await clickCentered(tv);
        await media(true);
        await exclusiveAward();
        pass("19 TV Emmy state remains selected");

        await clickCentered(movie);
        await media(false);
        await pressed(top,true);
        await pressed(awards,false);
        pass("20 Movie Top-1 state preserved");

        await clickCentered(awards);
        await exclusiveAward();

        await page.reload({
            waitUntil:"domcontentloaded"
        });

        await ready();
        await media(false);
        await pressed(awards,false);
        pass("21 Reload resets Movie award mode");

        await clickCentered(tv);
        await media(true);
        await pressed(awards,false);
        pass("22 Reload resets TV award mode");

        await clickCentered(awards);
        await exclusiveAward();
        await expect(launch).toBeEnabled();
        pass("23 Emmy remains usable after reload");

        expect(awardRequests).toEqual([]);
        pass("24 Mode selection does not fetch Oscar list");

        expect(errors).toEqual([]);
        pass("25 No JavaScript errors");

        expect(checks).toBe(25);

        console.log("CHECKS:",checks);
        console.log("PAGE_ERRORS:",errors.length);
        console.log("OSCAR_LIST_REQUESTS:",awardRequests.length);
        console.log("LAUREATES_CONTROLS: PASS");

    } finally {
        console.log(
            "FINAL_PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
