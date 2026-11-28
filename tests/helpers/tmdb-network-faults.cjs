"use strict";

const {
    setTimeout: delay
} = require("node:timers/promises");

const {
    createHttpFaultController
} = require("./tmdb-http-faults.cjs");

const {
    ORIGIN
} = require("./tmdb-http-mock.cjs");

function createNetworkFaultController(
    base = createHttpFaultController()
) {
    const rules = new Map();

    const types = new Set([
        "delay",
        "abort",
        "invalid-json",
        "invalid-response-shape",
        "empty-body"
    ]);

    function setFault(pathname, fault) {
        if (
            typeof pathname !== "string" ||
            !/^\/3\/[a-zA-Z0-9_/-]+$/.test(pathname) ||
            pathname.includes("//")
        ) {
            throw new TypeError("Invalid network endpoint");
        }

        if (
            !fault ||
            typeof fault !== "object" ||
            Array.isArray(fault) ||
            !types.has(fault.type)
        ) {
            throw new TypeError("Invalid network fault");
        }

        const allowed = fault.type === "delay"
            ? ["type", "times", "delayMs"]
            : ["type", "times"];

        if (
            Object.keys(fault).some(
                key => !allowed.includes(key)
            )
        ) {
            throw new TypeError("Unknown network fault option");
        }

        const times = fault.times ?? Infinity;

        if (
            times !== Infinity &&
            (!Number.isSafeInteger(times) || times < 1)
        ) {
            throw new RangeError("Invalid network fault count");
        }

        if (
            fault.type === "delay" &&
            (
                !Number.isSafeInteger(fault.delayMs) ||
                fault.delayMs < 1 ||
                fault.delayMs > 30000
            )
        ) {
            throw new RangeError("Invalid delay");
        }

        rules.set(pathname, {
            type: fault.type,
            remaining: times,
            delayMs: fault.delayMs
        });
    }

    async function dispatch(request) {
        const original = await base.dispatch(request);

        if (original.status !== 200) return original;

        const url = new URL(request.url);

        if (url.origin !== ORIGIN) return original;

        const fault = rules.get(url.pathname);

        if (!fault) return original;

        if (fault.remaining !== Infinity) {
            fault.remaining--;

            if (fault.remaining === 0) {
                rules.delete(url.pathname);
            }
        }

        switch (fault.type) {
            case "delay":
                await delay(fault.delayMs);
                return original;

            case "abort":
                return {networkAbort: true};

            case "invalid-json":
                return {
                    ...original,
                    body: '{"results":['
                };

            case "empty-body":
                return {
                    ...original,
                    body: ""
                };

            case "invalid-response-shape":
                return {
                    ...original,
                    body: JSON.stringify({
                        page: 1,
                        results: null,
                        total_pages: "invalid",
                        total_results: -1
                    })
                };

            default:
                throw new Error("Unexpected network fault");
        }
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
    createNetworkFaultController
});
