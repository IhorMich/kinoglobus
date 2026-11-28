"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");

const {
    createCatalogHttpMock
} = require("./helpers/tmdb-http-routes.cjs");

const {
    ORIGIN,
    API_KEY
} = require("./helpers/tmdb-http-mock.cjs");

const mock = createCatalogHttpMock();

async function request(path) {
    const separator = path.includes("?") ? "&" : "?";

    return mock.dispatch({
        url: `${ORIGIN}${path}${separator}api_key=${API_KEY}`
    });
}

const invalidPaths = [
    ["parent segment", "/3/unknown/../movie/910001"],
    ["current segment", "/3/./movie/910001"],
    ["encoded parent", "/3/unknown/%2e%2e/movie/910001"],
    ["encoded current", "/3/%2e/movie/910001"],
    ["mixed encoded parent", "/3/unknown/.%2e/movie/910001"],
    ["uppercase encoded parent", "/3/unknown/%2E%2E/movie/910001"],
    ["backslash", "/3\\movie\\910001"],
    ["double slash", "/3//movie/910001"],
    ["encoded slash", "/3/movie%2f910001"],
    ["encoded backslash", "/3/movie%5c910001"],
    ["tab normalization", "/3/mo\tvie/910001"],
    ["newline normalization", "/3/mo\nvie/910001"]
];

for (const [name, path] of invalidPaths) {
    test(`Raw URL rejects ${name}`, async () => {
        const response = await request(path);

        assert.equal(
            response.status,
            400,
            response.body
        );
    });
}

for (const media of ["movie", "tv"]) {
    test(`${media}: inherited locale keys rejected`, async () => {
        for (const language of [
            "constructor",
            "__proto__",
            "toString",
            "valueOf",
            "hasOwnProperty"
        ]) {
            const response = await request(
                `/3/discover/${media}?language=${language}`
            );

            assert.equal(
                response.status,
                400,
                `${language}: ${response.body}`
            );
        }
    });

    test(`${media}: supported locale normalization`, async () => {
        for (const language of [
            "ru-RU",
            "en-US",
            "RU-ru",
            "EN-us",
            "%20ru-RU%20"
        ]) {
            const response = await request(
                `/3/discover/${media}?language=${language}`
            );

            assert.equal(
                response.status,
                200,
                response.body
            );
        }
    });
}

test("Canonical movie URL remains valid", async () => {
    const response = await request("/3/movie/910001");

    assert.equal(response.status, 200);
    assert.equal(JSON.parse(response.body).id, 910001);
});

test("Canonical TV URL remains valid", async () => {
    const response = await request("/3/tv/920001");

    assert.equal(response.status, 200);
    assert.equal(JSON.parse(response.body).id, 920001);
});

test("Encoded search query remains valid", async () => {
    const response = await request(
        "/3/search/keyword?query=%20FRONTIER%20"
    );

    assert.equal(response.status, 200);

    assert.deepEqual(
        JSON.parse(response.body).results,
        [{id: 960001, name: "frontier"}]
    );
});

test("Path-like query values are not raw path segments", async () => {
    for (const query of [
        "../",
        "./",
        "a/b",
        "a\\b",
        "a%2fb"
    ]) {
        const response = await request(
            "/3/search/keyword?query=" +
            encodeURIComponent(query)
        );

        assert.equal(response.status, 200);
        assert.deepEqual(
            JSON.parse(response.body).results,
            []
        );
    }
});

test("Unknown canonical endpoint remains 404", async () => {
    const response = await request(
        "/3/unsupported_endpoint"
    );

    assert.equal(response.status, 404);
});

test("Invalid raw URL does not invoke registered handler", async () => {
    const {
        createHttpMock
    } = require("./helpers/tmdb-http-mock.cjs");

    const isolated = createHttpMock();

    let calls = 0;

    isolated.register(
        /^\/3\/boundary$/,
        () => {
            calls++;
            return {ok: true};
        }
    );

    const response = await isolated.dispatch({
        url: `${ORIGIN}/3/unknown/../boundary?api_key=${API_KEY}`
    });

    assert.equal(response.status, 400);
    assert.equal(calls, 0);
});
