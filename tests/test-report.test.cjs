"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    successRate,
    parseNativeSummary,
    normalizeNative,
    normalizeBrowser,
    slowest,
    aggregate
} = require("../scripts/test-report.cjs");

function summary({
    pass = 2,
    fail = 0,
    skipped = 0,
    cancelled = 0,
    todo = 0
} = {}, prefix = "#") {
    return Object.entries({
        tests:
            pass + fail + skipped +
            cancelled + todo,
        pass,
        fail,
        skipped,
        cancelled,
        todo
    }).map(
        ([key, value]) =>
            `${prefix} ${key} ${value}`
    ).join("\n");
}

function nativeFixture() {
    return {
        schemaVersion: 1,
        mode: "full",
        commit: "fixture-commit",
        startedAt: "2026-01-01T12:00:00Z",
        finishedAt: "2026-01-01T12:00:02Z",
        elapsedMs: 2000,
        totalFiles: 1,
        passedFiles: 1,
        failedFiles: 0,
        timeouts: 0,
        success: true,
        results: [{
            file: "tests/example.test.cjs",
            status: "PASS",
            syntax: {
                status: "PASS",
                elapsedMs: 20
            },
            execution: {
                status: "PASS",
                exitCode: 0,
                elapsedMs: 1500,
                stdout: summary(),
                stderr: "",
                signal: null,
                error: null
            }
        }]
    };
}

function browserFixture() {
    return {
        config: {
            projects: [{name: "desktop"}]
        },
        errors: [],
        stats: {
            startTime: "2026-01-01T12:00:03Z",
            duration: 1000,
            expected: 1,
            unexpected: 0,
            skipped: 0,
            flaky: 0
        },
        suites: [{
            title: "sample",
            specs: [{
                id: "scenario-1",
                file: "sample.spec.cjs",
                title: "example",
                tests: [{
                    projectName: "desktop",
                    status: "expected",
                    expectedStatus: "passed",
                    results: [{
                        status: "passed",
                        duration: 100
                    }]
                }]
            }]
        }]
    };
}

function browserCase(report) {
    return report.suites[0].specs[0].tests[0];
}

for (const prefix of ["#", "ℹ"]) {
    test(`Parse native summary ${prefix}`, () => {
        const result = parseNativeSummary(
            summary({}, prefix)
        );

        assert.equal(result.total, 2);
        assert.equal(result.passed, 2);
    });
}

test("Legacy output is not a test count", () => {
    assert.equal(
        parseNativeSummary("PASS: multiple checks"),
        null
    );
});

test("Incomplete summary rejected", () => {
    assert.throws(() =>
        parseNativeSummary("# tests 2")
    );
});

test("Duplicate summary rejected", () => {
    assert.throws(() =>
        parseNativeSummary(
            summary() + "\n" + summary()
        )
    );
});

test("Inconsistent counts rejected", () => {
    assert.throws(() =>
        parseNativeSummary(
            summary().replace("# tests 2", "# tests 9")
        )
    );
});

test("PASS FAIL SKIP TODO and cancellation separated", () => {
    const counts = parseNativeSummary(summary({
        pass: 4,
        fail: 1,
        skipped: 2,
        todo: 1,
        cancelled: 1
    }));

    assert.equal(counts.total, 9);
    assert.equal(counts.failed, 1);
    assert.equal(counts.skipped, 2);
    assert.equal(counts.todo, 1);
    assert.equal(counts.cancelled, 1);
    assert.equal(successRate(counts), 66.67);
});

test("No executed tests has no success percentage", () => {
    assert.equal(
        successRate(
            parseNativeSummary(
                summary({pass: 0, skipped: 2})
            )
        ),
        null
    );
});

test("Native file and test totals remain separate", () => {
    const result = normalizeNative(nativeFixture());

    assert.equal(result.files.total, 1);
    assert.equal(result.counts.total, 2);
    assert.equal(result.success, true);
});

test("Legacy messages do not inflate native totals", () => {
    const report = nativeFixture();

    report.results[0].file = "tests/legacy.cjs";
    report.results[0].execution.stdout =
        "PASS: first\nPASS: second";

    const result = normalizeNative(report);

    assert.equal(result.legacy.passed, 1);
    assert.equal(result.counts.total, 0);
});

test("Missing node summary is not accepted", () => {
    const report = nativeFixture();

    report.results[0].execution.stdout = "";

    const result = normalizeNative(report);

    assert.equal(result.unknownTestCounts, 1);
    assert.equal(result.success, false);
});

test("Native timeout is preserved", () => {
    const report = nativeFixture();

    report.passedFiles = 0;
    report.timeouts = 1;
    report.success = false;

    const row = report.results[0];

    row.status = "TIMEOUT";
    row.execution.status = "TIMEOUT";
    row.execution.stdout = "";
    row.execution.exitCode = null;

    const result = normalizeNative(report);

    assert.equal(result.files.timeouts, 1);
    assert.equal(result.success, false);
});

test("Native syntax failure is not executed", () => {
    const report = nativeFixture();

    report.passedFiles = 0;
    report.failedFiles = 1;
    report.success = false;

    const row = report.results[0];

    row.status = "FAIL";
    row.syntax.status = "FAIL";
    row.execution = null;

    const result = normalizeNative(report);

    assert.equal(result.files.failed, 1);
    assert.equal(result.unknownTestCounts, 1);
    assert.equal(result.success, false);
});

test("Native mismatched totals rejected", () => {
    const report = nativeFixture();
    report.totalFiles = 99;

    assert.throws(() => normalizeNative(report));
});

test("Native duplicate files rejected", () => {
    const report = nativeFixture();

    report.results.push(
        structuredClone(report.results[0])
    );

    assert.throws(() => normalizeNative(report));
});

test("Native syntax-only report rejected", () => {
    const report = nativeFixture();
    report.mode = "syntax";

    assert.throws(() => normalizeNative(report));
});

test("Native successful file cannot hide failures", () => {
    const report = nativeFixture();

    report.results[0].execution.stdout =
        summary({fail: 1});

    assert.throws(() => normalizeNative(report));
});

test("Browser successful execution normalized", () => {
    const result = normalizeBrowser(browserFixture());

    assert.equal(result.counts.passed, 1);
    assert.equal(result.projects.desktop.total, 1);
    assert.equal(result.scenarios, 1);
    assert.equal(result.success, true);
});

test("Browser retries are not separate executions", () => {
    const report = browserFixture();
    const row = browserCase(report);

    row.status = "flaky";
    row.results.unshift({
        status: "failed",
        duration: 50
    });

    report.stats.expected = 0;
    report.stats.flaky = 1;

    const result = normalizeBrowser(report);

    assert.equal(result.counts.total, 1);
    assert.equal(result.attempts, 2);
    assert.equal(result.counts.flaky, 1);
    assert.equal(result.rows[0].elapsedMs, 150);
    assert.equal(result.success, false);
});

for (const [outcome, attempt, bucket] of [
    ["unexpected", "failed", "failed"],
    ["unexpected", "timedOut", "failed"],
    ["unexpected", "interrupted", "cancelled"],
    ["skipped", "skipped", "skipped"]
]) {
    test(`Browser ${attempt} classified correctly`, () => {
        const report = browserFixture();
        const row = browserCase(report);

        row.status = outcome;
        row.results[0].status = attempt;

        report.stats.expected = 0;
        report.stats[outcome] = 1;

        const result = normalizeBrowser(report);

        assert.equal(result.counts[bucket], 1);
        assert.equal(result.counts.passed, 0);
        assert.equal(result.success, false);
    });
}

test("Expected browser failure remains explicit", () => {
    const report = browserFixture();
    const row = browserCase(report);

    row.expectedStatus = "failed";
    row.results[0].status = "failed";

    const result = normalizeBrowser(report);

    assert.equal(result.counts.passed, 1);
    assert.equal(result.rows[0].finalStatus, "failed");
    assert.equal(result.rows[0].expectedStatus, "failed");
});

test("Browser global errors prevent success", () => {
    const report = browserFixture();
    report.errors.push({message: "fixture error"});

    assert.equal(
        normalizeBrowser(report).success,
        false
    );
});

test("Browser stats mismatch rejected", () => {
    const report = browserFixture();
    report.stats.expected = 99;

    assert.throws(() => normalizeBrowser(report));
});

test("Browser duplicate execution rejected", () => {
    const report = browserFixture();

    report.suites[0].specs[0].tests.push(
        structuredClone(browserCase(report))
    );

    assert.throws(() => normalizeBrowser(report));
});

test("Browser unknown project rejected", () => {
    const report = browserFixture();

    browserCase(report).projectName = "unknown";

    assert.throws(() => normalizeBrowser(report));
});

test("One scenario across two projects", () => {
    const report = browserFixture();

    report.config.projects.push({
        name: "mobile"
    });

    const second = structuredClone(
        browserCase(report)
    );

    second.projectName = "mobile";

    report.suites[0].specs[0].tests.push(second);
    report.stats.expected = 2;

    const result = normalizeBrowser(report);

    assert.equal(result.scenarios, 1);
    assert.equal(result.counts.total, 2);
    assert.equal(result.projects.mobile.passed, 1);
});

test("Slow results sorted without input mutation", () => {
    const rows = [
        {elapsedMs: 100},
        {elapsedMs: 3000},
        {elapsedMs: 2000}
    ];

    assert.deepEqual(
        slowest(rows, 1000, 2).map(
            row => row.elapsedMs
        ),
        [3000, 2000]
    );

    assert.equal(rows[0].elapsedMs, 100);
});

test("Invalid duration rejected", () => {
    const report = browserFixture();
    browserCase(report).results[0].duration = -1;

    assert.throws(() => normalizeBrowser(report));
});

test("Historical reports are incompatible", () => {
    const browser = browserFixture();

    browser.stats.startTime =
        "2025-12-30T12:00:00Z";

    const result = aggregate(
        nativeFixture(), browser
    );

    assert.equal(result.status, "INCOMPATIBLE");
    assert.equal(result.combinedCounts, null);
});

test("Adjacent timestamps do not prove same run", () => {
    const result = aggregate(
        nativeFixture(), browserFixture()
    );

    assert.equal(
        result.compatibility.temporallyCompatible,
        true
    );

    assert.equal(
        result.compatibility.sameRunVerified,
        false
    );

    assert.equal(result.status, "UNVERIFIED");
    assert.equal(result.combinedCounts, null);
});

test("Aggregation does not mutate source reports", () => {
    const native = nativeFixture();
    const browser = browserFixture();

    const before = JSON.stringify({
        native, browser
    });

    aggregate(native, browser);

    assert.equal(
        JSON.stringify({native, browser}),
        before
    );
});

const {
    parseNativeTestDurations
} = require("../scripts/test-report.cjs");

test("Native individual test durations parsed", () => {
    const counts = parseNativeSummary(
        summary()
    );

    const result = parseNativeTestDurations(
        "✔ first (10.5ms)\n" +
        "✔ second (2500ms)",
        counts
    );

    assert.equal(result.complete, true);
    assert.equal(result.observed, 2);

    assert.deepEqual(
        result.rows.map(row => row.elapsedMs),
        [10.5, 2500]
    );
});

test("Native nested suite duration excluded", () => {
    const counts = parseNativeSummary(
        summary()
    );

    const result = parseNativeTestDurations(
        "✔ suite (9000ms)\n" +
        "  ✔ first (100ms)\n" +
        "  ✔ second (200ms)",
        counts
    );

    assert.equal(result.complete, true);
    assert.equal(result.observed, 2);

    assert.deepEqual(
        result.rows.map(row => row.title),
        ["first", "second"]
    );
});

test("Native failed test duration retained", () => {
    const counts = parseNativeSummary(
        summary({pass: 1, fail: 1})
    );

    const result = parseNativeTestDurations(
        "✔ first (20ms)\n" +
        "✖ second (3000ms)",
        counts
    );

    assert.equal(result.complete, true);
    assert.equal(result.rows[1].status, "FAIL");
    assert.equal(result.rows[1].elapsedMs, 3000);
});

test("Native incomplete timing output explicit", () => {
    const counts = parseNativeSummary(
        summary()
    );

    const result = parseNativeTestDurations(
        "✔ first (20ms)",
        counts
    );

    assert.equal(result.complete, false);
    assert.equal(result.observed, 1);
});

test("Native missing durations not fabricated", () => {
    const result = parseNativeTestDurations(
        summary(),
        parseNativeSummary(summary())
    );

    assert.equal(result.complete, false);
    assert.equal(result.format, "unavailable");
    assert.equal(result.observed, 0);
});

test("Native ANSI output handled", () => {
    const counts = parseNativeSummary(
        summary({pass: 1})
    );

    const result = parseNativeTestDurations(
        "\x1b[32m✔ example\x1b[0m (12.5ms)",
        counts
    );

    assert.equal(result.complete, true);
    assert.equal(result.rows[0].title, "example");
    assert.equal(result.rows[0].elapsedMs, 12.5);
});

test("Native skipped tests do not imply complete timings", () => {
    const counts = parseNativeSummary(
        summary({pass: 1, skipped: 1})
    );

    const result = parseNativeTestDurations(
        "✔ first (10ms)",
        counts
    );

    assert.equal(result.complete, false);
    assert.equal(result.observed, 1);
});

test("Native slow tests grouped separately from files", () => {
    const native = nativeFixture();

    native.results[0].execution.stdout =
        "✔ fast (10ms)\n" +
        "✔ slow (1200ms)\n" +
        summary();

    const result = aggregate(
        native,
        browserFixture(),
        {nativeSlowMs: 1000}
    );

    assert.equal(
        result.slow.nativeFiles.length, 1
    );

    assert.equal(
        result.slow.nativeTests.length, 1
    );

    assert.equal(
        result.slow.nativeTests[0].title,
        "slow"
    );

    assert.equal(
        result.slow.nativeTests[0].elapsedMs,
        1200
    );

    assert.equal(
        result.slow.nativeTests[0].file,
        "tests/example.test.cjs"
    );
});
