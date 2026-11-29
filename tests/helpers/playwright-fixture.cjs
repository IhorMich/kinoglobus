"use strict";

const base = require("@playwright/test");

const {
    collectDiagnostics
} = require("./playwright-diagnostics.cjs");

const test = base.test.extend({
    diagnosticState: async ({}, use, testInfo) => {
        const contexts = [];

        function register(context) {
            const diagnostics = collectDiagnostics(context);

            contexts.push({
                id: contexts.length + 1,
                diagnostics
            });

            return context;
        }

        try {
            await use({register});
        } finally {
            try {
                if (
                    testInfo.status !== "passed" &&
                    testInfo.status !== "skipped" &&
                    contexts.length
                ) {
                    const snapshots = contexts.map(item => ({
                        context: item.id,
                        ...item.diagnostics.snapshot()
                    }));

                    const primary = snapshots[0];

                    const consoleData = {
                        ...primary.console,
                        contexts: snapshots.map(item => ({
                            context: item.context,
                            ...item.console
                        }))
                    };

                    const networkData = {
                        ...primary.network,
                        contexts: snapshots.map(item => ({
                            context: item.context,
                            ...item.network
                        }))
                    };

                    for (const [name, data] of [
                        ["browser-console", consoleData],
                        ["network-journal", networkData]
                    ]) {
                        await testInfo.attach(name, {
                            body: Buffer.from(
                                JSON.stringify(data, null, 2)
                            ),
                            contentType: "application/json"
                        });
                    }
                }
            } finally {
                for (const item of contexts) {
                    item.diagnostics.dispose();
                }
            }
        }
    },

    context: async (
        {context, diagnosticState}, use
    ) => {
        diagnosticState.register(context);
        await use(context);
    },

    diagnosticContext: async (
        {browser, diagnosticState}, use
    ) => {
        const created = [];

        try {
            await use(async options => {
                const context = await browser.newContext(
                    options
                );

                created.push(context);

                return diagnosticState.register(context);
            });
        } finally {
            for (const context of created.reverse()) {
                await context.close();
            }
        }
    }
});

module.exports = {
    ...base,
    test
};
