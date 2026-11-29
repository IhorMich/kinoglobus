"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const {
    listHistory, readRun, compareRuns
} = require("../scripts/run-history.cjs");

function counts(status = "PASS") {
    return {
        total: 1,
        passed: Number(status === "PASS"),
        failed: Number(status === "FAIL"),
        skipped: Number(status === "SKIP"),
        cancelled: 0,
        todo: 0,
        flaky: 0
    };
}

function report(id, status = "PASS") {
    return {
        schemaVersion: 1,
        runId: id,
        commit: "fixture-commit",
        status,
        startedAt: "2026-01-01T00:00:00Z",
        finishedAt: "2026-01-01T00:00:01Z",
        elapsedMs: 1000,
        provenanceVerified: true,
        summary: {
            status,
            matrixComplete: true,
            native: {
                counts: counts(status),
                rows: [{
                    file: "tests/example.test.cjs",
                    status,
                    format: "node-summary",
                    testDetails: {
                        complete: true,
                        rows: [{
                            title: "Example",
                            status
                        }]
                    }
                }]
            },
            browser: {
                counts: counts(status),
                projects: {
                    desktop: counts(status)
                },
                rows: [{
                    id: "desktop-example",
                    file: "example.spec.cjs",
                    title: "Example",
                    project: "desktop",
                    counts: counts(status)
                }]
            }
        }
    };
}

function archive(root, value) {
    const directory = path.join(root, value.runId);
    fs.mkdirSync(directory);

    const copy = structuredClone(value);
    copy.phases = {};

    for (const name of ["native", "browser"]) {
        const bytes = Buffer.from("{}");
        const file = name + ".json";

        fs.writeFileSync(
            path.join(directory, file), bytes
        );

        copy.phases[name] = {
            report: {
                file,
                bytes: bytes.length,
                sha256: crypto.createHash("sha256")
                    .update(bytes).digest("hex")
            }
        };
    }

    fs.writeFileSync(
        path.join(directory, "report.json"),
        JSON.stringify(copy)
    );

    return directory;
}

function temporary(fn) {
    const root = fs.mkdtempSync(
        path.join(os.tmpdir(), "moven-history-")
    );

    try {
        fn(root);
    } finally {
        fs.rmSync(root, {
            recursive: true, force: true
        });
    }
}

test("History sorts runs by time, not directory name", () =>
    temporary(root => {
        archive(root, report("z-old"));

        const current = report("a-new");
        current.startedAt = "2026-01-02T00:00:00Z";
        current.finishedAt = "2026-01-02T00:00:01Z";

        archive(root, current);

        assert.deepEqual(
            listHistory(root).runs.map(r => r.runId),
            ["a-new", "z-old"]
        );
    })
);

test("Empty history is valid", () =>
    temporary(root => {
        assert.deepEqual(listHistory(root).runs, []);
    })
);

test("History distinguishes invalid and incomplete runs", () =>
    temporary(root => {
        fs.mkdirSync(path.join(root, "incomplete"));
        fs.mkdirSync(path.join(root, "invalid"));

        fs.writeFileSync(
            path.join(root, "invalid/report.json"), "{"
        );

        const history = listHistory(root);

        assert.equal(history.invalid.length, 1);
        assert.deepEqual(
            history.incomplete, ["incomplete"]
        );
    })
);

test("Changed raw phase is rejected", () =>
    temporary(root => {
        const directory = archive(root, report("one"));

        fs.writeFileSync(
            path.join(directory, "native.json"), "changed"
        );

        assert.throws(
            () => readRun(directory),
            /integrity mismatch/
        );
    })
);

test("Archive identity mismatch is rejected", () =>
    temporary(root => {
        const directory = archive(root, report("one"));

        const renamed = path.join(root, "two");
        fs.renameSync(directory, renamed);

        assert.throws(
            () => readRun(renamed),
            /identity mismatch/
        );
    })
);

test("Symbolic run directories are rejected", () =>
    temporary(root => {
        const directory = archive(root, report("one"));

        fs.symlinkSync(
            directory, path.join(root, "alias")
        );

        assert.equal(listHistory(root).invalid.length, 1);
    })
);

test("Unchanged tests remain matched", () => {
    const result = compareRuns(
        report("old"), report("new")
    );

    assert.equal(result.status, "COMPLETE");
    assert.equal(result.native.tests.unchanged, 1);
    assert.equal(result.browser.executions.unchanged, 1);
});

test("New failures and count deltas are identified", () => {
    const result = compareRuns(
        report("old"), report("new", "FAIL")
    );

    assert.equal(result.native.tests.newFailures.length, 1);
    assert.equal(
        result.browser.executions.newFailures.length, 1
    );
    assert.equal(result.native.countsDelta.failed, 1);
    assert.equal(result.native.countsDelta.passed, -1);
});

test("Fixed failures require a matched PASS", () => {
    const result = compareRuns(
        report("old", "FAIL"), report("new")
    );

    assert.equal(result.native.tests.fixedFailures.length, 1);
    assert.equal(
        result.browser.executions.fixedFailures.length, 1
    );
});

test("Removed failures are not fixed failures", () => {
    const before = report("old", "FAIL");
    const after = report("new");

    after.summary.native.rows[0]
        .testDetails.rows[0].title = "Replacement";

    const result = compareRuns(before, after);

    assert.equal(result.native.tests.removed.length, 1);
    assert.equal(result.native.tests.added.length, 1);
    assert.equal(result.native.tests.fixedFailures.length, 0);
});

test("Incomplete native details do not create false removals", () => {
    const before = report("old");
    const after = report("new");

    after.summary.native.rows[0]
        .testDetails.complete = false;

    const result = compareRuns(before, after);

    assert.equal(result.status, "PARTIAL");
    assert.equal(result.native.tests.removed.length, 0);
    assert.equal(
        result.native.unavailableTestDetails.length, 1
    );
});

test("Ambiguous native titles are not guessed", () => {
    const before = report("old");
    const after = report("new");

    after.summary.native.rows[0].testDetails.rows.push({
        title: "Example",
        status: "PASS"
    });

    const result = compareRuns(before, after);

    assert.equal(result.status, "PARTIAL");
    assert.equal(result.native.tests.added.length, 0);
});

test("Browser configuration changes remain explicit", () => {
    const before = report("old");
    const after = report("new");

    after.summary.browser.projects = {
        mobile: counts()
    };

    after.summary.browser.rows[0].id = "mobile-example";
    after.summary.browser.rows[0].project = "mobile";

    const result = compareRuns(before, after);

    assert.deepEqual(
        result.browser.projects.map(p => p.status),
        ["REMOVED", "ADDED"]
    );

    assert.equal(result.browser.executions.removed.length, 1);
    assert.equal(result.browser.executions.added.length, 1);
});

test("Unavailable summary is not treated as zero tests", () => {
    const before = report("old");
    const after = report("new", "FAIL");

    after.summary = null;
    after.provenanceVerified = false;

    const result = compareRuns(before, after);

    assert.equal(result.status, "UNAVAILABLE");
    assert.equal(result.native, null);
    assert.equal(result.browser, null);
});

test("Incomplete browser matrix is explicitly partial", () => {
    const before = report("old");
    const after = report("new");

    after.summary.matrixComplete = false;

    assert.equal(
        compareRuns(before, after).status,
        "PARTIAL"
    );
});

test("Duplicate browser identities are rejected", () => {
    const before = report("old");
    const after = report("new");

    after.summary.browser.rows.push(
        after.summary.browser.rows[0]
    );

    assert.throws(
        () => compareRuns(before, after),
        /duplicate test identity/
    );
});

test("Duration delta and source immutability", () => {
    const before = report("old");
    const after = report("new");

    after.elapsedMs = 1250;

    const snapshot = JSON.stringify([before, after]);

    assert.equal(
        compareRuns(before, after).elapsedMsDelta, 250
    );

    assert.equal(
        JSON.stringify([before, after]), snapshot
    );
});

test("Invalid counts and identical run IDs are rejected", () => {
    const before = report("old");
    const after = report("new");

    after.summary.native.counts.total = 100;

    assert.throws(
        () => compareRuns(before, after),
        /Invalid group/
    );

    assert.throws(
        () => compareRuns(before, before),
        /identical run IDs/
    );
});


function htmlFixture(id) {
    const value = report(id);

    value.errors = [];

    Object.assign(value.summary.native, {
        elapsedMs: 500,
        successRate: 100,
        files: {
            total: 1,
            passed: 1,
            failed: 0,
            timeouts: 0
        },
        legacy: {
            total: 0,
            passed: 0,
            failed: 0,
            timeouts: 0
        },
        unknownTestCounts: 0
    });

    Object.assign(value.summary.browser, {
        elapsedMs: 500,
        successRate: 100,
        scenarios: 1
    });

    value.summary.native.rows[0].elapsedMs = 500;

    value.summary.native.rows[0]
        .testDetails.rows[0].elapsedMs = 500;

    Object.assign(value.summary.browser.rows[0], {
        elapsedMs: 500,
        outcome: "expected",
        expectedStatus: "passed",
        finalStatus: "passed"
    });

    value.summary.slow = {
        nativeFiles: [],
        nativeTests: [],
        browserExecutions: []
    };

    return value;
}

test("HTML renders history and comparison safely", () => {
    const {
        toHtml
    } = require("../scripts/report-export.cjs");

    const before = htmlFixture("old");
    const after = htmlFixture("new");

    // Verify the fixture against the existing
    // exporter contract before testing history.
    const originalHtml = toHtml(after);

    assert.ok(originalHtml.includes("Native tests"));
    assert.ok(originalHtml.includes("Browser executions"));
    assert.ok(originalHtml.includes("0.500000 s"));

    const comparison = compareRuns(before, after);

    after.history = {
        schemaVersion: 1,
        status: "PARTIAL",
        previousRuns: [{
            runId: "<script>unsafe</script>",
            startedAt: before.startedAt,
            status: "PASS",
            nativeCounts: before.summary.native.counts,
            browserCounts: before.summary.browser.counts,
            elapsedMs: before.elapsedMs
        }],
        invalid: [{
            directory: "invalid",
            error: "<unsafe>"
        }],
        incomplete: ["unfinished"],
        baselineRunId: before.runId,
        comparison
    };

    const html = toHtml(after);

    assert.ok(html.includes("Run history"));
    assert.ok(html.includes("Run comparison"));
    assert.ok(html.includes(
        "Browser configuration comparison"
    ));
    assert.ok(html.includes("PARTIAL"));
    assert.ok(html.includes(
        "&lt;script&gt;unsafe&lt;/script&gt;"
    ));
    assert.ok(!html.includes(
        "<script>unsafe</script>"
    ));
    assert.ok(html.includes("unfinished"));
    assert.ok(html.includes("&lt;unsafe&gt;"));
});

test("HTML supports history without a baseline", () => {
    const {
        toHtml
    } = require("../scripts/report-export.cjs");

    const value = htmlFixture("first");

    value.status = "FAIL";
    value.summary = null;
    value.provenanceVerified = false;

    value.history = {
        schemaVersion: 1,
        status: "PASS",
        previousRuns: [],
        invalid: [],
        incomplete: [],
        baselineRunId: null,
        comparison: null
    };

    const html = toHtml(value);

    assert.ok(html.includes("Run history"));

    assert.ok(html.includes(
        "No verified baseline available."
    ));

    assert.ok(html.includes(
        "Normalized results unavailable"
    ));
});
