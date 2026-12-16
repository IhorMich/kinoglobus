const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {
    installHttpMock,
    LOCAL_ORIGIN
} = require("../helpers/playwright-http-mock.cjs");

test("FT-01.05 country flags and historical states", async ({page, context}) => {
    test.setTimeout(180000);

    const errors = [];
    let checks = 0;

    page.on("pageerror", error => errors.push(error.message));

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    await installHttpMock(context);

    await page.addInitScript(origin => {
        if (location.origin === origin) {
            localStorage.setItem(
                "tmdbKey",
                JSON.stringify("moven-test-key")
            );
        }
    }, LOCAL_ORIGIN);

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await page.waitForFunction(() =>
        typeof window.KGCountryApp?.countryFlag === "function"
    );

    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

    const assets = {
        IT: "assets/flags/it.svg",
        PL: "assets/flags/pl.svg",
        US: "assets/flags/us.svg",
        SU: "assets/flags/Flag_of_the_Soviet_Union.svg",
        YU: "assets/flags/Flag_of_Yugoslavia_(1946-1992).svg",
        DD: "assets/flags/Flag_of_East_Germany.svg"
    };

    await page.evaluate(codes => {
        const host = document.createElement("div");
        host.id = "ft0105-flag-host";

        Object.assign(host.style, {
            position: "fixed",
            top: "0",
            left: "0",
            zIndex: "2147483647",
            background: "white",
            padding: "8px",
            display: "flex",
            flexWrap: "wrap",
            maxWidth: "100vw"
        });

        for (const code of codes) {
            const cell = document.createElement("div");
            cell.id = `ft0105-${code}`;
            cell.style.width = "40px";
            cell.innerHTML = window.KGCountryApp.countryFlag(code);
            host.appendChild(cell);
        }

        document.body.appendChild(host);
    }, [...Object.keys(assets), "CS"]);

    for (const [code, path] of Object.entries(assets)) {
        const image = page.locator(`#ft0105-${code} img`);

        await expect(image).toHaveCount(1);
        await expect(image).toHaveAttribute("src", path);
        await expect(image).toHaveAttribute("data-flag-code", code);
        await expect(image).toBeVisible();

        await expect.poll(() => image.evaluate(img => ({
            loaded: img.complete && img.naturalWidth > 0,
            local: new URL(img.currentSrc).origin === location.origin
        }))).toEqual({
            loaded: true,
            local: true
        });

        pass(`${code}: correct local SVG loaded`);
    }

    const historical = {
        SU: "СССР",
        YU: "Югославия",
        DD: "ГДР",
        CS: "Чехословакия"
    };

    for (const [code, name] of Object.entries(historical)) {
        const actual = await page.evaluate(code =>
            window.KGCountryApp.countryName(code), code
        );

        expect(actual).toBe(name);
        pass(`${code}: historical name ${name}`);
    }

    const cs = page.locator("#ft0105-CS svg");

    await expect(cs).toHaveCount(1);
    await expect(cs).toBeVisible();
    await expect(cs).toHaveAttribute("viewBox", "0 0 90 60");

    pass("CS: embedded historical SVG rendered");

    // Simulate an unavailable historical flag.
    await page.route("**/ft0105-missing-su.svg", route => route.abort());

    await page.locator("#ft0105-SU img").evaluate(img => {
        img.src = "/ft0105-missing-su.svg";
    });

    await expect(page.locator("#ft0105-SU svg")).toBeVisible();
    await expect(page.locator("#ft0105-SU img")).toHaveCount(0);

    pass("SU: embedded SVG fallback");

    // Simulate an unavailable modern flag.
    await page.route("**/ft0105-missing-it.svg", route => route.abort());

    await page.locator("#ft0105-IT img").evaluate(img => {
        img.src = "/ft0105-missing-it.svg";
    });

    await expect(
        page.locator("#ft0105-IT .flag-emoji")
    ).toHaveText("🇮🇹");

    await expect(page.locator("#ft0105-IT img")).toHaveCount(0);

    pass("IT: emoji fallback");

    await page.evaluate(() =>
        document.getElementById("ft0105-flag-host").remove()
    );

    expect(errors).toEqual([]);
    pass("No page errors");

    expect(checks).toBe(14);

    console.log("FLAG_CHECKS:", checks);
    console.log("PAGE_ERRORS:", errors.length);
    console.log("FT0105_BROWSER: PASS");
});
