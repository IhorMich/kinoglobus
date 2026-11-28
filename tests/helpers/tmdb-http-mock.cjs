"use strict";

const ORIGIN = "https://api.themoviedb.org";
const API_KEY = "moven-test-key";
const TOKEN = "moven-test-token";

function response(status, data, extraHeaders = {}) {
    return {
        status,
        headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
            ...extraHeaders
        },
        body: JSON.stringify(data)
    };
}

function errorResponse(status, message, headers) {
    return response(status, {
        success: false,
        status_message: message
    }, headers);
}


function validateRawRequestUrl(raw) {
    if (typeof raw !== "string") {
        throw new TypeError("Invalid request URL");
    }

    const match = /^https:\/\/([^/?#]+)(\/[^?#]*)?(?:\?[^#]*)?$/.exec(raw);

    if (!match) {
        throw new RangeError("Invalid raw request URL");
    }

    const authority = match[1];
    const pathname = match[2] || "/";

    if (
        /[\x00-\x20\x7f\\]/.test(authority) ||
        /[\x00-\x20\x7f\\%]/.test(pathname) ||
        pathname.includes("//") ||
        pathname.split("/").some(
            segment => segment === "." || segment === ".."
        )
    ) {
        throw new RangeError("Invalid raw request path");
    }

    return raw;
}

function parseRequest(request) {
    if (!request || typeof request !== "object") {
        throw new TypeError("Request must be an object");
    }

    if (typeof request.url !== "string") {
        throw new TypeError("Request URL must be a string");
    }

    const url = new URL(validateRawRequestUrl(request.url));

    if (
        url.origin !== ORIGIN ||
        url.username ||
        url.password ||
        url.hash
    ) {
        throw new RangeError("Forbidden request URL");
    }

    if (
        !url.pathname.startsWith("/3/") ||
        /%|\\|\/\//.test(url.pathname)
    ) {
        throw new RangeError("Invalid API path");
    }

    const query = Object.create(null);

    for (const [key, value] of url.searchParams) {
        if (Object.hasOwn(query, key)) {
            throw new RangeError("Duplicate query parameter");
        }

        query[key] = value;
    }

    const headers = new Headers(request.headers || {});

    const method = request.method ?? "GET";

    if (typeof method !== "string" || !method.trim()) {
        throw new TypeError("Invalid HTTP method");
    }

    return {
        pathname: url.pathname,
        query,
        headers,
        method: method.toUpperCase()
    };
}

function authorized(request) {
    const key = request.query.api_key;
    const bearer = request.headers.get("authorization");

    if (key === undefined && bearer === null) {
        return false;
    }

    if (key !== undefined && key !== API_KEY) {
        return false;
    }

    if (bearer !== null && bearer !== "Bearer " + TOKEN) {
        return false;
    }

    return true;
}

function createHttpMock() {
    const routes = [];

    function register(pattern, handler) {
        if (
            !(pattern instanceof RegExp) ||
            pattern.global ||
            pattern.sticky ||
            typeof handler !== "function"
        ) {
            throw new TypeError("Invalid route registration");
        }

        if (routes.some(row =>
            row.pattern.source === pattern.source &&
            row.pattern.flags === pattern.flags
        )) {
            throw new Error("Duplicate route registration");
        }

        routes.push({pattern, handler});
    }

    async function dispatch(input) {
        let request;

        try {
            request = parseRequest(input);
        } catch {
            return errorResponse(400, "Invalid request");
        }

        if (request.method !== "GET") {
            return errorResponse(
                405,
                "Method not allowed",
                {allow: "GET"}
            );
        }

        if (!authorized(request)) {
            return errorResponse(401, "Invalid test credentials");
        }

        const options = {...request.query};

        delete options.api_key;

        for (const route of routes) {
            const match = route.pattern.exec(request.pathname);

            if (!match || match[0] !== request.pathname) {
                continue;
            }

            try {
                const data = await route.handler({
                    pathname: request.pathname,
                    params: match.slice(1),
                    options
                });

                if (data === null || data === undefined) {
                    return errorResponse(404, "Resource not found");
                }

                return response(200, data);
            } catch (error) {
                if (
                    error instanceof TypeError ||
                    error instanceof RangeError
                ) {
                    return errorResponse(400, "Invalid parameters");
                }

                return errorResponse(500, "Mock handler failure");
            }
        }

        return errorResponse(404, "Unknown mock endpoint");
    }

    return Object.freeze({
        register,
        dispatch
    });
}

module.exports = Object.freeze({
    createHttpMock,
    ORIGIN,
    API_KEY,
    TOKEN
});
