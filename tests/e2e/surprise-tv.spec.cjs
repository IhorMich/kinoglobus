const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
    require("../helpers/playwright-http-mock.cjs");

test("FT-03.06 TV surprise controls", async ({
    page, context
}) => {
    test.setTimeout(120000);

    const errors = [];
    let checks = 0;

    page.on("pageerror", e => errors.push(e.message));

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    async function ready() {
        await expect(page.locator("html"))
            .not.toHaveClass(/kg-launch-pending/, {
                timeout:15000
            });

        await expect(page.locator("#kg-launch-splash"))
            .toHaveCount(0, {timeout:15000});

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

    await installHttpMock(context);

    const response = await page.goto("/", {
        waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);
    await ready();

    await clickCentered(page.locator("#kg-mode-series"));

    await expect.poll(
        () => page.evaluate(() => window.KGSeries?.active)
    ).toBe(true);

    pass("Application loaded in TV mode");

    const mode = page.locator("#btn-mode-surprise");
    const panel = page.locator("#surprise-levels-panel");

    await clickCentered(mode);

    await expect(mode)
        .toHaveAttribute("aria-pressed","true");

    await expect(panel).toBeVisible();

    pass("Surprise mode opened through real UI");

    const scenarios = [
        ["light","Лёгкое удивление emoji_objects"],
        ["find","Настоящее открытие explore"],
        ["wild","Полная случайность shuffle"]
    ];

    await expect(panel.locator(".surprise-chip"))
        .toHaveCount(3);

    pass("Exactly three surprise scenarios");

    for (const [key,label] of scenarios) {
        const button = panel.getByRole("button", {
            name:label,
            exact:true
        });

        await expect(button).toBeVisible();
        await clickCentered(button);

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

        pass(`Scenario selected exclusively: ${key}`);
    }

    await page.reload({
        waitUntil:"domcontentloaded"
    });

    await ready();

    if (!(await page.evaluate(() => window.KGSeries?.active))) {
        await clickCentered(page.locator("#kg-mode-series"));
    }

    await expect.poll(
        () => page.evaluate(() => window.KGSeries?.active)
    ).toBe(true);

    await expect(mode)
        .toHaveAttribute("aria-pressed","true");

    await expect(panel).toBeVisible();

    pass("Surprise mode restored after reload");

    await expect(
        page.locator('#surpriseChips .chip[data-s="wild"]')
    ).toHaveAttribute("aria-pressed","true");

    pass("Selected scenario restored after reload");

    expect(errors).toEqual([]);

    pass("No page errors");

    console.log("PAGE_ERRORS:", JSON.stringify(errors));
    console.log("CHECKS:", checks);
    console.log("SURPRISE_TV_CONTROLS: PASS");
});
