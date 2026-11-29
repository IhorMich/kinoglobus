"use strict";

function requireValue(condition, message) {
    if (!condition) {
        throw new TypeError(message);
    }
}

function integer(value, label) {
    requireValue(
        Number.isSafeInteger(value) && value >= 0,
        `Invalid count: ${label}`
    );

    return value;
}

function duration(value, label) {
    requireValue(
        typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 0,
        `Invalid duration: ${label}`
    );

    return value;
}

function timestamp(value, label) {
    const result = Date.parse(value);

    requireValue(
        typeof value === "string" &&
        Number.isFinite(result),
        `Invalid timestamp: ${label}`
    );

    return result;
}

function emptyCounts() {
    return {
        total: 0,
        passed: 0,
        failed: 0,
        skipped: 0,
        cancelled: 0,
        todo: 0,
        flaky: 0
    };
}

function addCounts(target, source) {
    for (const key of Object.keys(target)) {
        target[key] += source[key];
    }

    return target;
}

function successRate(counts) {
    const executed = counts.total -
        counts.skipped - counts.todo;

    return executed > 0
        ? Number(
            (counts.passed / executed * 100)
                .toFixed(2)
        )
        : null;
}

function parseNativeSummary(stdout) {
    requireValue(
        typeof stdout === "string",
        "Native stdout must be a string"
    );

    const keys = [
        "tests", "pass", "fail",
        "cancelled", "skipped", "todo"
    ];

    const values = {};

    for (const key of keys) {
        const pattern = new RegExp(
            `^(?:#|ℹ)\\s+${key}\\s+(\\d+)\\s*$`,
            "gm"
        );

        const matches = [
            ...stdout.matchAll(pattern)
        ];

        requireValue(
            matches.length <= 1,
            `Ambiguous native summary: ${key}`
        );

        if (matches.length) {
            values[key] = integer(
                Number(matches[0][1]), key
            );
        }
    }

    if (!Object.keys(values).length) {
        return null;
    }

    requireValue(
        keys.every(key =>
            Object.hasOwn(values, key)
        ),
        "Incomplete native summary"
    );

    const result = {
        total: values.tests,
        passed: values.pass,
        failed: values.fail,
        skipped: values.skipped,
        cancelled: values.cancelled,
        todo: values.todo,
        flaky: 0
    };

    requireValue(
        result.total ===
            result.passed +
            result.failed +
            result.skipped +
            result.cancelled +
            result.todo,
        "Inconsistent native summary"
    );

    return result;
}


function parseNativeTestDurations(stdout, counts) {
    requireValue(
        typeof stdout === "string",
        "Native stdout must be a string"
    );

    const rows = [];

    const clean = stdout.replace(
        /\x1b\[[0-?]*[ -/]*[@-~]/g,
        ""
    );

    const pattern =
        /^([ \t]*)([✔✖])\s+(.+?)\s+\((\d+(?:\.\d+)?)ms\)\s*$/gm;

    for (const match of clean.matchAll(pattern)) {
        rows.push({
            indent: match[1].length,
            status: match[2] === "✔"
                ? "PASS"
                : "FAIL",
            title: match[3],
            elapsedMs: duration(
                Number(match[4]),
                "native test duration"
            )
        });
    }

    // A parent suite or test may include the duration
    // of its children. Keep only visible leaf entries.
    const leaves = rows.filter((row, index) =>
        index === rows.length - 1 ||
        rows[index + 1].indent <= row.indent
    ).map(({indent, ...row}) => row);

    const observedPassed = leaves.filter(
        row => row.status === "PASS"
    ).length;

    const observedFailed = leaves.filter(
        row => row.status === "FAIL"
    ).length;

    const complete =
        counts !== null &&
        observedPassed === counts.passed &&
        observedFailed === counts.failed &&
        counts.skipped === 0 &&
        counts.cancelled === 0 &&
        counts.todo === 0;

    return {
        format: rows.length
            ? "node-spec"
            : "unavailable",
        complete,
        observed: leaves.length,
        rows: leaves
    };
}

function normalizeNative(report) {
    requireValue(
        report &&
        report.schemaVersion === 1 &&
        report.mode === "full" &&
        Array.isArray(report.results),
        "Invalid native report"
    );

    const started = timestamp(
        report.startedAt, "native.startedAt"
    );

    const finished = timestamp(
        report.finishedAt, "native.finishedAt"
    );

    requireValue(
        finished >= started,
        "Invalid native time range"
    );

    const counts = emptyCounts();

    const files = {
        total: report.results.length,
        passed: 0,
        failed: 0,
        timeouts: 0
    };

    const legacy = {
        total: 0,
        passed: 0,
        failed: 0,
        timeouts: 0
    };

    const rows = [];
    const seen = new Set();

    let unknownTestCounts = 0;

    for (const item of report.results) {
        requireValue(
            typeof item.file === "string" &&
            item.file.length > 0 &&
            !seen.has(item.file),
            "Invalid or duplicate native file"
        );

        seen.add(item.file);

        requireValue(
            ["PASS", "FAIL", "TIMEOUT"]
                .includes(item.status),
            "Unknown native file status"
        );

        const status = item.status;

        const bucket = status === "PASS"
            ? "passed"
            : status === "TIMEOUT"
                ? "timeouts"
                : "failed";

        files[bucket]++;

        const execution = item.execution;

        requireValue(
            item.syntax &&
            ["PASS", "FAIL", "TIMEOUT"]
                .includes(item.syntax.status),
            "Invalid native syntax result"
        );

        requireValue(
            execution
                ? execution.status === status &&
                  item.syntax.status === "PASS"
                : item.syntax.status === status &&
                  status !== "PASS",
            "Inconsistent native execution status"
        );

        if (execution && status === "PASS") {
            requireValue(
                execution.exitCode === 0 &&
                !execution.error &&
                !execution.signal,
                "Invalid successful native execution"
            );
        }

        const elapsedMs = duration(
            execution
                ? execution.elapsedMs
                : item.syntax.elapsedMs,
            item.file
        );

        let parsed = null;
        let format = "not-executed";

        if (execution) {
            parsed = parseNativeSummary(
                execution.stdout
            );

            if (parsed) {
                format = "node-summary";

                if (status === "PASS") {
                    requireValue(
                        parsed.failed === 0 &&
                        parsed.cancelled === 0,
                        "Successful file contains failures"
                    );
                }

                addCounts(counts, parsed);
            } else if (
                !item.file.endsWith(".test.cjs")
            ) {
                format = "legacy";
                legacy.total++;
                legacy[bucket]++;
            } else {
                format = "missing-summary";
                unknownTestCounts++;
            }
        } else {
            unknownTestCounts++;
        }

        const testDetails = parsed
            ? parseNativeTestDurations(
                execution.stdout, parsed
            )
            : {
                format: "unavailable",
                complete: false,
                observed: 0,
                rows: []
            };

        rows.push({
            file: item.file,
            status,
            format,
            elapsedMs,
            counts: parsed,
            testDetails
        });
    }

    requireValue(
        report.totalFiles === files.total &&
        report.passedFiles === files.passed &&
        report.failedFiles === files.failed &&
        report.timeouts === files.timeouts,
        "Native file totals do not match"
    );

    const fileSuccess =
        files.total > 0 &&
        files.passed === files.total;

    requireValue(
        report.success === fileSuccess,
        "Native success flag does not match"
    );

    return {
        source: "native",
        commit: report.commit ?? null,
        startedAt: report.startedAt,
        finishedAt: report.finishedAt,
        elapsedMs: duration(
            report.elapsedMs,
            "native.elapsedMs"
        ),
        files,
        legacy,
        counts,
        unknownTestCounts,
        successRate: successRate(counts),
        success:
            fileSuccess &&
            unknownTestCounts === 0 &&
            counts.failed === 0 &&
            counts.cancelled === 0,
        rows
    };
}

function normalizeBrowser(report) {
    requireValue(
        report &&
        Array.isArray(report.suites) &&
        Array.isArray(report.errors) &&
        report.stats &&
        Array.isArray(report.config?.projects),
        "Invalid Playwright report"
    );

    const started = timestamp(
        report.stats.startTime,
        "browser.startTime"
    );

    const elapsedMs = duration(
        report.stats.duration,
        "browser.duration"
    );

    const counts = emptyCounts();
    const projects = new Map();
    const rows = [];
    const identities = new Set();
    const scenarios = new Set();

    const outcomes = {
        expected: 0,
        unexpected: 0,
        skipped: 0,
        flaky: 0
    };

    for (const project of report.config.projects) {
        requireValue(
            typeof project.name === "string" &&
            !projects.has(project.name),
            "Invalid browser project"
        );

        projects.set(
            project.name, emptyCounts()
        );
    }

    function walk(suites, parents = []) {
        for (const suite of suites) {
            const titles = [
                ...parents, suite.title
            ];

            for (const spec of suite.specs ?? []) {
                requireValue(
                    typeof spec.id === "string" &&
                    typeof spec.file === "string" &&
                    Array.isArray(spec.tests),
                    "Invalid browser specification"
                );

                const scenario = JSON.stringify([
                    spec.file, spec.id
                ]);

                scenarios.add(scenario);

                for (const test of spec.tests) {
                    requireValue(
                        projects.has(test.projectName),
                        "Unknown browser project"
                    );

                    requireValue(
                        Object.hasOwn(
                            outcomes, test.status
                        ),
                        "Unknown browser outcome"
                    );

                    requireValue(
                        Array.isArray(test.results),
                        "Invalid browser attempts"
                    );

                    const id = JSON.stringify([
                        test.projectName,
                        spec.file,
                        spec.id
                    ]);

                    requireValue(
                        !identities.has(id),
                        "Duplicate browser execution"
                    );

                    identities.add(id);
                    outcomes[test.status]++;

                    const item = emptyCounts();
                    item.total = 1;

                    const attempts = test.results;

                    for (const attempt of attempts) {
                        requireValue(
                            [
                                "passed", "failed",
                                "timedOut", "skipped",
                                "interrupted"
                            ].includes(attempt.status),
                            "Unknown browser attempt"
                        );
                    }

                    const last = attempts.at(-1);

                    if (test.status === "skipped") {
                        item.skipped = 1;
                    } else if (
                        test.status === "flaky"
                    ) {
                        item.flaky = 1;
                    } else if (
                        test.status === "unexpected"
                    ) {
                        if (
                            last?.status ===
                            "interrupted"
                        ) {
                            item.cancelled = 1;
                        } else {
                            item.failed = 1;
                        }
                    } else {
                        requireValue(
                            last &&
                            last.status ===
                                test.expectedStatus &&
                            [
                                "passed", "failed",
                                "timedOut"
                            ].includes(last.status),
                            "Invalid expected browser result"
                        );

                        item.passed = 1;
                    }

                    const attemptDurationMs =
                        attempts.reduce(
                            (sum, attempt) =>
                                sum + duration(
                                    attempt.duration,
                                    "browser attempt"
                                ),
                            0
                        );

                    addCounts(counts, item);

                    addCounts(
                        projects.get(test.projectName),
                        item
                    );

                    rows.push({
                        id,
                        scenario,
                        file: spec.file,
                        title: [
                            ...titles, spec.title
                        ].join(" > "),
                        project: test.projectName,
                        outcome: test.status,
                        expectedStatus:
                            test.expectedStatus,
                        finalStatus:
                            last?.status ?? null,
                        attempts: attempts.length,
                        elapsedMs: attemptDurationMs,
                        counts: item
                    });
                }
            }

            walk(suite.suites ?? [], titles);
        }
    }

    walk(report.suites);

    for (const key of Object.keys(outcomes)) {
        requireValue(
            integer(report.stats[key], key) ===
                outcomes[key],
            `Browser stats mismatch: ${key}`
        );
    }

    return {
        source: "playwright",
        startedAt: report.stats.startTime,
        finishedAt: new Date(
            started + elapsedMs
        ).toISOString(),
        elapsedMs,
        counts,
        outcomes,
        scenarios: scenarios.size,
        attempts: rows.reduce(
            (sum, row) => sum + row.attempts,
            0
        ),
        projects: Object.fromEntries(projects),
        globalErrors: report.errors.length,
        successRate: successRate(counts),
        success:
            counts.total > 0 &&
            counts.passed + counts.skipped ===
                counts.total &&
            counts.passed > 0 &&
            report.errors.length === 0,
        rows
    };
}

function slowest(rows, thresholdMs, limit = 10) {
    duration(thresholdMs, "slow threshold");
    integer(limit, "slow limit");

    return rows
        .filter(row =>
            row.elapsedMs >= thresholdMs
        )
        .slice()
        .sort((a, b) =>
            b.elapsedMs - a.elapsedMs
        )
        .slice(0, limit);
}

function aggregate(nativeReport, browserReport, options = {}) {
    const native = normalizeNative(nativeReport);
    const browser = normalizeBrowser(browserReport);

    const nativeThreshold =
        options.nativeSlowMs ?? 1000;

    const browserThreshold =
        options.browserSlowMs ?? 1000;

    const maxGapMs =
        options.maxGapMs ?? 300000;

    duration(maxGapMs, "maximum report gap");

    const nStart = Date.parse(native.startedAt);
    const nEnd = Date.parse(native.finishedAt);

    const bStart = Date.parse(browser.startedAt);
    const bEnd = Date.parse(browser.finishedAt);

    const gapMs = Math.max(
        0, nStart - bEnd, bStart - nEnd
    );

    const temporallyCompatible =
        gapMs <= maxGapMs;

    // A timestamp check is not proof of a shared run.
    // A future orchestrator must supply run provenance.
    const sameRunVerified = false;

    return {
        schemaVersion: 1,
        native,
        browser,
        compatibility: {
            gapMs,
            maxGapMs,
            temporallyCompatible,
            sameRunVerified
        },
        combinedCounts: null,
        status: !temporallyCompatible
            ? "INCOMPATIBLE"
            : !native.success || !browser.success
                ? "FAIL"
                : "UNVERIFIED",
        slow: {
            nativeFiles: slowest(
                native.rows, nativeThreshold
            ),
            nativeTests: slowest(
                native.rows.flatMap(row =>
                    row.testDetails.rows.map(item => ({
                        ...item,
                        file: row.file,
                        detailsComplete:
                            row.testDetails.complete
                    }))
                ),
                nativeThreshold
            ),
            browserExecutions: slowest(
                browser.rows, browserThreshold
            )
        }
    };
}

module.exports = Object.freeze({
    emptyCounts,
    successRate,
    parseNativeSummary,
    parseNativeTestDurations,
    normalizeNative,
    normalizeBrowser,
    slowest,
    aggregate
});
