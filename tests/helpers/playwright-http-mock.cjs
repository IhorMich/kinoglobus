"use strict";

const {
    createCatalogHttpMock
} = require("./tmdb-http-routes.cjs");

const {
    ORIGIN
} = require("./tmdb-http-mock.cjs");

const LOCAL_ORIGIN = "http://127.0.0.1:4173";

const CORS_HEADERS = Object.freeze({
    "access-control-allow-origin": LOCAL_ORIGIN,
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-expose-headers": "retry-after",
    "access-control-max-age": "0"
});

async function installHttpMock(context, options = {}) {
    const mock = options.mock ?? createCatalogHttpMock();

    const counters = {
        local: 0,
        mocked: 0,
        preflight: 0,
        blocked: 0
    };

    const journal = [];
    let sequence = 0;

    // WebSocket traffic must never reach a real server.
    await context.routeWebSocket("**/*", async socket => {
        await socket.close({
            code: 1008,
            reason: "Blocked by MOVEN test network policy"
        });
    });

    await context.route("**/*", async route => {
        const request = route.request();

        const entry = {
            sequence: ++sequence,
            method: request.method(),
            origin: null,
            pathname: null,
            outcome: "pending",
            status: null
        };

        journal.push(entry);

        let url;

        try {
            url = new URL(request.url());

            entry.origin = url.origin;

            if (
                url.origin === ORIGIN ||
                url.origin === LOCAL_ORIGIN
            ) {
                entry.pathname = url.pathname;
            }
        } catch {
            counters.blocked++;
            entry.outcome = "blocked";
            return route.abort("blockedbyclient");
        }

        if (
            url.origin === LOCAL_ORIGIN &&
            !url.username &&
            !url.password
        ) {
            if (!["GET", "HEAD"].includes(request.method())) {
                counters.blocked++;
            entry.outcome = "blocked";
                return route.abort("blockedbyclient");
            }

            counters.local++;
            entry.outcome = "local-continued";
            return route.continue();
        }

        if (
            url.origin !== ORIGIN ||
            url.username ||
            url.password
        ) {
            counters.blocked++;
            entry.outcome = "blocked";
            return route.abort("blockedbyclient");
        }

        if (request.method() === "OPTIONS") {
            const headers = request.headers();

            const requestedHeaders = (
                headers["access-control-request-headers"] || ""
            ).split(",").map(
                x => x.trim().toLowerCase()
            ).filter(Boolean);

            if (
                headers.origin !== LOCAL_ORIGIN ||
                headers["access-control-request-method"] !== "GET" ||
                requestedHeaders.some(
                    x => !["authorization", "content-type"].includes(x)
                )
            ) {
                counters.blocked++;
            entry.outcome = "blocked";
                return route.abort("blockedbyclient");
            }

            counters.preflight++;
            entry.outcome = "preflight";
            entry.status = 204;

            return route.fulfill({
                status: 204,
                headers: CORS_HEADERS,
                body: ""
            });
        }

        counters.mocked++;

        const result = await mock.dispatch({
            url: request.url(),
            method: request.method(),
            headers: await request.allHeaders()
        });

        if (result.networkAbort === true) {
            entry.outcome = "network-abort";
            return route.abort("failed");
        }

        entry.outcome = "mocked";
        entry.status = result.status;

        return route.fulfill({
            status: result.status,
            headers: {
                ...result.headers,
                ...CORS_HEADERS
            },
            body: result.body
        });
    });

    const control = Object.freeze({
        getJournal() {
            return Object.freeze(
                journal.map(entry =>
                    Object.freeze({...entry})
                )
            );
        },
        clearJournal() {
            journal.length = 0;
        },
        getStats() {
            return Object.freeze({...counters});
        }
    });

    require("./playwright-diagnostics.cjs")
        .registerJournal(context, control);

    return control;
}

module.exports = Object.freeze({
    installHttpMock,
    LOCAL_ORIGIN
});
