"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock,
    LOCAL_ORIGIN
} = require("../helpers/playwright-http-mock.cjs");

const {
    createHttpFaultController
} = require("../helpers/tmdb-http-faults.cjs");

const {
    createNetworkFaultController
} = require("../helpers/tmdb-network-faults.cjs");

const {
    ORIGIN,
    API_KEY
} = require("../helpers/tmdb-http-mock.cjs");

const PATH = "/3/discover/movie";
const URL = ORIGIN + PATH + "?" +
    new URLSearchParams({api_key: API_KEY});

async function setup(context, page) {
    const http = createHttpFaultController();
    const mock = createNetworkFaultController(http);

    const control = await installHttpMock(context, {mock});

    const fixture = LOCAL_ORIGIN + "/__network_fixture__";

    await page.route(fixture, route =>
        route.fulfill({
            status: 200,
            contentType: "text/html",
            body: "<!doctype html><html><body>Network fixture</body></html>"
        })
    );

    await page.goto(fixture);

    return {http, mock, control};
}

async function recovered(page) {
    const result = await page.evaluate(async url => {
        const response = await fetch(url);
        const data = await response.json();

        return {
            status: response.status,
            valid: Array.isArray(data.results)
        };
    }, URL);

    expect(result).toEqual({
        status: 200,
        valid: true
    });
}

test("NET-TIMEOUT: browser aborts delayed response", async ({
    context, page
}) => {
    const {mock, control} = await setup(context, page);

    mock.setFault(PATH, {
        type: "delay",
        delayMs: 12000,
        times: 1
    });

    const result = await page.evaluate(async url => {
        const controller = new AbortController();

        const timer = setTimeout(
            () => controller.abort(),
            500
        );

        try {
            await fetch(url, {
                signal: controller.signal
            });

            return "unexpected-success";
        } catch (error) {
            return error.name;
        } finally {
            clearTimeout(timer);
        }
    }, URL);

    expect(result).toBe("AbortError");

    expect(control.getStats().mocked).toBe(1);
    expect(mock.getActiveFaults()).toHaveLength(0);

    await recovered(page);
});

test("NET-ABORT: transport rejects fetch", async ({
    context, page
}) => {
    const {mock} = await setup(context, page);

    mock.setFault(PATH, {
        type: "abort",
        times: 1
    });

    const result = await page.evaluate(async url => {
        try {
            await fetch(url);
            return "unexpected-success";
        } catch (error) {
            return error.name;
        }
    }, URL);

    expect(result).toBe("TypeError");

    await recovered(page);
});

test("NET-JSON: browser JSON parsing fails", async ({
    context, page
}) => {
    const {mock} = await setup(context, page);

    mock.setFault(PATH, {
        type: "invalid-json",
        times: 1
    });

    const result = await page.evaluate(async url => {
        const response = await fetch(url);

        try {
            await response.json();

            return {
                status: response.status,
                error: null
            };
        } catch (error) {
            return {
                status: response.status,
                error: error.name
            };
        }
    }, URL);

    expect(result).toEqual({
        status: 200,
        error: "SyntaxError"
    });

    await recovered(page);
});

test("NET-SHAPE: malformed structure reaches browser", async ({
    context, page
}) => {
    const {mock} = await setup(context, page);

    mock.setFault(PATH, {
        type: "invalid-response-shape",
        times: 1
    });

    const result = await page.evaluate(async url => {
        const response = await fetch(url);

        return {
            status: response.status,
            body: await response.json()
        };
    }, URL);

    expect(result.status).toBe(200);
    expect(result.body.results).toBeNull();
    expect(typeof result.body.total_pages).toBe("string");
    expect(result.body.total_results).toBeLessThan(0);

    await recovered(page);
});

test("NET-OFFLINE: browser offline and online recovery", async ({
    context, page
}) => {
    await setup(context, page);

    const health = LOCAL_ORIGIN + "/__health";

    await context.setOffline(true);

    try {
        const result = await page.evaluate(async url => {
            let failed = false;

            try {
                await fetch(url, {cache: "no-store"});
            } catch {
                failed = true;
            }

            return {
                online: navigator.onLine,
                failed
            };
        }, health);

        expect(result).toEqual({
            online: false,
            failed: true
        });
    } finally {
        await context.setOffline(false);
    }

    const online = await page.evaluate(async url => {
        const response = await fetch(url, {
            cache: "no-store"
        });

        return {
            online: navigator.onLine,
            status: response.status
        };
    }, health);

    expect(online).toEqual({
        online: true,
        status: 200
    });

    await recovered(page);
});

test("HTTP Retry-After is accessible through browser CORS", async ({
    context, page
}) => {
    const {http} = await setup(context, page);

    for (const status of [429, 503]) {
        http.setFault(PATH, {
            type: "http",
            status,
            retryAfter: 15,
            times: 1
        });

        const result = await page.evaluate(async url => {
            const response = await fetch(url);

            return {
                status: response.status,
                retryAfter: response.headers.get("retry-after")
            };
        }, URL);

        expect(result).toEqual({
            status,
            retryAfter: "15"
        });
    }

    await recovered(page);
});
