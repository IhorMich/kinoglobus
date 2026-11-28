"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    createHttpMock,
    ORIGIN,
    API_KEY,
    TOKEN
} = require("./helpers/tmdb-http-mock.cjs");

function setup() {
    const mock = createHttpMock();

    mock.register(/^\/3\/fixture\/(\d+)$/, ({params, options}) => ({
        id: Number(params[0]),
        options
    }));

    mock.register(/^\/3\/missing$/, () => null);

    mock.register(/^\/3\/invalid$/, () => {
        throw new RangeError("Invalid fixture");
    });

    mock.register(/^\/3\/failure$/, () => {
        throw new Error("Internal fixture failure");
    });

    return mock;
}

function url(path, query = "") {
    return ORIGIN + path + "?api_key=" + API_KEY +
        (query ? "&" + query : "");
}

test("HTTP GET with query API key", async () => {
    const result = await setup().dispatch({
        url: url("/3/fixture/42", "page=2&language=en-US")
    });

    assert.equal(result.status, 200);

    assert.deepEqual(JSON.parse(result.body), {
        id: 42,
        options: {
            page: "2",
            language: "en-US"
        }
    });

    assert.match(
        result.headers["content-type"],
        /application\/json/
    );
});

test("HTTP Bearer authorization", async () => {
    const result = await setup().dispatch({
        url: ORIGIN + "/3/fixture/42",
        headers: {
            Authorization: "Bearer " + TOKEN
        }
    });

    assert.equal(result.status, 200);
});

for (const request of [
    {url: ORIGIN + "/3/fixture/42"},
    {url: ORIGIN + "/3/fixture/42?api_key=wrong"},
    {
        url: ORIGIN + "/3/fixture/42",
        headers: {authorization: "Bearer wrong"}
    },
    {
        url: url("/3/fixture/42"),
        headers: {authorization: "Bearer wrong"}
    }
]) {
    test("Reject invalid authorization", async () => {
        const result = await setup().dispatch(request);
        assert.equal(result.status, 401);
    });
}

for (const method of [
    "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"
]) {
    test("Reject unsupported method " + method, async () => {
        const result = await setup().dispatch({
            url: url("/3/fixture/42"),
            method
        });

        assert.equal(result.status, 405);
        assert.equal(result.headers.allow, "GET");
    });
}

for (const requestUrl of [
    "not-a-url",
    "https://example.invalid/3/fixture/42",
    "http://api.themoviedb.org/3/fixture/42",
    "https://api.themoviedb.org.evil.invalid/3/fixture/42",
    "https://user@api.themoviedb.org/3/fixture/42",
    ORIGIN + "/4/fixture/42",
    ORIGIN + "/3//fixture/42",
    ORIGIN + "/3/fixture/%34%32",
    url("/3/fixture/42") + "#fragment",
    url("/3/fixture/42", "page=1&page=2"),
    url("/3/fixture/42", "api_key=duplicate")
]) {
    test("Reject invalid or external URL", async () => {
        const result = await setup().dispatch({
            url: requestUrl
        });

        assert.equal(result.status, 400);
    });
}

test("Decode localized search query", async () => {
    const result = await setup().dispatch({
        url: url(
            "/3/fixture/42",
            "query=" + encodeURIComponent("Тестовый фильм")
        )
    });

    assert.equal(result.status, 200);

    assert.equal(
        JSON.parse(result.body).options.query,
        "Тестовый фильм"
    );
});

for (const [path, expected] of [
    ["/3/unknown", 404],
    ["/3/missing", 404],
    ["/3/invalid", 400],
    ["/3/failure", 500]
]) {
    test("HTTP status " + path, async () => {
        const result = await setup().dispatch({
            url: url(path)
        });

        assert.equal(result.status, expected);
        assert.equal(JSON.parse(result.body).success, false);
    });
}

test("Reject invalid and duplicate route registration", () => {
    const mock = setup();

    assert.throws(() => mock.register("invalid", () => {}));
    assert.throws(() => mock.register(/fixture/g, () => {}));
    assert.throws(() => mock.register(/^\/3\/fixture\/(\d+)$/, () => {}));
});

test("Separate HTTP mock instances", async () => {
    const first = setup();
    const second = createHttpMock();

    const request = {url: url("/3/fixture/42")};

    assert.equal((await first.dispatch(request)).status, 200);
    assert.equal((await second.dispatch(request)).status, 404);
});

test("HTTP response isolation", async () => {
    const mock = setup();
    const request = {url: url("/3/fixture/42")};

    const first = await mock.dispatch(request);

    first.body = "{}";
    first.headers["content-type"] = "changed";

    const second = await mock.dispatch(request);

    assert.equal(JSON.parse(second.body).id, 42);
    assert.match(second.headers["content-type"], /application\/json/);
});
