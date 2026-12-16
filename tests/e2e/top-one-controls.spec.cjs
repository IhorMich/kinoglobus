const {test,expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

test("FT-03.07 Top-1 Movie TV controls",
async ({page,context}) => {
    test.setTimeout(180000);

    let checks = 0;
    const errors = [];

    function pass(message) {
        checks++;
        console.log("PASS:",message);
    }

    page.on("pageerror",error =>
        errors.push(error.message)
    );

    await installHttpMock(context);

    async function clickCentered(locator) {
        await locator.evaluate(el =>
            el.scrollIntoView({
                block:"center",
                inline:"nearest",
                behavior:"instant"
            })
        );
        await locator.click();
    }

    const top = page.locator("#btn-top-one");
    const surprise = page.locator("#btn-mode-surprise");
    const awards = page.locator("#btn-oscar-laureate");
    const levels = page.locator("#surprise-levels-panel");
    const worst = page.locator(
        '#chips .chip[data-k="worst"]'
    );

    const movie = page.locator("#kg-mode-films");
    const tv = page.locator("#kg-mode-series");

    async function ready() {
        await expect(page.locator("html"))
            .not.toHaveClass(/kg-launch-pending/,{
                timeout:15000
            });

        await expect(page.locator("#kg-launch-splash"))
            .toHaveCount(0,{timeout:15000});
    }

    async function media(series) {
        await expect.poll(() =>
            page.evaluate(() => window.KGSeries?.active)
        ).toBe(series);
    }

    async function pressed(locator,value) {
        await expect(locator)
            .toHaveAttribute("aria-pressed",String(value));
    }

    try {
        const response = await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);
        await ready();
        await media(false);

        await expect(top).toBeVisible();
        await expect(top).toHaveAccessibleName("Топ-1 всех времён");
        await pressed(top,false);

        pass("Movie Top-1 initially available");

        await clickCentered(top);
        await pressed(top,true);
        await pressed(surprise,false);
        await pressed(awards,false);

        pass("Movie Top-1 selected exclusively");

        await expect(worst).toHaveAttribute("hidden","");
        await expect(page.locator("#rmin")).toBeEnabled();
        await expect(page.locator("#rmax")).toBeEnabled();

        pass("Top-1 disables worst category");

        await clickCentered(top);
        await pressed(top,false);

        await expect(worst)
            .not.toHaveAttribute("hidden","");

        pass("Movie Top-1 can be deselected");

        await clickCentered(surprise);
        await pressed(surprise,true);
        await expect(levels).toBeVisible();

        pass("Movie Surprise selected");

        await clickCentered(top);
        await pressed(top,true);
        await pressed(surprise,false);
        await expect(levels).toBeHidden();

        pass("Movie Top-1 exits Surprise mode");

        await clickCentered(awards);
        await pressed(awards,true);
        await pressed(top,false);

        pass("Awards and Top-1 mutually exclusive");

        await clickCentered(top);
        await pressed(top,true);
        await pressed(awards,false);

        pass("Movie Top-1 restored from awards");

        await clickCentered(tv);
        await media(true);
        await expect(top).toHaveAccessibleName("Топ-1 сериалов");
        await pressed(top,false);

        pass("TV starts with independent quick mode");

        await clickCentered(top);
        await pressed(top,true);
        await pressed(surprise,false);
        await pressed(awards,false);

        pass("TV Top-1 selected exclusively");

        await expect(worst).toHaveAttribute("hidden","");
        await expect(page.locator("#rmin")).toBeEnabled();

        pass("TV Top-1 preserves rating control");

        await clickCentered(top);
        await pressed(top,false);

        pass("TV Top-1 can be deselected");

        await clickCentered(surprise);
        await pressed(surprise,true);
        await expect(levels).toBeVisible();

        pass("TV Surprise independently selected");

        await clickCentered(top);
        await pressed(top,true);
        await pressed(surprise,false);
        await expect(levels).toBeHidden();

        pass("TV Top-1 exits Surprise mode");

        await clickCentered(awards);
        await pressed(awards,true);
        await pressed(top,false);

        pass("TV awards and Top-1 mutually exclusive");

        await clickCentered(movie);
        await media(false);
        await pressed(top,true);
        await pressed(awards,false);

        pass("Movie Top-1 restored after TV switch");

        await clickCentered(tv);
        await media(true);
        await pressed(top,false);
        await pressed(awards,true);

        pass("TV awards state restored independently");

        await clickCentered(top);
        await pressed(top,true);
        await pressed(awards,false);

        pass("TV Top-1 restored from awards");

        await page.reload({
            waitUntil:"domcontentloaded"
        });

        await ready();
        await media(false);
        await pressed(top,false);

        pass("Reload resets transient Movie quick mode");

        await clickCentered(tv);
        await media(true);
        await pressed(top,false);

        pass("Reload resets transient TV quick mode");

        await clickCentered(top);
        await pressed(top,true);

        await expect(
            page.locator("#btn-spin-roulette")
        ).toBeEnabled();

        pass("TV Top-1 remains usable after reload");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(22);

        console.log("CHECKS:",checks);
        console.log("PAGE_ERRORS:",JSON.stringify(errors));
        console.log("TOP_ONE_CONTROLS: PASS");
    } finally {
        console.log(
            "FINAL_PAGE_ERRORS:",JSON.stringify(errors)
        );
    }
});
