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
    API_KEY,
    TOKEN
} = require("../helpers/tmdb-http-mock.cjs");

const PATH = "/3/discover/movie";

function api(path = PATH, options = {}) {
    return ORIGIN + path + "?" +
        new URLSearchParams({
            api_key: API_KEY,
            ...options
        });
}

async function setup(context, page) {
    const http = createHttpFaultController();
    const mock = createNetworkFaultController(http);

    const control = await installHttpMock(context, {mock});

    const fixture = LOCAL_ORIGIN + "/__journal_fixture__";

    await page.route(fixture, route =>
        route.fulfill({
            status: 200,
            contentType: "text/html",
            body: "<!doctype html><html><body>Journal fixture</body></html>"
        })
    );

    await page.goto(fixture);

    return {http, mock, control};
}

async function request(page, url, options = {}) {
    return page.evaluate(async ({url, options}) => {
        try {
            const response = await fetch(url, options);

            return {
                status: response.status,
                body: await response.text()
            };
        } catch (error) {
            return {error: error.name};
        }
    }, {url, options});
}

test("JOURNAL-01: records request order and HTTP status", async ({
    context, page
}) => {
    const {control} = await setup(context, page);

    await request(page, api());
    await request(page, api(PATH, {page: "0"}));
    await request(page, api(PATH, {api_key: "invalid"}));
    await request(page, api("/3/movie/999999999"));

    const journal = control.getJournal();

    expect(journal.map(x => x.sequence))
        .toEqual([1, 2, 3, 4]);

    expect(journal.map(x => x.status))
        .toEqual([200, 400, 401, 404]);

    expect(journal.every(x =>
        x.method === "GET" &&
        x.origin === ORIGIN &&
        x.outcome === "mocked"
    )).toBe(true);
});

test("JOURNAL-02: credentials and query values are excluded", async ({
    context, page
}) => {
    const {control} = await setup(context, page);

    const marker = "PRIVATE_QUERY_MARKER_123";

    await request(page, api("/3/search/movie", {
        query: marker
    }));

    await request(
        page,
        ORIGIN + "/3/movie/910001",
        {
            headers: {
                authorization: "Bearer " + TOKEN
            }
        }
    );

    const journal = control.getJournal();
    const serialized = JSON.stringify(journal);

    expect(serialized).not.toContain(API_KEY);
    expect(serialized).not.toContain(TOKEN);
    expect(serialized).not.toContain(marker);
    expect(serialized).not.toContain("authorization");
    expect(serialized).not.toContain("api_key");

    expect(journal.filter(x => x.outcome === "mocked"))
        .toHaveLength(2);
});

test("JOURNAL-03: records injected HTTP and network faults", async ({
    context, page
}) => {
    const {http, mock, control} = await setup(context, page);

    http.setFault(PATH, {
        type: "http",
        status: 429,
        times: 1
    });

    expect((await request(page, api())).status).toBe(429);

    mock.setFault(PATH, {
        type: "abort",
        times: 1
    });

    expect((await request(page, api())).error).toBe("TypeError");

    expect((await request(page, api())).status).toBe(200);

    expect(control.getJournal().map(x => [
        x.outcome, x.status
    ])).toEqual([
        ["mocked", 429],
        ["network-abort", null],
        ["mocked", 200]
    ]);
});

test("JOURNAL-04: snapshots and journal reset are isolated", async ({
    context, page
}) => {
    const {control} = await setup(context, page);

    await request(page, api());

    const snapshot = control.getJournal();

    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot[0])).toBe(true);

    expect(() => {
        snapshot[0].status = 500;
    }).toThrow();

    expect(control.getJournal()[0].status).toBe(200);

    control.clearJournal();

    expect(control.getJournal()).toHaveLength(0);
    expect(snapshot).toHaveLength(1);

    await request(page, api());

    expect(control.getJournal()).toHaveLength(1);
    expect(control.getJournal()[0].sequence).toBe(2);
    expect(control.getStats().mocked).toBe(2);
});

test("ISO-01: unknown endpoint has no external fallback", async ({
    context, page
}) => {
    const {control} = await setup(context, page);

    const response = await request(
        page,
        api("/3/unknown_endpoint")
    );

    expect(response.status).toBe(404);
    expect(JSON.parse(response.body).success).toBe(false);

    expect(control.getJournal()).toEqual([
        {
            sequence: 1,
            method: "GET",
            origin: ORIGIN,
            pathname: "/3/unknown_endpoint",
            outcome: "mocked",
            status: 404
        }
    ]);

    expect(control.getStats().local).toBe(0);
});

test("ISO-02: external image resource is intercepted", async ({
    context, page
}) => {
    const {control} = await setup(context, page);

    const imageUrl =
        "https://image.tmdb.org/t/p/w342/fixture.jpg";

    const [failedRequest] = await Promise.all([
        page.waitForEvent("requestfailed", {
            predicate: request =>
                request.url() === imageUrl &&
                request.resourceType() === "image",
            timeout: 10000
        }),
        page.evaluate(url => {
            const image = new Image();
            image.id = "iso-02-image";
            image.src = url;
            document.body.appendChild(image);
        }, imageUrl)
    ]);

    expect(failedRequest.url()).toBe(imageUrl);
    expect(failedRequest.method()).toBe("GET");
    expect(failedRequest.resourceType()).toBe("image");
    expect(failedRequest.failure()).not.toBeNull();
    expect(failedRequest.failure().errorText).toBeTruthy();
    expect(await failedRequest.response()).toBeNull();
    expect(failedRequest.redirectedFrom()).toBeNull();
    expect(failedRequest.redirectedTo()).toBeNull();

    await expect(page.locator("#iso-02-image"))
        .toHaveAttribute("src", imageUrl);

    expect(await page.locator("#iso-02-image").evaluate(
        image => image.naturalWidth
    )).toBe(0);

    expect(control.getJournal()).toEqual([
        {
            sequence: 1,
            method: "GET",
            origin: "https://image.tmdb.org",
            pathname: null,
            outcome: "blocked",
            status: null
        }
    ]);

    expect(control.getStats()).toEqual({
        local: 0,
        mocked: 0,
        preflight: 0,
        blocked: 1
    });
});

test("ISO-03: external script resource is intercepted", async ({
    context, page
}) => {
    const {control} = await setup(context, page);

    const result = await page.evaluate(() =>
        new Promise(resolve => {
            const script = document.createElement("script");

            script.onload = () => resolve("loaded");
            script.onerror = () => resolve("blocked");

            script.src = "https://example.invalid/test.js";

            document.head.appendChild(script);
        })
    );

    expect(result).toBe("blocked");
    expect(control.getStats().blocked).toBe(1);
    expect(control.getJournal()[0].outcome).toBe("blocked");
});

test("ISO-04: local requests and external requests are distinguished", async ({
    context, page
}) => {
    const {control} = await setup(context, page);

    expect((await request(
        page, LOCAL_ORIGIN + "/__health"
    )).status).toBe(200);

    expect((await request(
        page, "https://example.invalid/test"
    )).error).toBe("TypeError");

    expect((await request(page, api())).status).toBe(200);

    expect(control.getJournal().map(x => x.outcome))
        .toEqual([
            "local-continued",
            "blocked",
            "mocked"
        ]);

    expect(control.getStats().local).toBe(1);
    expect(control.getStats().blocked).toBe(1);
    expect(control.getStats().mocked).toBe(1);
});

test("ISO-05: journal and faults do not leak across contexts", async ({
    diagnosticContext, context, page
}) => {
    const first = await setup(context, page);

    first.http.setFault(PATH, {
        type: "http",
        status: 503
    });

    expect((await request(page, api())).status).toBe(503);

    const another = await diagnosticContext({
        serviceWorkers: "block"
    });

    try {
        const secondPage = await another.newPage();
        const second = await setup(another, secondPage);

        expect(second.control.getJournal()).toHaveLength(0);

        expect((await request(secondPage, api())).status)
            .toBe(200);

        expect(second.control.getJournal()[0].status)
            .toBe(200);

        expect(first.control.getJournal()[0].status)
            .toBe(503);

        expect(second.mock.getActiveFaults()).toHaveLength(0);
        expect(second.http.getActiveFaults()).toHaveLength(0);
    } finally {
        await another.close();
    }
});
