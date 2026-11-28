"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");

const {
    createNetworkFaultController
} = require("./helpers/tmdb-network-faults.cjs");

const {
    ORIGIN,
    API_KEY
} = require("./helpers/tmdb-http-mock.cjs");

const path = "/3/discover/movie";
const otherPath = "/3/discover/tv";

function request(controller, pathname = path) {
    return controller.dispatch({
        url: `${ORIGIN}${pathname}?api_key=${API_KEY}`
    });
}

function configure(controller, options = {}) {
    controller.setFault(path, {
        type: "empty-body",
        ...options
    });
}

test("Empty body preserves HTTP 200 and headers", async () => {
    const controller = createNetworkFaultController();

    const normal = await request(controller);

    configure(controller);

    const response = await request(controller);

    assert.equal(normal.status, 200);
    assert.equal(response.status, 200);
    assert.deepEqual(response.headers, normal.headers);
    assert.equal(response.body, "");
    assert.equal(Buffer.byteLength(response.body), 0);
    assert.notEqual(response.networkAbort, true);
});

test("Empty body is not an empty JSON result", async () => {
    const controller = createNetworkFaultController();

    configure(controller);

    const response = await request(controller);

    assert.equal(response.status, 200);

    assert.throws(
        () => JSON.parse(response.body),
        SyntaxError
    );
});

test("Empty body one-shot recovery", async () => {
    const controller = createNetworkFaultController();

    configure(controller, {times: 1});

    const first = await request(controller);
    const second = await request(controller);

    assert.equal(first.body, "");
    assert.equal(second.status, 200);
    assert.ok(
        Array.isArray(JSON.parse(second.body).results)
    );
});

test("Empty body endpoint isolation", async () => {
    const controller = createNetworkFaultController();

    configure(controller);

    const affected = await request(controller);
    const unaffected = await request(controller, otherPath);

    assert.equal(affected.body, "");
    assert.equal(unaffected.status, 200);

    assert.ok(
        Array.isArray(
            JSON.parse(unaffected.body).results
        )
    );
});

test("Empty body controller isolation", async () => {
    const first = createNetworkFaultController();
    const second = createNetworkFaultController();

    configure(first);

    assert.equal(
        (await request(first)).body,
        ""
    );

    assert.ok(
        Array.isArray(
            JSON.parse(
                (await request(second)).body
            ).results
        )
    );
});

test("Empty body concurrent finite fault count", async () => {
    const controller = createNetworkFaultController();

    configure(controller, {times: 2});

    const responses = await Promise.all(
        Array.from(
            {length: 5},
            () => request(controller)
        )
    );

    assert.equal(
        responses.filter(row => row.body === "").length,
        2
    );

    assert.equal(
        responses.filter(row => row.body !== "").length,
        3
    );

    assert.ok(
        responses.every(row => row.status === 200)
    );
});

test("Empty body preserves authentication errors", async () => {
    const controller = createNetworkFaultController();

    configure(controller, {times: 1});

    const unauthorized = await controller.dispatch({
        url: `${ORIGIN}${path}`
    });

    assert.equal(unauthorized.status, 401);
    assert.notEqual(unauthorized.body, "");

    const authorized = await request(controller);

    assert.equal(authorized.status, 200);
    assert.equal(authorized.body, "");
});

test("Empty body preserves invalid parameter errors", async () => {
    const controller = createNetworkFaultController();

    configure(controller, {times: 1});

    const invalid = await controller.dispatch({
        url: `${ORIGIN}${path}?api_key=${API_KEY}&page=0`
    });

    assert.equal(invalid.status, 400);
    assert.notEqual(invalid.body, "");

    assert.equal(
        (await request(controller)).body,
        ""
    );
});

test("Empty body rejects invalid configuration", () => {
    const controller = createNetworkFaultController();

    for (const options of [
        {times: 0},
        {times: -1},
        {times: 1.5},
        {delayMs: 100},
        {unexpected: true}
    ]) {
        assert.throws(
            () => configure(controller, options)
        );
    }
});

test("Empty body clear and reset recovery", async () => {
    const controller = createNetworkFaultController();

    configure(controller);

    assert.equal(
        (await request(controller)).body,
        ""
    );

    controller.clearFault(path);

    assert.notEqual(
        (await request(controller)).body,
        ""
    );

    configure(controller);
    controller.reset();

    assert.notEqual(
        (await request(controller)).body,
        ""
    );
});
