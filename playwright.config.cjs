"use strict";

const {
    defineConfig,
    devices
} = require("@playwright/test");

// Matrix jobs keep failure screenshots and error logs. Local runs also record video and traces.
const matrixRun = process.env.MOVEN_CI_MATRIX === "1";
const runId = process.env.MOVEN_TEST_RUN_ID || null;

if (
    runId &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(runId)
) {
    throw new Error("Invalid Playwright run identity");
}

module.exports = defineConfig({
    testDir: "./tests/e2e",

    testMatch: "**/*.spec.cjs",

    fullyParallel: false,

    forbidOnly: true,

    retries: 0,

    workers: 1,

    timeout: 30000,

    expect: {
        timeout: 5000
    },

    outputDir: process.env.MOVEN_TEST_RUN_ID
        ? "./test-results/runs/" +
            process.env.MOVEN_TEST_RUN_ID + "/artifacts"
        : "./test-results/playwright/artifacts",

    reporter: [
        ["list"],
        [
            "html",
            {
                outputFolder: runId
                    ? "./test-results/runs/" + runId + "/playwright-html"
                    : "./playwright-report",
                open: "never"
            }
        ],
        [
            "json",
            {
                outputFile: runId
                    ? "./test-results/runs/" + runId + "/browser-source.json"
                    : "./test-results/playwright/results.json"
            }
        ]
    ],

    use: {
        baseURL: "http://127.0.0.1:4173",

        browserName: "chromium",

        headless: true,

        locale: "ru-RU",

        timezoneId: "Europe/Warsaw",

        serviceWorkers: "block",

        actionTimeout: 10000,

        navigationTimeout: 15000,

        screenshot: "only-on-failure",

        video: matrixRun ? "off" : "retain-on-failure",

        trace: matrixRun ? "off" : "retain-on-failure"
    },

    projects: [
        {
            name: "mobile-samsung",

            use: {
                ...devices["Galaxy S24"],
                browserName: "chromium"
            }
        },

        {
            name: "mobile-pixel",

            use: {
                ...devices["Pixel 7"],
                browserName: "chromium"
            }
        },

        {
          name: "tablet-samsung",
          use: {
            ...devices["Galaxy Tab S9"],
            browserName: "chromium"
          }
        },
        {
          name: "tablet-samsung-landscape",
          use: {
            ...devices["Galaxy Tab S9 landscape"],
            browserName: "chromium"
          }
        },
        {
          name: "mobile-iphone",
          use: {
            ...devices["iPhone 16 Pro"],
            browserName: "webkit",
            actionTimeout: 20000
          }
        },
        {
          name: "tablet-ipad",
          use: {
            ...devices["iPad Pro 11"],
            browserName: "webkit",
            actionTimeout: 20000
          }
        },
        {
          name: "tablet-ipad-landscape",
          use: {
            ...devices["iPad Pro 11 landscape"],
            browserName: "webkit",
            actionTimeout: 20000
          }
        },
        {
            name: "desktop-chromium",

            use: {
                ...devices["Desktop Chrome"],

                browserName: "chromium",

                viewport: {
                    width: 1280,
                    height: 800
                }
            }
        }
    ],

    webServer: {
        command: "node scripts/test-server.cjs",

        url: "http://127.0.0.1:4173/__health",

        reuseExistingServer: false,

        timeout: 30000,

        gracefulShutdown: {
            signal: "SIGTERM",
            timeout: 5000
        },

        stdout: "pipe",

        stderr: "pipe"
    }
});


// MOVEN_MODERN_CHROMIUM
// Use full Chromium's modern headless mode instead of
// the software-rendered Chromium headless shell.
const modernChromiumProjects = new Set([
    "mobile-samsung",
    "mobile-pixel",
    "tablet-samsung",
    "tablet-samsung-landscape",
    "desktop-chromium"
]);

module.exports.projects = module.exports.projects.map(project =>
    modernChromiumProjects.has(project.name)
        ? {
            ...project,
            use: {
                ...project.use,
                channel: "chromium",
                headless: true
            }
        }
        : project
);
