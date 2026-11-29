"use strict";

const http = require("node:http");

const {
    test,
    expect
} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock
} = require("../helpers/playwright-http-mock.cjs");

const {
    ORIGIN,
    API_KEY
} = require("../helpers/tmdb-http-mock.cjs");

async function withProbe(callback) {
    let upgrades = 0;
    let requests = 0;

    const server = http.createServer((req, res) => {
        requests++;

        res.writeHead(200, {
            "content-type": "text/plain",
            "access-control-allow-origin": "*"
        });

        res.end("probe");
    });

    server.on("upgrade", (req, socket) => {
        upgrades++;

        socket.end(
            "HTTP/1.1 403 Forbidden\r\n" +
            "Connection: close\r\n\r\n"
        );
    });

    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });

    const port = server.address().port;

    try {
        await callback({
            httpUrl: `http://127.0.0.1:${port}/probe`,
            wsUrl: `ws://127.0.0.1:${port}/probe`,
            getStats() {
                return {upgrades, requests};
            }
        });
    } finally {
        await new Promise(resolve => {
            server.close(resolve);
            server.closeAllConnections();
        });
    }
}

async function attemptSocket(page, url) {
    return page.evaluate(url => {
        return new Promise(resolve => {
            let opened = false;
            let settled = false;

            const socket = new WebSocket(url);

            function finish(result) {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(result);
            }

            const timer = setTimeout(() => {
                socket.close();

                finish({
                    opened,
                    timedOut: true
                });
            }, 5000);

            socket.onopen = () => {
                opened = true;
                socket.close();
            };

            socket.onclose = event => {
                finish({
                    opened,
                    timedOut: false,
                    code: event.code
                });
            };
        });
    }, url);
}

test("NET-ISO-01: WebSocket probe cannot be reached", async ({
    page,
    context,
    diagnosticContext
}) => {
    await withProbe(async probe => {
        // Positive control: without interception,
        // the local server must observe the handshake.

        const control = await diagnosticContext({
            serviceWorkers: "block"
        });

        try {
            const controlPage = await control.newPage();

            await controlPage.goto(
                "http://127.0.0.1:4173/__health"
            );

            const result = await attemptSocket(
                controlPage,
                probe.wsUrl
            );

            expect(result.timedOut).toBe(false);
            expect(result.opened).toBe(false);

            expect(
                probe.getStats().upgrades
            ).toBe(1);
        } finally {
            await control.close();
        }

        // Protected context: the same destination
        // must not receive another handshake.

        await installHttpMock(context);

        await page.goto("/__health");

        const result = await attemptSocket(
            page,
            probe.wsUrl
        );

        expect(result.timedOut).toBe(false);
        expect(result.opened).toBe(false);

        expect(
            probe.getStats().upgrades
        ).toBe(1);

        expect(
            probe.getStats().requests
        ).toBe(0);
    });
});

test("NET-ISO-02: WebSocket blocked on additional pages", async ({
    page,
    context
}) => {
    await withProbe(async probe => {
        await installHttpMock(context);

        await page.goto("/__health");

        const second = await context.newPage();

        try {
            await second.goto("/__health");

            const results = await Promise.all([
                attemptSocket(page, probe.wsUrl),
                attemptSocket(second, probe.wsUrl)
            ]);

            for (const result of results) {
                expect(result.timedOut).toBe(false);
                expect(result.opened).toBe(false);
            }

            expect(probe.getStats()).toEqual({
                upgrades: 0,
                requests: 0
            });
        } finally {
            await second.close();
        }
    });
});

test("NET-ISO-03: HTTP and WebSocket isolation coexist", async ({
    page,
    context
}) => {
    await withProbe(async probe => {
        await installHttpMock(context);

        await page.goto("/__health");

        const socket = await attemptSocket(
            page,
            probe.wsUrl
        );

        expect(socket.timedOut).toBe(false);
        expect(socket.opened).toBe(false);

        const result = await page.evaluate(
            async ({probeUrl, tmdbUrl}) => {
                let externalBlocked = false;

                try {
                    await fetch(probeUrl);
                } catch {
                    externalBlocked = true;
                }

                const health = await fetch("/__health");
                const tmdb = await fetch(tmdbUrl);
                const data = await tmdb.json();

                return {
                    externalBlocked,
                    healthStatus: health.status,
                    tmdbStatus: tmdb.status,
                    validResults: Array.isArray(data.results)
                };
            },
            {
                probeUrl: probe.httpUrl,
                tmdbUrl:
                    `${ORIGIN}/3/discover/movie?api_key=${API_KEY}`
            }
        );

        expect(result).toEqual({
            externalBlocked: true,
            healthStatus: 200,
            tmdbStatus: 200,
            validResults: true
        });

        expect(probe.getStats()).toEqual({
            upgrades: 0,
            requests: 0
        });
    });
});

test("NET-ISO-04: Service Worker registration blocked", async ({
    page,
    context
}) => {
    await installHttpMock(context);

    let workerRequests = 0;

    await context.route(
        "**/__network-isolation-sw.js",
        async route => {
            workerRequests++;

            await route.fulfill({
                status: 200,
                contentType: "application/javascript",
                body: "self.addEventListener('install', () => self.skipWaiting());"
            });
        }
    );

    await page.goto("/__health");

    const result = await page.evaluate(async () => {
        if (!("serviceWorker" in navigator)) {
            return {
                supported: false,
                registered: false,
                controlled: false,
                registrations: 0
            };
        }

        let registered = false;

        try {
            const registration =
                await navigator.serviceWorker.register(
                    "/__network-isolation-sw.js"
                );

            registered = Boolean(registration);
        } catch {
            registered = false;
        }

        const registrations =
            await navigator.serviceWorker.getRegistrations();

        return {
            supported: true,
            registered,
            controlled:
                Boolean(navigator.serviceWorker.controller),
            registrations: registrations.length
        };
    });

    expect(result.registered).toBe(false);
    expect(result.controlled).toBe(false);
    expect(result.registrations).toBe(0);
    expect(workerRequests).toBe(0);

    expect(context.serviceWorkers()).toHaveLength(0);
});
