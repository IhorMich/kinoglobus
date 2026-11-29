"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {EventEmitter} = require("node:events");

const {
    sanitize,
    registerJournal,
    collectDiagnostics
} = require("./helpers/playwright-diagnostics.cjs");

function setup() {
    const page = new EventEmitter();
    const context = new EventEmitter();

    context.pages = () => [page];

    const diagnostics = collectDiagnostics(context);

    return {context, page, diagnostics};
}

function request(url) {
    return {
        url: () => url,
        method: () => "GET",
        resourceType: () => "fetch",
        failure: () => ({
            errorText: "net::ERR_FAILED"
        })
    };
}

test("Console levels and page errors retained", () => {
    const {page, diagnostics} = setup();

    page.emit("console", {
        type: () => "warning",
        text: () => "warning fixture"
    });

    page.emit("pageerror", new Error("fixture error"));

    const events = diagnostics.snapshot().console.events;

    assert.equal(events.length, 2);
    assert.equal(events[0].level, "warning");
    assert.equal(events[1].type, "pageerror");

    diagnostics.dispose();
});

test("Additional pages are observed", () => {
    const {context, diagnostics} = setup();
    const another = new EventEmitter();

    context.emit("page", another);

    another.emit("pageerror", new Error("second page"));

    assert.equal(
        diagnostics.snapshot().console.events[0].page,
        2
    );

    diagnostics.dispose();
});

test("Network events retain status and failure", () => {
    const {context, diagnostics} = setup();

    const req = request(
        "https://example.invalid/path?secret=private"
    );

    context.emit("request", req);

    context.emit("response", {
        request: () => req,
        status: () => 503
    });

    context.emit("requestfailed", req);

    const events = diagnostics.snapshot().network.events;

    assert.equal(events.length, 3);
    assert.equal(events[1].status, 503);
    assert.equal(events[2].type, "requestfailed");

    assert.ok(
        !JSON.stringify(events).includes("private")
    );

    diagnostics.dispose();
});

test("Existing mock journal reused", () => {
    const {context, diagnostics} = setup();

    registerJournal(context, {
        getJournal: () => [{
            sequence: 1,
            method: "GET",
            origin: "https://api.themoviedb.org",
            pathname: "/3/discover/movie",
            outcome: "mocked",
            status: 429
        }],
        getStats: () => ({mocked: 1})
    });

    const network = diagnostics.snapshot().network;

    assert.equal(network.mockAvailable, true);
    assert.equal(network.mockJournal[0].status, 429);
    assert.equal(network.mockStats.mocked, 1);

    diagnostics.dispose();
});

test("Unavailable mock is explicitly identified", () => {
    const {diagnostics} = setup();

    const network = diagnostics.snapshot().network;

    assert.equal(network.mockAvailable, false);
    assert.equal(network.mockStats, null);
    assert.deepEqual(network.mockJournal, []);

    diagnostics.dispose();
});

test("Diagnostic contexts remain isolated", () => {
    const first = setup();
    const second = setup();

    first.page.emit(
        "pageerror", new Error("first only")
    );

    assert.equal(
        first.diagnostics.snapshot().console.events.length,
        1
    );

    assert.equal(
        second.diagnostics.snapshot().console.events.length,
        0
    );

    first.diagnostics.dispose();
    second.diagnostics.dispose();
});

test("Known credential patterns are redacted", () => {
    const value = sanitize(
        "Bearer PRIVATE_TOKEN " +
        "api_key=PRIVATE_KEY " +
        "password=PRIVATE_PASSWORD " +
        "https://example.invalid/?q=PRIVATE_QUERY"
    );

    for (const marker of [
        "PRIVATE_TOKEN",
        "PRIVATE_KEY",
        "PRIVATE_PASSWORD",
        "PRIVATE_QUERY"
    ]) {
        assert.ok(!value.includes(marker));
    }
});

test("Diagnostic buffers are bounded", () => {
    const {page, diagnostics} = setup();

    for (let i = 0; i < 1010; i++) {
        page.emit("console", {
            type: () => "log",
            text: () => "x".repeat(3000)
        });
    }

    const result = diagnostics.snapshot().console;

    assert.equal(result.events.length, 1000);
    assert.equal(result.dropped, 10);
    assert.equal(result.events[0].text.length, 2000);

    diagnostics.dispose();
});

test("Snapshots do not mutate stored events", () => {
    const {page, diagnostics} = setup();

    page.emit("pageerror", new Error("original"));

    const snapshot = diagnostics.snapshot();

    snapshot.console.events[0].text = "modified";

    assert.equal(
        diagnostics.snapshot().console.events[0].text,
        "original"
    );

    diagnostics.dispose();
});

test("Disposal removes diagnostic listeners", () => {
    const {context, page, diagnostics} = setup();

    diagnostics.dispose();
    diagnostics.dispose();

    assert.equal(page.listenerCount("console"), 0);
    assert.equal(page.listenerCount("pageerror"), 0);
    assert.equal(context.listenerCount("page"), 0);
    assert.equal(context.listenerCount("request"), 0);
    assert.equal(context.listenerCount("response"), 0);
    assert.equal(context.listenerCount("requestfailed"), 0);
});
