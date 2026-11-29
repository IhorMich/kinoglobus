"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { performance } = require("node:perf_hooks");

const {
    aggregate
} = require("./test-report.cjs");

const {
    exportReportsAtomic
} = require("./report-export.cjs");

const {indexArtifacts} = require("./artifact-index.cjs");

const {
    listHistory,
    readRun,
    compareRuns
} = require("./run-history.cjs");

const ROOT = path.resolve(__dirname, "..");
const REPORT_ROOT = path.join(ROOT, "test-results");

function sha(buffer) {
    return crypto.createHash("sha256")
        .update(buffer)
        .digest("hex");
}

function writeJson(file, value) {
    const temporary = file + "." + process.pid + ".tmp";

    try {
        fs.writeFileSync(
            temporary,
            JSON.stringify(value, null, 2) + "\n",
            {mode: 0o600, flag: "wx"}
        );

        fs.renameSync(temporary, file);
    } finally {
        if (fs.existsSync(temporary)) {
            fs.unlinkSync(temporary);
        }
    }
}

function gitCommit() {
    const result = spawnSync(
        "git",
        ["rev-parse", "HEAD"],
        {cwd: ROOT, encoding: "utf8"}
    );

    if (result.status !== 0) {
        throw new Error("Cannot determine Git HEAD");
    }

    return result.stdout.trim();
}

function executePhase({
    name,
    args,
    source,
    destination,
    timeout,
    runId
}) {
    // Remove only the known previous latest report.
    // A failed phase must not reuse an older report.
    fs.rmSync(source, {force: true});

    const startedAt = new Date().toISOString();
    const start = performance.now();

    console.log(`\n=== ${name.toUpperCase()} ===`);

    const result = spawnSync(
        process.execPath,
        args,
        {
            cwd: ROOT,
            encoding: "utf8",
            stdio: "inherit",
            timeout,
            env: {
                ...process.env,
                MOVEN_TEST_RUN_ID: runId
            }
        }
    );

    const finishedAt = new Date().toISOString();

    const phase = {
        name,
        runId,
        startedAt,
        finishedAt,
        elapsedMs: Number(
            (performance.now() - start).toFixed(2)
        ),
        exitCode: result.status,
        signal: result.signal ?? null,
        error: result.error?.message ?? null,
        timedOut:
            result.error?.code === "ETIMEDOUT",
        report: null
    };

    if (fs.existsSync(source)) {
        const bytes = fs.readFileSync(source);

        fs.writeFileSync(
            destination,
            bytes,
            {mode: 0o600, flag: "wx"}
        );

        phase.report = {
            file: path.basename(destination),
            sha256: sha(bytes),
            bytes: bytes.length
        };
    }

    console.log(
        `${name.toUpperCase()}_EXIT_CODE:`,
        phase.exitCode
    );

    console.log(
        `${name.toUpperCase()}_REPORT:`,
        phase.report ? "CAPTURED" : "MISSING"
    );

    return phase;
}

function readVerifiedReport(directory, phase) {
    if (!phase.report) {
        throw new Error(
            `Missing ${phase.name} report`
        );
    }

    const file = path.join(
        directory, phase.report.file
    );

    const bytes = fs.readFileSync(file);

    if (sha(bytes) !== phase.report.sha256) {
        throw new Error(
            `Modified ${phase.name} report`
        );
    }

    return JSON.parse(bytes.toString("utf8"));
}

function verifyTimeRange(
    startedAt,
    finishedAt,
    phase
) {
    const start = Date.parse(startedAt);
    const finish = Date.parse(finishedAt);

    if (
        !Number.isFinite(start) ||
        !Number.isFinite(finish) ||
        start < Date.parse(phase.startedAt) ||
        finish > Date.parse(phase.finishedAt) ||
        finish < start
    ) {
        throw new Error(
            `Invalid ${phase.name} report provenance`
        );
    }
}

function browserInventory(report) {
    if (
        !Array.isArray(report.config?.projects) ||
        !Array.isArray(report.suites)
    ) {
        throw new Error("Invalid browser inventory");
    }

    const projects = report.config.projects
        .map(project => project.name).sort();

    const identities = [];

    function walk(suites) {
        for (const suite of suites) {
            for (const spec of suite.specs ?? []) {
                for (const test of spec.tests ?? []) {
                    identities.push(JSON.stringify([
                        test.projectName,
                        spec.file,
                        spec.id
                    ]));
                }
            }

            walk(suite.suites ?? []);
        }
    }

    walk(report.suites);

    if (
        new Set(projects).size !== projects.length ||
        new Set(identities).size !== identities.length
    ) {
        throw new Error("Duplicate browser inventory identity");
    }

    return {
        projects,
        identities: identities.sort()
    };
}

function main() {
    if (process.argv.length !== 2) {
        console.error("Unknown unified runner argument");
        process.exitCode = 2;
        return;
    }

    const runId = crypto.randomUUID();
    const startedAt = new Date().toISOString();
    const start = performance.now();
    const commit = gitCommit();

    const directory = path.join(
        REPORT_ROOT, "runs", runId
    );

    fs.mkdirSync(REPORT_ROOT, {
        recursive: true,
        mode: 0o700
    });

    const lock = path.join(
        REPORT_ROOT, ".unified-run.lock"
    );

    const lockFd = fs.openSync(lock, "wx", 0o600);

    try {
        fs.writeFileSync(lockFd, runId);

        fs.mkdirSync(directory, {
            recursive: true,
            mode: 0o700
        });

        console.log("MOVEN UNIFIED TEST RUNNER");
        console.log("RUN_ID:", runId);
        console.log("COMMIT:", commit);

        const expectedNativeFiles = fs.readdirSync(
            path.join(ROOT, "tests"),
            {withFileTypes: true}
        ).filter(entry =>
            entry.isFile() && entry.name.endsWith(".cjs")
        ).map(entry => "tests/" + entry.name).sort();

        const discoveryEnv = {
            ...process.env,
            MOVEN_TEST_RUN_ID: runId
        };

        delete discoveryEnv.PLAYWRIGHT_JSON_OUTPUT_FILE;
        delete discoveryEnv.PLAYWRIGHT_JSON_OUTPUT_NAME;
        delete discoveryEnv.PLAYWRIGHT_JSON_OUTPUT_DIR;

        const discovery = spawnSync(
            process.execPath,
            [
                require.resolve("@playwright/test/cli"),
                "test",
                "--config=playwright.config.cjs",
                "--list",
                "--reporter=json"
            ],
            {
                cwd: ROOT,
                encoding: "utf8",
                timeout: 120000,
                maxBuffer: 32 * 1024 * 1024,
                env: discoveryEnv
            }
        );

        let expectedBrowser = null;
        let discoveryError = null;

        try {
            if (discovery.status !== 0 || discovery.error) {
                throw new Error(
                    discovery.error?.message ||
                    discovery.stderr ||
                    "Browser discovery failed"
                );
            }

            const listing = JSON.parse(discovery.stdout);

            if (!Array.isArray(listing.errors) || listing.errors.length) {
                throw new Error("Browser discovery reported errors");
            }

            expectedBrowser = browserInventory(listing);

            if (
                !expectedBrowser.projects.length ||
                !expectedBrowser.identities.length
            ) {
                throw new Error("Empty browser discovery");
            }

        } catch (error) {
            discoveryError = String(error.message || error);
        }

        const native = executePhase({
            name: "native",
            args: [
                path.join(ROOT, "scripts/run-tests.cjs")
            ],
            source: path.join(
                directory, "native-source.json"
            ),
            destination: path.join(
                directory, "native.json"
            ),
            timeout: 600000,
            runId
        });

        const browser = executePhase({
            name: "browser",
            args: [
                require.resolve("@playwright/test/cli"),
                "test",
                "--config=playwright.config.cjs"
            ],
            source: path.join(
                directory, "browser-source.json"
            ),
            destination: path.join(
                directory, "browser.json"
            ),
            timeout: 7200000,
            runId
        });

        const report = {
            schemaVersion: 1,
            runId,
            commit,
            startedAt,
            finishedAt: null,
            elapsedMs: null,
            status: "FAIL",
            phases: {native, browser},
            provenanceVerified: false,
            errors: [],
            summary: null
        };

        try {
            const rawNative = readVerifiedReport(
                directory, native
            );

            const rawBrowser = readVerifiedReport(
                directory, browser
            );

            if (rawNative.runId !== runId) {
                throw new Error("Native report run identity mismatch");
            }

            verifyTimeRange(
                rawNative.startedAt,
                rawNative.finishedAt,
                native
            );

            verifyTimeRange(
                rawBrowser.stats.startTime,
                new Date(
                    Date.parse(
                        rawBrowser.stats.startTime
                    ) + rawBrowser.stats.duration
                ).toISOString(),
                browser
            );

            if (
                rawNative.commit !== commit ||
                gitCommit() !== commit
            ) {
                throw new Error(
                    "Git commit changed during execution"
                );
            }

            const summary = aggregate(
                rawNative, rawBrowser
            );

            report.provenanceVerified = true;

            summary.compatibility.sameRunVerified = true;

            const expectedProjects =
                Object.keys(summary.browser.projects);

            let browserInventoryMatches = false;

            try {
                browserInventoryMatches =
                    expectedBrowser !== null &&
                    JSON.stringify(browserInventory(rawBrowser)) ===
                    JSON.stringify(expectedBrowser);
            } catch (error) {
                report.errors.push(error.message);
            }

            const nativeInventoryComplete =
                expectedNativeFiles.length > 0 &&
                JSON.stringify(
                    rawNative.results.map(row => row.file).sort()
                ) === JSON.stringify(expectedNativeFiles);

            const matrixComplete =
                browserInventoryMatches &&
                expectedProjects.length > 0 &&
                expectedProjects.every(name =>
                    summary.browser.projects[name].total ===
                        summary.browser.scenarios
                );

            const mandatoryTestsPassed =
                summary.native.counts.total > 0 &&
                summary.native.counts.passed ===
                    summary.native.counts.total &&
                summary.browser.counts.total > 0 &&
                summary.browser.counts.passed ===
                    summary.browser.counts.total;

            summary.inventory = {
                nativeComplete: nativeInventoryComplete,
                nativeExpectedFiles: expectedNativeFiles.length,
                browserExpectedExecutions:
                    expectedBrowser?.identities.length ?? null,
                browserExpectedProjects:
                    expectedBrowser?.projects ?? [],
                browserComplete: matrixComplete,
                mandatoryTestsPassed,
                discoveryError
            };

            if (discoveryError) {
                report.errors.push(
                    "Browser discovery: " + discoveryError
                );
            }

            if (!nativeInventoryComplete) {
                report.errors.push("Incomplete native inventory");
            }

            if (!matrixComplete) {
                report.errors.push("Incomplete browser inventory");
            }

            if (!mandatoryTestsPassed) {
                report.errors.push(
                    "Mandatory tests not fully passed"
                );
            }

            const successful =
                native.exitCode === 0 &&
                browser.exitCode === 0 &&
                !native.error &&
                !browser.error &&
                !native.signal &&
                !browser.signal &&
                summary.native.success &&
                summary.browser.success &&
                nativeInventoryComplete &&
                mandatoryTestsPassed &&
                matrixComplete;

            summary.status = successful
                ? "PASS"
                : "FAIL";

            summary.matrixComplete = matrixComplete;

            // Native tests and browser executions
            // retain separate units in the report.
            summary.combinedCounts = null;

            report.summary = summary;
            report.status = summary.status;

        } catch (error) {
            report.errors.push(error.message);
        }

        report.finishedAt = new Date().toISOString();

        report.elapsedMs = Number(
            (performance.now() - start).toFixed(2)
        );

        try {
            const browserPhase = report.phases.browser;

            if (!browserPhase?.report) {
                throw new Error(
                    "Browser diagnostic source unavailable"
                );
            }

            const diagnosticSource = path.join(
                directory,
                browserPhase.report.file
            );

            const diagnosticBytes =
                fs.readFileSync(diagnosticSource);

            if (
                sha(diagnosticBytes) !==
                browserPhase.report.sha256
            ) {
                throw new Error(
                    "Browser diagnostic source hash mismatch"
                );
            }

            const browserReport = JSON.parse(
                diagnosticBytes.toString("utf8")
            );

            report.diagnostics = indexArtifacts(
                browserReport,
                directory,
                report.runId,
                {requireFailureAttachments: true}
            );

        } catch (error) {
            report.diagnostics = {
                schemaVersion: 1,
                runId: report.runId,
                status: "UNAVAILABLE",
                attachments: [],
                errors: [
                    String(error.message || error)
                ]
            };
        }

        if (report.diagnostics.status !== "PASS") {
            report.status = "FAIL";

            if (report.summary) {
                report.summary.status = "FAIL";
            }

            report.errors.push(
                "Diagnostic artifact index incomplete"
            );
        }

        try {
            const historyRoot = path.join(
                REPORT_ROOT, "runs"
            );

            const history = listHistory(historyRoot);

            history.incomplete =
                history.incomplete.filter(
                    id => id !== report.runId
                );

            const baseline = history.runs.find(
                item =>
                    item.runId !== report.runId &&
                    item.status === "PASS" &&
                    item.provenanceVerified === true &&
                    item.verifiedPhases.length === 2 &&
                    Date.parse(item.finishedAt) <=
                        Date.parse(report.startedAt)
            );

            report.history = {
                schemaVersion: 1,
                status:
                    history.invalid.length ||
                    history.incomplete.length
                        ? "PARTIAL" : "PASS",
                previousRuns: history.runs,
                invalid: history.invalid,
                incomplete: history.incomplete,
                baselineRunId:
                    baseline?.runId ?? null,
                comparison: null
            };

            if (baseline) {
                const previous = readRun(
                    path.join(
                        historyRoot, baseline.runId
                    )
                ).report;

                report.history.comparison =
                    compareRuns(previous, report);
            }

            console.log(
                "RUN_HISTORY:",
                report.history.status
            );

            console.log(
                "PREVIOUS_RUNS:",
                history.runs.length
            );

            console.log(
                "COMPARISON_STATUS:",
                report.history.comparison?.status ??
                    "NO_BASELINE"
            );

        } catch (error) {
            report.history = {
                schemaVersion: 1,
                status: "UNAVAILABLE",
                previousRuns: [],
                invalid: [],
                incomplete: [],
                baselineRunId: null,
                comparison: null,
                error: String(
                    error.message || error
                )
            };

            report.status = "FAIL";

            if (report.summary) {
                report.summary.status = "FAIL";
            }

            report.errors.push(
                "Run history failed: " +
                report.history.error
            );
        }

        report.exports = {
            status: "PASS",
            directory: "exports",
            files: [
                "report.json",
                "report.html",
                "junit.xml"
            ]
        };

        try {
            exportReportsAtomic(
                report,
                path.join(directory, "exports")
            );

            console.log("REPORT_EXPORT: PASS");

        } catch (error) {
            report.exports = {
                status: "FAIL",
                directory: null,
                files: [],
                error: String(
                    error.message || error
                )
            };

            report.status = "FAIL";

            if (report.summary) {
                report.summary.status = "FAIL";
            }

            report.errors.push(
                "Report export failed: " +
                report.exports.error
            );

            console.error("REPORT_EXPORT: FAIL");
        }

        writeJson(
            path.join(directory, "report.json"),
            report
        );

        writeJson(
            path.join(REPORT_ROOT, "unified-latest.json"),
            report
        );

        console.log("\n=== UNIFIED SUMMARY ===");
        console.log("RUN_ID:", runId);
        console.log(
            "PROVENANCE_VERIFIED:",
            report.provenanceVerified
        );

        if (report.summary) {
            const {native, browser} = report.summary;

            console.log(
                "NATIVE_TESTS:",
                native.counts.total
            );

            console.log(
                "NATIVE_PASSED:",
                native.counts.passed
            );

            console.log(
                "LEGACY_FILES:",
                native.legacy.total
            );

            console.log(
                "BROWSER_EXECUTIONS:",
                browser.counts.total
            );

            console.log(
                "BROWSER_PASSED:",
                browser.counts.passed
            );

            console.log(
                "BROWSER_SCENARIOS:",
                browser.scenarios
            );

            console.log(
                "BROWSER_MATRIX_COMPLETE:",
                report.summary.matrixComplete
            );
        }

        for (const error of report.errors) {
            console.error("REPORT_ERROR:", error);
        }

        console.log("ELAPSED_MS:", report.elapsedMs);
        console.log("REPORT_DIRECTORY:", directory);
        console.log("FINAL_STATUS:", report.status);

        process.exitCode =
            report.status === "PASS" ? 0 : 1;

    } finally {
        fs.closeSync(lockFd);
        fs.unlinkSync(lock);
    }
}

try {
    main();
} catch (error) {
    console.error(error);
    process.exitCode = 1;
}
