"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {performance} = require("node:perf_hooks");

const {
    createNetworkFaultController
} = require("./helpers/tmdb-network-faults.cjs");

const {
    createHttpFaultController
} = require("./helpers/tmdb-http-faults.cjs");

const {
    ORIGIN,
    API_KEY
} = require("./helpers/tmdb-http-mock.cjs");

const PATH = "/3/discover/movie";

function request(path = PATH, options = {}) {
    return {
        url: ORIGIN + path + "?" +
            new URLSearchParams({
                api_key: API_KEY,
                ...options
            })
    };
}

test("Delayed response preserves original payload", async () => {
    const mock = createNetworkFaultController();

    const expected = await mock.dispatch(request());

    mock.setFault(PATH, {
        type: "delay",
        delayMs: 100,
        times: 1
    });

    const start = performance.now();
    const actual = await mock.dispatch(request());

    assert.ok(performance.now() - start >= 90);
    assert.deepEqual(actual, expected);
    assert.equal(mock.getActiveFaults().length, 0);
});

test("Abort produces explicit transport instruction", async () => {
    const mock = createNetworkFaultController();

    mock.setFault(PATH, {
        type: "abort",
        times: 1
    });

    assert.deepEqual(
        await mock.dispatch(request()),
        {networkAbort: true}
    );

    assert.equal((await mock.dispatch(request())).status, 200);
});

test("Invalid JSON is not a valid HTTP error response", async () => {
    const mock = createNetworkFaultController();

    mock.setFault(PATH, {
        type: "invalid-json",
        times: 1
    });

    const response = await mock.dispatch(request());

    assert.equal(response.status, 200);
    assert.throws(() => JSON.parse(response.body), SyntaxError);

    const recovered = await mock.dispatch(request());

    assert.ok(Array.isArray(
        JSON.parse(recovered.body).results
    ));
});

test("Invalid response shape is valid JSON", async () => {
    const mock = createNetworkFaultController();

    mock.setFault(PATH, {
        type: "invalid-response-shape"
    });

    const response = await mock.dispatch(request());

    assert.equal(response.status, 200);

    const data = JSON.parse(response.body);

    assert.equal(data.results, null);
    assert.equal(typeof data.total_pages, "string");
    assert.ok(data.total_results < 0);
});

test("Network faults preserve authorization and validation", async () => {
    const mock = createNetworkFaultController();

    mock.setFault(PATH, {
        type: "abort",
        times: 1
    });

    assert.equal(
        (await mock.dispatch(
            request(PATH, {api_key: "invalid"})
        )).status,
        401
    );

    assert.equal(
        (await mock.dispatch(
            request(PATH, {page: "0"})
        )).status,
        400
    );

    assert.deepEqual(
        await mock.dispatch(request()),
        {networkAbort: true}
    );
});

test("HTTP faults take priority over network faults", async () => {
    const base = createHttpFaultController();
    const mock = createNetworkFaultController(base);

    base.setFault(PATH, {
        type: "http",
        status: 503,
        times: 1
    });

    mock.setFault(PATH, {
        type: "abort",
        times: 1
    });

    assert.equal((await mock.dispatch(request())).status, 503);

    assert.deepEqual(
        await mock.dispatch(request()),
        {networkAbort: true}
    );

    assert.equal((await mock.dispatch(request())).status, 200);
});

test("Network faults are isolated by endpoint and instance", async () => {
    const first = createNetworkFaultController();
    const second = createNetworkFaultController();

    first.setFault(PATH, {type: "abort"});

    assert.deepEqual(
        await first.dispatch(request()),
        {networkAbort: true}
    );

    assert.equal(
        (await first.dispatch(
            request("/3/discover/tv")
        )).status,
        200
    );

    assert.equal(
        (await second.dispatch(request())).status,
        200
    );
});

test("Concurrent requests consume finite faults exactly once", async () => {
    const mock = createNetworkFaultController();

    mock.setFault(PATH, {
        type: "abort",
        times: 2
    });

    const results = await Promise.all(
        Array.from({length: 5}, () =>
            mock.dispatch(request())
        )
    );

    assert.equal(
        results.filter(x => x.networkAbort).length,
        2
    );

    assert.equal(
        results.filter(x => x.status === 200).length,
        3
    );
});

test("Clear and reset restore network behavior", async () => {
    const mock = createNetworkFaultController();

    mock.setFault(PATH, {type: "abort"});

    mock.setFault("/3/discover/tv", {
        type: "invalid-json"
    });

    assert.equal(mock.clearFault(PATH), true);
    assert.equal((await mock.dispatch(request())).status, 200);

    mock.reset();

    assert.equal(mock.getActiveFaults().length, 0);

    const response = await mock.dispatch(
        request("/3/discover/tv")
    );

    assert.ok(Array.isArray(
        JSON.parse(response.body).results
    ));
});

test("Network fault configurations are validated", () => {
    const mock = createNetworkFaultController();

    for (const fault of [
        null,
        [],
        {},
        {type: "unknown"},
        {type: "delay"},
        {type: "delay", delayMs: 0},
        {type: "delay", delayMs: 30001},
        {type: "delay", delayMs: "100"},
        {type: "abort", times: 0},
        {type: "abort", delayMs: 100},
        {type: "invalid-json", unknown: true}
    ]) {
        assert.throws(() => mock.setFault(PATH, fault));
    }

    assert.throws(() =>
        mock.setFault("invalid", {type: "abort"})
    );

    assert.equal(mock.getActiveFaults().length, 0);
});

test("Network fault snapshots cannot mutate controller state", async () => {
    const mock = createNetworkFaultController();

    const config = {type: "abort", times: 1};

    mock.setFault(PATH, config);

    config.type = "invalid-json";

    const snapshot = mock.getActiveFaults();

    snapshot[0].remaining = 100;
    snapshot[0].type = "delay";

    assert.deepEqual(
        await mock.dispatch(request()),
        {networkAbort: true}
    );

    assert.equal(mock.getActiveFaults().length, 0);
});
