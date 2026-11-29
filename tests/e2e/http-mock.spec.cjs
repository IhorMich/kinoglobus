"use strict";

const {
    test,
    expect
} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock,
    LOCAL_ORIGIN
} = require("../helpers/playwright-http-mock.cjs");

const {
    ORIGIN,
    API_KEY,
    TOKEN
} = require("../helpers/tmdb-http-mock.cjs");

const {
    loadCatalog
} = require("../helpers/tmdb-mock.cjs");

const catalog = loadCatalog();

const FIXTURE_URL = LOCAL_ORIGIN + "/__http_mock_fixture__";

async function setup(context, page) {
    const control = await installHttpMock(context);

    await page.route(FIXTURE_URL, route =>
        route.fulfill({
            status: 200,
            contentType: "text/html",
            body: "<!doctype html><html><body>HTTP Mock fixture</body></html>"
        })
    );

    await page.goto(FIXTURE_URL);

    return control;
}

function api(path, options = {}) {
    return ORIGIN + "/3/" + path + "?" +
        new URLSearchParams({
            api_key: API_KEY,
            ...options
        });
}

async function request(page, url, options = {}) {
    return page.evaluate(async ({url, options}) => {
        const response = await fetch(url, options);

        return {
            status: response.status,
            body: await response.json()
        };
    }, {url, options});
}

test("HTTP Mock 01: local test server remains accessible", async ({
    context, page
}) => {
    const control = await setup(context, page);

    const response = await request(
        page,
        LOCAL_ORIGIN + "/__health"
    );

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ok");
    expect(control.getStats().local).toBe(1);
    expect(control.getStats().mocked).toBe(0);
});

test("HTTP Mock 02: browser movie details in Russian", async ({
    context, page
}) => {
    const control = await setup(context, page);

    const response = await request(
        page,
        api("movie/910001", {language: "ru-RU"})
    );

    expect(response.status).toBe(200);

    expect(response.body).toEqual(
        JSON.parse(JSON.stringify(
            catalog.getDetails("movie", 910001, {
                language: "ru-RU"
            })
        ))
    );

    expect(control.getStats().mocked).toBe(1);
    expect(control.getStats().blocked).toBe(0);
});

test("HTTP Mock 03: browser TV details in English", async ({
    context, page
}) => {
    const control = await setup(context, page);

    const response = await request(
        page,
        api("tv/920001", {language: "en-US"})
    );

    expect(response.status).toBe(200);

    expect(response.body).toEqual(
        JSON.parse(JSON.stringify(
            catalog.getDetails("tv", 920001, {
                language: "en-US"
            })
        ))
    );

    expect(control.getStats().mocked).toBe(1);
});

test("HTTP Mock 04: browser bearer authorization", async ({
    context, page
}) => {
    const control = await setup(context, page);

    const response = await request(
        page,
        ORIGIN + "/3/movie/910001",
        {
            headers: {
                authorization: "Bearer " + TOKEN
            }
        }
    );

    expect(response.status).toBe(200);
    expect(response.body.id).toBe(910001);
    expect(control.getStats().mocked).toBe(1);
});

test("HTTP Mock 05: invalid authorization returns 401", async ({
    context, page
}) => {
    const control = await setup(context, page);

    const response = await request(
        page,
        api("movie/910001", {api_key: "invalid-test-key"})
    );

    expect(response.status).toBe(401);
    expect(response.body.success).toBe(false);
    expect(control.getStats().mocked).toBe(1);
});

test("HTTP Mock 06: invalid parameters return 400", async ({
    context, page
}) => {
    await setup(context, page);

    const response = await request(
        page,
        api("discover/movie", {page: "0"})
    );

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
});

test("HTTP Mock 07: missing and unknown endpoints return 404", async ({
    context, page
}) => {
    const control = await setup(context, page);

    for (const path of [
        "movie/999999999",
        "list/959999",
        "unknown_endpoint"
    ]) {
        const response = await request(page, api(path));

        expect(response.status).toBe(404);
        expect(response.body.success).toBe(false);
    }

    expect(control.getStats().mocked).toBe(3);
});

test("HTTP Mock 08: external HTTP resources are blocked", async ({
    context, page
}) => {
    const control = await setup(context, page);

    for (const url of [
        "https://example.invalid/test",
        "https://image.tmdb.org/t/p/w342/fixture.jpg",
        "https://api.themoviedb.org.example.invalid/3/movie/910001"
    ]) {
        const result = await page.evaluate(async url => {
            try {
                await fetch(url);
                return "unexpected-success";
            } catch {
                return "blocked";
            }
        }, url);

        expect(result).toBe("blocked");
    }

    expect(control.getStats().blocked).toBe(3);
    expect(control.getStats().mocked).toBe(0);
});

test("HTTP Mock 09: browser response mutation is isolated", async ({
    context, page
}) => {
    await setup(context, page);

    const url = api("movie/910001");

    const first = await request(page, url);

    expect(first.status).toBe(200);

    const original = first.body.title;

    await page.evaluate(async url => {
        const response = await fetch(url);
        const data = await response.json();

        data.title = "MUTATED";
        window.__mutatedFixture = data;
    }, url);

    const second = await request(page, url);

    expect(second.status).toBe(200);
    expect(second.body.title).toBe(original);
});

test("HTTP Mock 10: interception covers another page", async ({
    context, page
}) => {
    const control = await setup(context, page);

    const second = await context.newPage();

    await second.route(FIXTURE_URL, route =>
        route.fulfill({
            status: 200,
            contentType: "text/html",
            body: "<html><body>Second page</body></html>"
        })
    );

    await second.goto(FIXTURE_URL);

    const response = await request(
        second,
        api("person/930001")
    );

    expect(response.status).toBe(200);
    expect(response.body.id).toBe(930001);
    expect(control.getStats().mocked).toBe(1);

    await second.close();
});

test("HTTP Mock 11: browser context counters are isolated", async ({
    diagnosticContext, context, page
}) => {
    const first = await setup(context, page);

    await request(page, api("movie/910001"));

    const another = await diagnosticContext({
        serviceWorkers: "block"
    });

    try {
        const second = await installHttpMock(another);

        expect(first.getStats().mocked).toBe(1);

        expect(second.getStats()).toEqual({
            local: 0,
            mocked: 0,
            preflight: 0,
            blocked: 0
        });

        const anotherPage = await another.newPage();

        await anotherPage.route(FIXTURE_URL, route =>
            route.fulfill({
                status: 200,
                contentType: "text/html",
                body: "<html><body>Independent context</body></html>"
            })
        );

        await anotherPage.goto(FIXTURE_URL);

        const response = await request(
            anotherPage,
            api("tv/920001")
        );

        expect(response.status).toBe(200);
        expect(second.getStats().mocked).toBe(1);
        expect(first.getStats().mocked).toBe(1);
    } finally {
        await another.close();
    }
});

test("HTTP Mock 12: browser Discover sorting and pagination", async ({
    context, page
}) => {
    const control = await setup(context, page);

    const ids = [];
    const ratings = [];

    for (const pageNumber of ["1", "2"]) {
        const response = await request(
            page,
            api("discover/movie", {
                language: "ru-RU",
                sort_by: "vote_average.desc",
                page: pageNumber
            })
        );

        expect(response.status).toBe(200);
        expect(response.body.page).toBe(Number(pageNumber));

        for (const item of response.body.results) {
            ids.push(item.id);
            ratings.push(item.vote_average);
        }
    }

    expect(ids.length).toBe(
        catalog.filterDiscover("movie").length
    );

    expect(new Set(ids).size).toBe(ids.length);

    for (let i = 1; i < ratings.length; i++) {
        expect(ratings[i-1]).toBeGreaterThanOrEqual(ratings[i]);
    }

    expect(control.getStats().mocked).toBe(2);
});
