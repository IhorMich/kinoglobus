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
    ORIGIN,
    API_KEY
} = require("../helpers/tmdb-http-mock.cjs");

const PATH = "/3/discover/movie";

async function setup(context, page) {
    const mock = createHttpFaultController();

    const control = await installHttpMock(context, {mock});

    const fixture = LOCAL_ORIGIN + "/__fault_fixture__";

    await page.route(fixture, route =>
        route.fulfill({
            status: 200,
            contentType: "text/html",
            body: "<!doctype html><html><body>Fault fixture</body></html>"
        })
    );

    await page.goto(fixture);

    return {mock, control};
}

async function request(page, pathname = PATH) {
    const url = ORIGIN + pathname + "?" +
        new URLSearchParams({api_key: API_KEY});

    return page.evaluate(async url => {
        const response = await fetch(url);

        return {
            status: response.status,
            ok: response.ok,
            retryAfter: response.headers.get("retry-after"),
            body: await response.json()
        };
    }, url);
}

for (const status of [401, 404, 429, 500, 503]) {
    test(`Browser injected HTTP ${status}`, async ({
        context, page
    }) => {
        const {mock, control} = await setup(context, page);

        mock.setFault(PATH, {
            type: "http",
            status,
            times: 1
        });

        const response = await request(page);

        expect(response.status).toBe(status);
        expect(response.ok).toBe(false);
        expect(response.body.success).toBe(false);

        const recovered = await request(page);

        expect(recovered.status).toBe(200);
        expect(recovered.ok).toBe(true);
        expect(Array.isArray(recovered.body.results)).toBe(true);

        expect(control.getStats().mocked).toBe(2);
        expect(control.getStats().blocked).toBe(0);
    });
}

test("Browser fault does not affect other endpoints", async ({
    context, page
}) => {
    const {mock} = await setup(context, page);

    mock.setFault(PATH, {
        type: "http",
        status: 503
    });

    expect((await request(page)).status).toBe(503);

    expect(
        (await request(page, "/3/discover/tv")).status
    ).toBe(200);

    mock.reset();

    expect((await request(page)).status).toBe(200);
});
