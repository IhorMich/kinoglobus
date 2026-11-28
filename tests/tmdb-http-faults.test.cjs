"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");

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

for (const status of [401, 404, 429, 500, 503]) {
    test(`Injected HTTP ${status}`, async () => {
        const mock = createHttpFaultController();

        mock.setFault(PATH, {
            type: "http",
            status
        });

        const response = await mock.dispatch(request());

        assert.equal(response.status, status);

        const body = JSON.parse(response.body);

        assert.equal(body.success, false);
        assert.equal(typeof body.status_message, "string");
        assert.equal(response.headers["cache-control"], "no-store");

        if (status === 429) {
            assert.equal(response.headers["retry-after"], "30");
        } else {
            assert.equal(response.headers["retry-after"], undefined);
        }
    });
}

test("Custom Retry-After for HTTP 429 and 503", async () => {
    const mock = createHttpFaultController();

    for (const status of [429, 503]) {
        mock.setFault(PATH, {
            type: "http",
            status,
            retryAfter: 15
        });

        const response = await mock.dispatch(request());

        assert.equal(response.status, status);
        assert.equal(response.headers["retry-after"], "15");
    }
});

test("One-shot fault restores successful response", async () => {
    const mock = createHttpFaultController();

    mock.setFault(PATH, {
        type: "http",
        status: 500,
        times: 1
    });

    assert.equal((await mock.dispatch(request())).status, 500);
    assert.equal((await mock.dispatch(request())).status, 200);
    assert.equal(mock.getActiveFaults().length, 0);
});

test("Finite fault count under concurrent requests", async () => {
    const mock = createHttpFaultController();

    mock.setFault(PATH, {
        type: "http",
        status: 503,
        times: 2
    });

    const results = await Promise.all(
        Array.from({length: 5}, () =>
            mock.dispatch(request())
        )
    );

    assert.equal(
        results.filter(x => x.status === 503).length,
        2
    );

    assert.equal(
        results.filter(x => x.status === 200).length,
        3
    );
});

test("Persistent fault and explicit recovery", async () => {
    const mock = createHttpFaultController();

    mock.setFault(PATH, {
        type: "http",
        status: 429
    });

    for (let i = 0; i < 3; i++) {
        assert.equal(
            (await mock.dispatch(request())).status,
            429
        );
    }

    assert.equal(mock.clearFault(PATH), true);
    assert.equal((await mock.dispatch(request())).status, 200);
});

test("Fault affects only selected endpoint", async () => {
    const mock = createHttpFaultController();

    mock.setFault(PATH, {
        type: "http",
        status: 500
    });

    assert.equal((await mock.dispatch(request())).status, 500);

    assert.equal(
        (await mock.dispatch(
            request("/3/discover/tv")
        )).status,
        200
    );

    assert.equal(
        (await mock.dispatch(
            request("/3/movie/910001")
        )).status,
        200
    );
});

test("Fault does not override existing validation", async () => {
    const mock = createHttpFaultController();

    mock.setFault(PATH, {
        type: "http",
        status: 503,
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

    assert.equal(
        (await mock.dispatch(
            request("/3/unknown_endpoint")
        )).status,
        404
    );

    assert.equal((await mock.dispatch(request())).status, 503);
    assert.equal((await mock.dispatch(request())).status, 200);
});

test("Fault reset restores all affected endpoints", async () => {
    const mock = createHttpFaultController();

    for (const path of [PATH, "/3/discover/tv"]) {
        mock.setFault(path, {
            type: "http",
            status: 500
        });
    }

    assert.equal(mock.getActiveFaults().length, 2);

    mock.reset();

    assert.equal(mock.getActiveFaults().length, 0);

    for (const path of [PATH, "/3/discover/tv"]) {
        assert.equal(
            (await mock.dispatch(request(path))).status,
            200
        );
    }
});

test("Fault controller instances are isolated", async () => {
    const first = createHttpFaultController();
    const second = createHttpFaultController();

    first.setFault(PATH, {
        type: "http",
        status: 429
    });

    assert.equal((await first.dispatch(request())).status, 429);
    assert.equal((await second.dispatch(request())).status, 200);
});

test("Fault configuration and snapshots are isolated", async () => {
    const mock = createHttpFaultController();

    const config = {
        type: "http",
        status: 500,
        times: 2
    };

    mock.setFault(PATH, config);

    config.status = 200;

    const snapshot = mock.getActiveFaults();

    snapshot[0].status = 200;
    snapshot[0].remaining = 0;

    assert.equal((await mock.dispatch(request())).status, 500);
    assert.equal((await mock.dispatch(request())).status, 500);
    assert.equal((await mock.dispatch(request())).status, 200);
});

test("Invalid fault configurations are rejected", () => {
    const mock = createHttpFaultController();

    for (const fault of [
        null,
        [],
        {},
        {type: "delay", status: 500},
        {type: "http", status: 200},
        {type: "http", status: 418},
        {type: "http", status: "500"},
        {type: "http", status: 500, times: 0},
        {type: "http", status: 500, times: -1},
        {type: "http", status: 500, times: 1.5},
        {type: "http", status: 429, retryAfter: -1},
        {type: "http", status: 429, retryAfter: "30"},
        {type: "http", status: 500, retryAfter: 30},
        {type: "http", status: 500, unknown: true}
    ]) {
        assert.throws(() => mock.setFault(PATH, fault));
    }

    for (const path of [
        "",
        "discover/movie",
        "https://example.invalid/3/discover/movie",
        "/3//discover/movie",
        "/3/discover/movie?page=1"
    ]) {
        assert.throws(() => mock.setFault(path, {
            type: "http",
            status: 500
        }));
    }

    assert.equal(mock.getActiveFaults().length, 0);
});
