"use strict";

const journals = new WeakMap();

const MAX_EVENTS = 1000;
const MAX_TEXT = 2000;

function sanitize(value) {
    return String(value ?? "")
        .replace(
            /https?:\/\/[^\s"'<>]+/gi,
            raw => {
                try {
                    return new URL(raw).origin;
                } catch {
                    return "[URL]";
                }
            }
        )
        .replace(
            /\bBearer\s+[^\s"',;]+/gi,
            "Bearer [REDACTED]"
        )
        .replace(
            /\b(api[_-]?key|token|password|authorization|cookie)\s*[:=]\s*["']?[^ \t\r\n"',;&}]+/gi,
            "$1=[REDACTED]"
        )
        .slice(0, MAX_TEXT);
}

function registerJournal(context, control) {
    journals.set(context, control);
}

function collectDiagnostics(context) {
    const events = [];
    const network = [];
    const pages = new Map();
    const listeners = [];
    let droppedEvents = 0;
    let droppedNetwork = 0;

    function append(target, entry) {
        if (target.length >= MAX_EVENTS) {
            if (target === events) {
                droppedEvents++;
            } else {
                droppedNetwork++;
            }
            return;
        }

        target.push({
            sequence: target.length + 1,
            ...entry
        });
    }

    function listen(target, name, handler) {
        target.on(name, handler);
        listeners.push([target, name, handler]);
    }

    function pageId(page) {
        if (!pages.has(page)) {
            pages.set(page, pages.size + 1);
        }

        return pages.get(page);
    }

    function attachPage(page) {
        if (pages.has(page)) return;

        const id = pageId(page);

        listen(page, "console", message => {
            append(events, {
                page: id,
                type: "console",
                level: message.type(),
                text: sanitize(message.text())
            });
        });

        listen(page, "pageerror", error => {
            append(events, {
                page: id,
                type: "pageerror",
                level: "error",
                text: sanitize(error.message)
            });
        });
    }

    function requestMetadata(request) {
        let origin = null;

        try {
            origin = new URL(request.url()).origin;
        } catch {}

        return {
            method: request.method(),
            resourceType: request.resourceType(),
            origin
        };
    }

    for (const page of context.pages()) {
        attachPage(page);
    }

    listen(context, "page", attachPage);

    listen(context, "request", request => {
        append(network, {
            type: "request",
            ...requestMetadata(request)
        });
    });

    listen(context, "response", response => {
        append(network, {
            type: "response",
            ...requestMetadata(response.request()),
            status: response.status()
        });
    });

    listen(context, "requestfailed", request => {
        append(network, {
            type: "requestfailed",
            ...requestMetadata(request),
            error: sanitize(
                request.failure()?.errorText
            )
        });
    });

    return Object.freeze({
        snapshot() {
            const control = journals.get(context);

            const rawJournal =
                control?.getJournal() ?? [];

            return {
                schemaVersion: 1,
                console: {
                    events: events.map(x => ({...x})),
                    dropped: droppedEvents
                },
                network: {
                    events: network.map(x => ({...x})),
                    dropped: droppedNetwork,
                    mockAvailable: Boolean(control),
                    mockJournal: rawJournal
                        .slice(0, MAX_EVENTS)
                        .map(entry => ({
                            sequence: entry.sequence,
                            method: entry.method,
                            origin: entry.origin,
                            pathname: entry.pathname === null
                                ? null
                                : sanitize(entry.pathname),
                            outcome: entry.outcome,
                            status: entry.status
                        })),
                    mockDropped: Math.max(
                        0, rawJournal.length - MAX_EVENTS
                    ),
                    mockStats: control?.getStats() ?? null
                }
            };
        },

        dispose() {
            for (const [target, name, handler]
                of listeners) {
                target.off(name, handler);
            }

            listeners.length = 0;
        }
    });
}

module.exports = Object.freeze({
    sanitize,
    registerJournal,
    collectDiagnostics
});
