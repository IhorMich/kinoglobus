"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const scenarios = [
    "empty",
    "http-503",
    "http-429",
    "network-abort",
    "invalid-json"
];

const emptyResult = {
    page: 1,
    results: [],
    total_pages: 0,
    total_results: 0
};

for (const scenario of scenarios) {

    test(`FT-01.06.13.3 ${scenario}`, async ({
        page, context
    }) => {

        test.setTimeout(120000);

        const errors = [];
        const warnings = [];
        const requests = [];

        let armed = false;
        let recovered = false;
        let checks = 0;

        const pass = name => {
            checks++;
            console.log("PASS:", name);
        };

        page.on("pageerror", error =>
            errors.push(error.message)
        );

        page.on("console", message => {
            if (
                message.type() === "warning" &&
                message.text().includes("country search")
            ) {
                warnings.push(message.text());
            }
        });

        await installHttpMock(context);

        await page.addInitScript(origin => {
            if (location.origin === origin) {
                localStorage.setItem(
                    "tmdbKey",
                    JSON.stringify("moven-test-key")
                );
            }
        }, LOCAL_ORIGIN);

        await page.route(
            "https://api.themoviedb.org/3/**",
            async route => {

                const url = new URL(
                    route.request().url()
                );

                if (
                    !armed ||
                    url.pathname !== "/3/discover/movie" ||
                    url.searchParams.get(
                        "with_origin_country"
                    ) !== "IT"
                ) {
                    return route.fallback();
                }

                requests.push({
                    phase: recovered ? "retry" : "failure",
                    scenario,
                    params: Object.fromEntries(
                        [...url.searchParams.entries()]
                            .filter(([key]) =>
                                key !== "api_key"
                            )
                    )
                });

                const headers = {
                    "access-control-allow-origin": "*",
                    "content-type": "application/json"
                };

                if (
                    recovered ||
                    scenario === "empty"
                ) {
                    return route.fulfill({
                        status: 200,
                        headers,
                        body: JSON.stringify(emptyResult)
                    });
                }

                if (scenario === "network-abort") {
                    return route.abort("failed");
                }

                if (scenario === "invalid-json") {
                    return route.fulfill({
                        status: 200,
                        headers,
                        body: '{"results":'
                    });
                }

                return route.fulfill({
                    status: Number(
                        scenario.split("-")[1]
                    ),
                    headers,
                    body: JSON.stringify({
                        success: false,
                        status_message: "Controlled failure"
                    })
                });
            }
        );

        try {

            const response = await page.goto("/", {
                waitUntil: "domcontentloaded"
            });

            expect(response.status()).toBe(200);

            await expect(
                page.locator("#kg-launch-splash")
            ).toHaveCount(0, {timeout:15000});

            await expect(
                page.locator("html")
            ).not.toHaveClass(/kg-launch-pending/);

            console.log("STARTUP_READINESS: PASS");

            pass("Application loaded");

            const button = page.locator(
                "#btn-spin-roulette"
            );

            const engine = page.locator("#go");
            const error = page.locator("#err");

            await page.locator("#explore-filter-toggle").click();
            {
const diagnosticFilter =
            page.locator("#country-filter-button");

        const filterGeometry = () =>
            diagnosticFilter.evaluate(el => {
                const r = el.getBoundingClientRect();
                const x = r.left + r.width / 2;
                const y = r.top + r.height / 2;
                const hit = document.elementFromPoint(x, y);

                return {
                    top: r.top,
                    bottom: r.bottom,
                    x,
                    y,
                    viewport: {
                        width: innerWidth,
                        height: innerHeight
                    },
                    scrollY,
                    hitTag: hit?.tagName,
                    hitId: hit?.id,
                    hitInside: !!hit && el.contains(hit),
                    htmlClass: document.documentElement.className
                };
            });

        console.log(
            "FILTER_BEFORE:",
            JSON.stringify(await filterGeometry())
        );

        await diagnosticFilter.evaluate(el => {
            el.scrollIntoView({
                block: "center",
                inline: "nearest",
                behavior: "instant"
            });
        });

        await expect.poll(
            async () => (await filterGeometry()).hitInside,
            {timeout: 10000}
        ).toBe(true);

        console.log(
            "FILTER_AFTER:",
            JSON.stringify(await filterGeometry())
        );

        await diagnosticFilter.click();

        console.log("CENTERED_FILTER_CLICK: PASS");
}

            // Exact selector from accepted Explore test.
            const italy = page.locator(
                "#country-filter-chips button"
            ).filter({
                hasText: /^Италия$/
            });

            await expect(italy).toHaveCount(1);
            await italy.click();

            await expect(italy).toHaveAttribute(
                "aria-pressed", "true"
            );

            pass("Italy selected through accepted selector");

            await expect(button).toBeEnabled();
            await expect(engine).toBeEnabled();

            pass("Initial controls enabled");

            // Observe actual search cycles, including
            // synchronous completion from cached null.
            await page.evaluate(() => {

                const engine =
                    document.getElementById("go");

                const error =
                    document.getElementById("err");

                const state = {
                    locks: 0,
                    unlocks: 0,
                    errorChanges: 0
                };

                window.__ftFailureCycles = state;

                const observer = new MutationObserver(
                    records => {
                        for (const record of records) {

                            if (
                                record.target === engine &&
                                record.attributeName ===
                                    "disabled"
                            ) {
                                if (
                                    record.oldValue === null
                                ) {
                                    state.locks++;
                                } else {
                                    state.unlocks++;
                                }
                            }

                            if (
                                record.target === error ||
                                error.contains(record.target)
                            ) {
                                state.errorChanges++;
                            }
                        }
                    }
                );

                observer.observe(engine, {
                    attributes: true,
                    attributeFilter: ["disabled"],
                    attributeOldValue: true
                });

                observer.observe(error, {
                    childList: true,
                    characterData: true,
                    subtree: true
                });
            });

            const cycles = () => page.evaluate(
                () => ({
                    ...window.__ftFailureCycles
                })
            );

            armed = true;

            await button.click();

            await expect.poll(
                () => requests.length,
                {timeout: 30000}
            ).toBeGreaterThan(0);

            pass("Controlled request intercepted");

            await expect(error).not.toHaveText("", {
                timeout: 30000
            });

            const firstMessage = (
                await error.textContent()
            ).trim();

            console.log(
                "FIRST_ERROR_MESSAGE:",
                firstMessage
            );

            const expectedMessages = {
                "empty":
                    "Подходящих фильмов не нашлось. Смягчите фильтры или сбросьте историю.",
                "http-503":
                    "TMDB недоступен, попробуйте ещё раз.",
                "http-429":
                    "Превышен лимит запросов TMDB. Попробуйте немного позже.",
                "network-abort":
                    "Ошибка соединения с TMDB. Проверьте интернет и повторите поиск.",
                "invalid-json":
                    "Не удалось получить корректные данные TMDB. Повторите поиск."
            };

            expect(firstMessage).toBe(
                expectedMessages[scenario]
            );

            pass("Error classification correct");

            await expect(button).toBeEnabled({
                timeout: 30000
            });

            await expect(engine).toBeEnabled();

            pass("Search controls unlocked");

            await expect.poll(
                () => page.evaluate(
                    () => window.MovenGlobe.isSpinning
                ),
                {timeout: 15000}
            ).toBe(false);

            pass("Globe is not stuck spinning");

            expect(errors).toEqual([]);

            pass("No uncaught JavaScript errors");

            const beforeRetry = requests.length;
            const beforeCycles = await cycles();

            console.log(
                "FIRST_CYCLES:",
                JSON.stringify(beforeCycles)
            );

            recovered = true;

            await button.click();

            await expect.poll(
                async () => (await cycles()).locks,
                {timeout: 30000}
            ).toBeGreaterThan(beforeCycles.locks);

            await expect.poll(
                async () => (await cycles()).unlocks,
                {timeout: 30000}
            ).toBeGreaterThan(beforeCycles.unlocks);

            await expect(button).toBeEnabled();
            await expect(engine).toBeEnabled();
            await expect(error).not.toHaveText("");

            pass("New retry cycle completed");

            const retryRequests =
                requests.length - beforeRetry;

            console.log(
                "RETRY_REQUESTS:",
                retryRequests
            );

            expect(retryRequests).toBe(
                2
            );

            await expect(error).toHaveText(
                expectedMessages.empty
            );

            pass("Retry sends new requests after every failure");

            console.log(
                "RETRY_NETWORK:",
                retryRequests > 0
                    ? "REQUEST_SENT"
                    : "NO_NEW_REQUEST"
            );

            console.log(
                "ERROR_CLASSIFICATION:",
                firstMessage.includes(
                    "Подходящих фильмов не нашлось"
                )
                    ? "NO_RESULTS_MESSAGE"
                    : "OTHER_MESSAGE"
            );

            console.log(
                "RETRY_ERROR_MESSAGE:",
                (await error.textContent()).trim()
            );

            console.log(
                "FINAL_CYCLES:",
                JSON.stringify(await cycles())
            );

            expect(errors).toEqual([]);

            pass("Retry has no uncaught errors");

            expect(checks).toBe(11);

            console.log("CHECKS:", checks);

            console.log(
                "FAILURE_DIAGNOSTIC: COMPLETE",
                scenario
            );

        } finally {

            console.log(
                "REQUESTS:",
                JSON.stringify(requests, null, 2)
            );

            console.log(
                "WARNINGS:",
                JSON.stringify(warnings)
            );

            console.log(
                "PAGE_ERRORS:",
                JSON.stringify(errors)
            );
        }
    });
}
