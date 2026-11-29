"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
    escapeXml,
    toJson,
    toHtml,
    toJunit,
    exportReports
} = require("../scripts/report-export.cjs");

function counts(total = 1) {
    return {
        total,
        passed: total,
        failed: 0,
        skipped: 0,
        cancelled: 0,
        todo: 0,
        flaky: 0
    };
}

function fixture() {
    return {
        runId: "test-run",
        commit: "test-commit",
        status: "PASS",
        elapsedMs: 100,
        provenanceVerified: true,
        errors: [],
        summary: {
            status: "PASS",
            native: {
                counts: counts(),
                elapsedMs: 50,
                successRate: 100,
                files: {total: 2, passed: 2},
                legacy: {total: 1, passed: 1},
                unknownTestCounts: 0,
                rows: [{
                    file: "tests/example.test.cjs",
                    format: "node-summary",
                    status: "PASS",
                    elapsedMs: 20,
                    testDetails: {
                        complete: true,
                        rows: [{
                            title: "Example <test>",
                            status: "PASS",
                            elapsedMs: 10
                        }]
                    }
                }, {
                    file: "tests/legacy.cjs",
                    format: "legacy",
                    status: "PASS",
                    elapsedMs: 20
                }]
            },
            browser: {
                counts: counts(),
                elapsedMs: 50,
                successRate: 100,
                scenarios: 1,
                projects: {
                    desktop: counts()
                },
                rows: [{
                    file: "example.spec.cjs",
                    title: "Browser example",
                    project: "desktop",
                    elapsedMs: 30,
                    counts: counts(),
                    outcome: "expected",
                    expectedStatus: "passed",
                    finalStatus: "passed"
                }]
            },
            slow: {
                nativeFiles: [],
                nativeTests: [],
                browserExecutions: []
            }
        }
    };
}

test("XML special characters escaped", () => {
    assert.equal(
        escapeXml('<>&"\''),
        "&lt;&gt;&amp;&quot;&apos;"
    );
});

test("Invalid XML control characters removed", () => {
    assert.equal(
        escapeXml("a\u0000b"),
        "a\uFFFDb"
    );
});

test("Unicode supplementary characters preserved", () => {
    assert.equal(
        escapeXml("MOVEN 🎬"),
        "MOVEN 🎬"
    );
});

test("JSON preserves complete report", () => {
    const report = fixture();

    assert.deepEqual(
        JSON.parse(toJson(report)),
        report
    );
});

test("HTML contains report identity and groups", () => {
    const html = toHtml(fixture());

    for (const value of [
        "test-run",
        "Native tests",
        "Legacy files",
        "Browser executions",
        "Browser matrix",
        "Slow Native tests"
    ]) {
        assert.ok(html.includes(value));
    }
});

test("HTML escapes injected markup", () => {
    const report = fixture();

    report.runId = "<script>alert(1)</script>";

    const html = toHtml(report);

    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("&lt;script&gt;"));
});

test("HTML works without external resources", () => {
    const html = toHtml(fixture());

    assert.doesNotMatch(
        html,
        /<(script|link)\b/i
    );
});

test("HTML handles unavailable summary", () => {
    const report = fixture();

    report.status = "FAIL";
    report.summary = null;
    report.errors = ["Missing report"];

    const html = toHtml(report);

    assert.ok(
        html.includes("Normalized results unavailable")
    );

    assert.ok(html.includes("Missing report"));
});

test("JUnit keeps three execution groups separate", () => {
    const xml = toJunit(fixture());

    assert.match(xml, /tests="3"/);
    assert.match(xml, /name="Native"/);
    assert.match(xml, /name="Legacy files"/);
    assert.match(xml, /name="Browser"/);
});

test("JUnit escapes test names", () => {
    assert.ok(
        toJunit(fixture()).includes(
            "Example &lt;test&gt;"
        )
    );
});

test("JUnit failure is not reported as pass", () => {
    const report = fixture();

    report.status = "FAIL";
    report.summary.status = "FAIL";

    report.summary.native.rows[0]
        .testDetails.rows[0].status = "FAIL";

    assert.match(
        toJunit(report),
        /<failure\b/
    );
});

test("JUnit skipped browser execution retained", () => {
    const report = fixture();

    report.summary.browser.rows[0].counts = {
        ...counts(),
        passed: 0,
        skipped: 1
    };

    assert.match(
        toJunit(report),
        /<skipped\b/
    );
});

test("JUnit cancelled execution is an error", () => {
    const report = fixture();

    report.status = "FAIL";
    report.summary.status = "FAIL";

    report.summary.browser.rows[0].counts = {
        ...counts(),
        passed: 0,
        cancelled: 1
    };

    assert.match(
        toJunit(report),
        /<error\b/
    );
});

test("JUnit flaky execution is a failure", () => {
    const report = fixture();

    report.status = "FAIL";
    report.summary.status = "FAIL";

    report.summary.browser.rows[0].counts = {
        ...counts(),
        passed: 0,
        flaky: 1
    };

    assert.match(
        toJunit(report),
        /<failure\b/
    );
});

test("JUnit incomplete details use explicit fallback", () => {
    const report = fixture();

    report.summary.native.rows[0]
        .testDetails.complete = false;

    assert.match(
        toJunit(report),
        /MOVEN.NativeFileFallback/
    );
});

test("JUnit missing report produces infrastructure error", () => {
    const report = fixture();

    report.status = "FAIL";
    report.summary = null;

    assert.match(
        toJunit(report),
        /<error\b/
    );
});

test("Unverified successful report rejected", () => {
    const report = fixture();

    report.provenanceVerified = false;

    assert.throws(() => toJson(report));
    assert.throws(() => toHtml(report));
    assert.throws(() => toJunit(report));
});

test("Invalid duration rejected", () => {
    const report = fixture();

    report.elapsedMs = -1;

    assert.throws(() => toHtml(report));
});

test("Export does not mutate report", () => {
    const report = fixture();
    const before = JSON.stringify(report);

    toJson(report);
    toHtml(report);
    toJunit(report);

    assert.equal(
        JSON.stringify(report),
        before
    );
});

test("Three files exported without overwriting", () => {
    const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), "moven-export-")
    );

    try {
        const files = exportReports(
            fixture(), directory
        );

        assert.equal(files.length, 3);

        const before = new Map(
            files.map(name => [
                name,
                fs.readFileSync(
                    path.join(directory, name)
                )
            ])
        );

        assert.throws(() =>
            exportReports(fixture(), directory)
        );

        for (const [name, bytes] of before) {
            assert.deepEqual(
                fs.readFileSync(
                    path.join(directory, name)
                ),
                bytes
            );
        }
    } finally {
        fs.rmSync(directory, {
            recursive: true,
            force: true
        });
    }
});


test("HTML exposes diagnostic index and escapes metadata", () => {
    const report = fixture();

    report.diagnostics = {
        status: "FAIL",
        totalAttachments: 1,
        verifiedAttachments: 1,
        missingRequiredAttachments: 1,
        byName: {screenshot: 1},
        attachments: [{
            project: "desktop",
            title: "<script>injected</script>",
            attempt: 0,
            name: "screenshot",
            storage: "file",
            path: "artifacts/example.png",
            bytes: 100,
            sha256: "a".repeat(64),
            status: "PASS"
        }],
        missingRequired: [{
            name: "trace",
            error: "Required attachment missing"
        }],
        errors: []
    };

    const html = toHtml(report);

    assert.ok(html.includes("Diagnostic artifacts"));
    assert.ok(html.includes("artifacts/example.png"));
    assert.ok(html.includes("a".repeat(64)));
    assert.ok(html.includes("Required attachment missing"));
    assert.ok(html.includes("&lt;script&gt;"));
    assert.ok(!html.includes("<script>"));
});

test("HTML distinguishes successful run without attachments", () => {
    const report = fixture();

    report.diagnostics = {
        status: "PASS",
        totalAttachments: 0,
        verifiedAttachments: 0,
        missingRequiredAttachments: 0,
        attachments: [],
        errors: []
    };

    assert.ok(
        toHtml(report).includes("No diagnostic attachments.")
    );
});
