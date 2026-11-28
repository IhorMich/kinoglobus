"use strict";

const {
    createCatalogHttpMock
} = require("./tmdb-http-routes.cjs");

const {
    ORIGIN
} = require("./tmdb-http-mock.cjs");

const messages = Object.freeze({
    401: "Invalid API credentials",
    404: "Resource not found",
    429: "Too many requests",
    500: "Internal server error",
    503: "Service unavailable"
});

function createHttpFaultController(
    base = createCatalogHttpMock()
) {
    const rules = new Map();

    function setFault(pathname, fault) {
        if (
            typeof pathname !== "string" ||
            !/^\/3\/[a-zA-Z0-9_/-]+$/.test(pathname) ||
            pathname.includes("//")
        ) {
            throw new TypeError("Invalid fault endpoint");
        }

        if (
            !fault ||
            typeof fault !== "object" ||
            Array.isArray(fault) ||
            fault.type !== "http" ||
            !Number.isInteger(fault.status) ||
            !Object.hasOwn(messages, fault.status)
        ) {
            throw new TypeError("Invalid HTTP fault");
        }

        const allowed = [
            "type", "status", "times", "retryAfter"
        ];

        if (
            Object.keys(fault).some(
                key => !allowed.includes(key)
            )
        ) {
            throw new TypeError("Unknown fault option");
        }

        const times = fault.times ?? Infinity;

        if (
            times !== Infinity &&
            (!Number.isSafeInteger(times) || times < 1)
        ) {
            throw new RangeError("Invalid fault count");
        }

        const retryAfter = fault.retryAfter ??
            (fault.status === 429 ? 30 : undefined);

        if (
            retryAfter !== undefined &&
            (
                ![429, 503].includes(fault.status) ||
                !Number.isSafeInteger(retryAfter) ||
                retryAfter < 0
            )
        ) {
            throw new RangeError("Invalid Retry-After");
        }

        rules.set(pathname, {
            status: fault.status,
            remaining: times,
            retryAfter
        });
    }

    async function dispatch(request) {
        // Preserve authorization, validation and unknown-route
        // behavior of the accepted HTTP implementation.
        const original = await base.dispatch(request);

        if (original.status !== 200) {
            return original;
        }

        const url = new URL(request.url);

        if (url.origin !== ORIGIN) {
            return original;
        }

        const fault = rules.get(url.pathname);

        if (!fault) return original;

        if (fault.remaining !== Infinity) {
            fault.remaining--;

            if (fault.remaining === 0) {
                rules.delete(url.pathname);
            }
        }

        const headers = {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store"
        };

        if (fault.retryAfter !== undefined) {
            headers["retry-after"] =
                String(fault.retryAfter);
        }

        return {
            status: fault.status,
            headers,
            body: JSON.stringify({
                success: false,
                status_message: messages[fault.status]
            })
        };
    }

    return Object.freeze({
        dispatch,
        setFault,
        clearFault(pathname) {
            return rules.delete(pathname);
        },
        reset() {
            rules.clear();
        },
        getActiveFaults() {
            return Array.from(
                rules,
                ([pathname, fault]) => ({
                    pathname,
                    ...fault
                })
            );
        }
    });
}

module.exports = Object.freeze({
    createHttpFaultController
});
