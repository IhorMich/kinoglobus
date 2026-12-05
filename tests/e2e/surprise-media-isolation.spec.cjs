const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
    require("../helpers/playwright-http-mock.cjs");

test("FT-03.06 Movie and TV surprise isolation", async ({
    page, context
}) => {
    test.setTimeout(120000);

    const errors = [];
    let checks = 0;

    page.on("pageerror", e => errors.push(e.message));

    function pass(message) {
        checks++;
        console.log("PASS:",message);
    }

    async function ready() {
        await expect(page.locator("html"))
            .not.toHaveClass(/kg-launch-pending/,{
                timeout:15000
            });

        await expect(page.locator("#kg-launch-splash"))
            .toHaveCount(0,{timeout:15000});

        await expect(page.locator("#btn-mode-surprise"))
            .toBeVisible({timeout:15000});
    }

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

    const mode = page.locator("#btn-mode-surprise");
    const panel = page.locator("#surprise-levels-panel");

    const labels = {
        light:"Лёгкое удивление emoji_objects",
        find:"Настоящее открытие explore",
        wild:"Полная случайность shuffle"
    };

    async function switchMedia(tv) {
        const active = await page.evaluate(
            () => window.KGSeries?.active
        );

        if (active !== tv) {
            await clickCentered(page.locator(
                tv ? "#kg-mode-series" : "#kg-mode-films"
            ));
        }

        await expect.poll(
            () => page.evaluate(
                () => window.KGSeries?.active
            )
        ).toBe(tv);
    }

    async function verifyScenario(key) {
        await expect(mode)
            .toHaveAttribute("aria-pressed","true");

        await expect(panel).toBeVisible();

        await expect(
            page.locator(
                `#surpriseChips .chip[data-s="${key}"]`
            )
        ).toHaveAttribute("aria-pressed","true");

        await expect(
            page.locator(
                '#surpriseChips .chip[aria-pressed="true"]'
            )
        ).toHaveCount(1);

        await expect(
            panel.getByRole("button",{
                name:labels[key],
                exact:true
            })
        ).toHaveAttribute("aria-pressed","true");
    }

    async function selectScenario(key) {
        if (
            await mode.getAttribute("aria-pressed")
            !== "true"
        ) {
            await clickCentered(mode);
        }

        await expect(panel).toBeVisible();

        await clickCentered(
            panel.getByRole("button",{
                name:labels[key],
                exact:true
            })
        );

        await verifyScenario(key);
    }

    await installHttpMock(context);

    const response = await page.goto("/",{
        waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await ready();

    await switchMedia(false);
    pass("Movie mode available");

    await selectScenario("light");
    pass("Movie Light selected");

    await switchMedia(true);
    pass("TV mode available");

    await selectScenario("wild");
    pass("TV Wild selected");

    await switchMedia(false);
    await verifyScenario("light");
    pass("Movie Light preserved after TV Wild");

    await selectScenario("find");
    pass("Movie Find selected");

    await switchMedia(true);
    await verifyScenario("wild");
    pass("TV Wild preserved after Movie Find");

    await selectScenario("light");
    pass("TV Light selected");

    await switchMedia(false);
    await verifyScenario("find");
    pass("Movie Find preserved after TV Light");

    await page.reload({
        waitUntil:"domcontentloaded"
    });

    await ready();
    await switchMedia(false);
    await verifyScenario("find");
    pass("Movie Find survives reload");

    await switchMedia(true);
    await verifyScenario("light");
    pass("TV Light survives reload");

    await switchMedia(false);
    await verifyScenario("find");
    pass("Movie state preserved after restored TV");

    expect(errors).toEqual([]);
    pass("No page errors");

    console.log("PAGE_ERRORS:",JSON.stringify(errors));
    console.log("CHECKS:",checks);
    console.log("SURPRISE_MEDIA_ISOLATION: PASS");
});
