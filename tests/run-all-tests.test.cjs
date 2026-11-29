"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const {spawnSync} = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");

test("Unified runner failure and recovery contract", () => {
    const sandbox = fs.mkdtempSync(
        path.join(os.tmpdir(), "moven-runner-")
    );

    const scripts = path.join(sandbox, "scripts");
    const results = path.join(sandbox, "test-results");

    const playwright = path.join(
        sandbox, "node_modules", "@playwright", "test"
    );

    let passed = 0;

    try {
        fs.mkdirSync(scripts, {recursive: true});
        fs.mkdirSync(results, {recursive: true});
        fs.mkdirSync(playwright, {recursive: true});

        fs.mkdirSync(path.join(sandbox, "tests"), {
            recursive: true
        });

        fs.writeFileSync(
            path.join(sandbox, "tests/diagnostic.test.cjs"),
            ""
        );

        for (const file of [
            "run-all-tests.cjs",
            "test-report.cjs",
            "report-export.cjs",
            "artifact-index.cjs",
            "run-history.cjs"
        ]) {
            fs.copyFileSync(
                path.join(ROOT, "scripts", file),
                path.join(scripts, file)
            );
        }

        fs.appendFileSync(
            path.join(scripts, "report-export.cjs"),
            `
const originalAtomic =
    module.exports.exportReportsAtomic;

module.exports = {
    ...module.exports,
    exportReportsAtomic(report, directory) {
        if (
            process.env.DIAGNOSTIC_MODE !==
            "export-write-fail"
        ) {
            return originalAtomic(
                report, directory
            );
        }

        const originalWrite = fs.writeFileSync;

        try {
            fs.writeFileSync = function(
                file, ...args
            ) {
                if (
                    typeof file === "string" &&
                    path.basename(file) ===
                        "report.html"
                ) {
                    throw new Error(
                        "Injected export write failure"
                    );
                }

                return originalWrite.call(
                    fs, file, ...args
                );
            };

            return originalAtomic(
                report, directory
            );
        } finally {
            fs.writeFileSync = originalWrite;
        }
    }
};
`
        );

        function git(args) {
            const result = spawnSync("git", args, {
                cwd: sandbox,
                encoding: "utf8"
            });

            assert.equal(
                result.status, 0, result.stderr
            );

            return result.stdout.trim();
        }

        git(["init", "-q"]);

        git([
            "-c", "user.name=MOVEN Test",
            "-c", "user.email=test@example.invalid",
            "commit", "--allow-empty",
            "-qm", "Isolated test baseline"
        ]);

        const commit = git(["rev-parse", "HEAD"]);

        fs.writeFileSync(
            path.join(playwright, "package.json"),
            JSON.stringify({
                name: "@playwright/test",
                version: "0.0.0",
                exports: {
                    "./cli": "./cli.cjs"
                }
            })
        );

        const nativeStub = `
const fs = require("node:fs");
const path = require("node:path");

const mode = process.env.DIAGNOSTIC_MODE;

const target = path.resolve(
    "test-results/runs",
    process.env.MOVEN_TEST_RUN_ID,
    "native-source.json"
);

const now = new Date().toISOString();

if (mode === "native-missing") {
    process.exit(1);
}

if (mode === "native-corrupt") {
    fs.writeFileSync(target, "{invalid");
    process.exit(0);
}

const failure = mode === "native-report-fail";

const report = {
    schemaVersion: 1,
    runId: mode === "native-wrong-id"
        ? "incorrect"
        : process.env.MOVEN_TEST_RUN_ID,
    mode: "full",
    commit: ${JSON.stringify(commit)},
    startedAt: mode === "native-stale"
        ? "2020-01-01T00:00:00Z"
        : now,
    finishedAt: now,
    elapsedMs: 1,
    totalFiles: 1,
    passedFiles: failure ? 0 : 1,
    failedFiles: failure ? 1 : 0,
    timeouts: 0,
    success: !failure,
    results: [{
        file: "tests/diagnostic.test.cjs",
        status: failure ? "FAIL" : "PASS",
        syntax: {
            status: "PASS",
            elapsedMs: 1
        },
        execution: {
            status: failure ? "FAIL" : "PASS",
            exitCode: failure ? 1 : 0,
            elapsedMs: 1,
            stdout: [
                "# tests 1",
                "# pass " + (failure ? 0 : 1),
                "# fail " + (failure ? 1 : 0),
                "# cancelled 0",
                "# skipped 0",
                "# todo 0"
            ].join("\\n"),
            stderr: "",
            error: null,
            signal: null
        }
    }]
};

fs.writeFileSync(
    target, JSON.stringify(report)
);

process.exit(
    mode === "native-exit" ? 1 : 0
);
`;

        const browserStub = `
const fs = require("node:fs");
const path = require("node:path");

const mode = process.env.DIAGNOSTIC_MODE;

const target = path.resolve(
    "test-results/runs",
    process.env.MOVEN_TEST_RUN_ID,
    "browser-source.json"
);

const listing = process.argv.includes("--list");

fs.mkdirSync(path.dirname(target), {
    recursive: true
});

if (!listing && mode === "browser-missing") {
    process.exit(1);
}

if (!listing && mode === "browser-corrupt") {
    fs.writeFileSync(target, "{invalid");
    process.exit(0);
}

const projects =
    !listing && mode === "reduced-matrix"
        ? [{name: "desktop"}]
        : [
            {name: "desktop"},
            {name: "mobile"}
        ];

const names =
    !listing && (
        mode === "incomplete-matrix" ||
        mode === "reduced-matrix"
    )
        ? ["desktop"]
        : ["desktop", "mobile"];

const failure = mode === "browser-report-fail";

const report = {
    config: {projects},
    errors: !listing && mode === "browser-global-error"
        ? [{message: "Diagnostic global error"}]
        : [],
    stats: {
        startTime: mode === "browser-stale"
            ? "2020-01-01T00:00:00Z"
            : new Date().toISOString(),
        duration: 0,
        expected: failure ? 0 : names.length,
        unexpected: failure ? names.length : 0,
        skipped: 0,
        flaky: 0
    },
    suites: [{
        title: "diagnostic",
        specs: [{
            id: "diagnostic-1",
            file: "diagnostic.spec.cjs",
            title: "Diagnostic scenario",
            tests: names.map(projectName => ({
                projectName,
                status: failure
                    ? "unexpected"
                    : "expected",
                expectedStatus: "passed",
                results: [{
                    status: failure
                        ? "failed"
                        : "passed",
                    duration: 1
                }]
            }))
        }]
    }]
};

if (listing) {
    console.log(JSON.stringify(report));
    process.exit(0);
}

fs.writeFileSync(
    target, JSON.stringify(report)
);

process.exit(
    mode === "browser-exit" ? 1 : 0
);
`;

        fs.writeFileSync(
            path.join(scripts, "run-tests.cjs"),
            nativeStub
        );

        fs.writeFileSync(
            path.join(playwright, "cli.cjs"),
            browserStub
        );

        const latest = path.join(
            results, "unified-latest.json"
        );

        const lock = path.join(
            results, ".unified-run.lock"
        );

        const cases = [
            ["success", "PASS", true],
            ["native-exit", "FAIL", true],
            ["browser-exit", "FAIL", true],
            ["native-missing", "FAIL", false],
            ["browser-missing", "FAIL", false],
            ["native-corrupt", "FAIL", false],
            ["browser-corrupt", "FAIL", false],
            ["native-stale", "FAIL", false],
            ["native-wrong-id", "FAIL", false],
            ["reduced-matrix", "FAIL", true],
            ["browser-stale", "FAIL", false],
            ["incomplete-matrix", "FAIL", true],
            ["native-report-fail", "FAIL", true],
            ["browser-report-fail", "FAIL", true],
            ["browser-global-error", "FAIL", true]
        ];

        const ids = new Set();

        function execute(mode, args = []) {
            return spawnSync(
                process.execPath,
                [
                    path.join(
                        scripts, "run-all-tests.cjs"
                    ),
                    ...args
                ],
                {
                    cwd: sandbox,
                    encoding: "utf8",
                    timeout: 15000,
                    env: {
                        ...process.env,
                        DIAGNOSTIC_MODE: mode
                    }
                }
            );
        }

        function check(name, callback) {
            try {
                callback();
                passed++;
                console.log("PASS", name);
            } catch (error) {
                console.error("FAIL", name);
                throw error;
            }
        }

        function checkExports(report) {
            const directory = path.join(
                results, "runs", report.runId
            );

            const exported = path.join(
                directory, "exports"
            );

            assert.equal(
                report.exports.status, "PASS"
            );

            assert.equal(
                report.exports.directory,
                "exports"
            );

            assert.deepEqual(
                fs.readdirSync(exported).sort(),
                [
                    "junit.xml",
                    "report.html",
                    "report.json"
                ]
            );

            assert.deepEqual(
                JSON.parse(
                    fs.readFileSync(
                        path.join(
                            exported, "report.json"
                        ),
                        "utf8"
                    )
                ),
                report
            );

            assert.ok(
                fs.readFileSync(
                    path.join(
                        exported, "report.html"
                    ),
                    "utf8"
                ).includes(report.runId)
            );

            const xml = fs.readFileSync(
                path.join(exported, "junit.xml"),
                "utf8"
            );

            assert.match(xml, /<testsuites\b/);

            if (report.status === "FAIL") {
                assert.match(
                    xml, /<(failure|error)\b/
                );
            }

            assert.ok(
                !fs.readdirSync(directory).some(
                    name => name.startsWith(
                        ".export-"
                    )
                )
            );
        }

        for (const [
            mode, expectedStatus, provenance
        ] of cases) {
            check(mode, () => {
                const result = execute(mode);

                assert.equal(
                    result.status,
                    expectedStatus === "PASS" ? 0 : 1,
                    result.stdout + result.stderr
                );

                const report = JSON.parse(
                    fs.readFileSync(latest, "utf8")
                );

                assert.equal(
                    report.status, expectedStatus
                );

                assert.equal(
                    report.provenanceVerified,
                    provenance
                );

                assert.ok(!ids.has(report.runId));
                ids.add(report.runId);

                assert.equal(
                    fs.existsSync(lock), false
                );

                const directory = path.join(
                    results, "runs", report.runId
                );

                assert.deepEqual(
                    JSON.parse(
                        fs.readFileSync(
                            path.join(
                                directory, "report.json"
                            )
                        )
                    ),
                    report
                );

                checkExports(report);

                for (const phase of Object.values(
                    report.phases
                )) {
                    assert.equal(
                        phase.runId, report.runId
                    );

                    if (!phase.report) continue;

                    const bytes = fs.readFileSync(
                        path.join(
                            directory, phase.report.file
                        )
                    );

                    assert.equal(
                        crypto.createHash("sha256")
                            .update(bytes)
                            .digest("hex"),
                        phase.report.sha256
                    );
                }

                if (mode === "native-missing") {
                    assert.equal(
                        report.phases.native.report,
                        null
                    );
                }

                if (mode === "browser-missing") {
                    assert.equal(
                        report.phases.browser.report,
                        null
                    );
                }

                if (
                    mode === "incomplete-matrix" ||
                    mode === "reduced-matrix"
                ) {
                    assert.equal(
                        report.summary.matrixComplete,
                        false
                    );
                }
            });
        }

        check("Existing lock prevents execution", () => {
            const previous = fs.readFileSync(latest);

            fs.writeFileSync(
                lock, "diagnostic-owner"
            );

            try {
                const result = execute("success");

                assert.equal(result.status, 1);

                assert.equal(
                    fs.readFileSync(lock, "utf8"),
                    "diagnostic-owner"
                );

                assert.deepEqual(
                    fs.readFileSync(latest),
                    previous
                );
            } finally {
                fs.unlinkSync(lock);
            }
        });

        check("Unknown argument rejected", () => {
            const previous = fs.readFileSync(latest);

            const result = execute(
                "success", ["--unknown"]
            );

            assert.equal(result.status, 2);

            assert.deepEqual(
                fs.readFileSync(latest),
                previous
            );

            assert.equal(
                fs.existsSync(lock), false
            );
        });

        check("Export write failure is atomic", () => {
            const result = execute(
                "export-write-fail"
            );

            assert.equal(
                result.status, 1,
                result.stdout + result.stderr
            );

            const report = JSON.parse(
                fs.readFileSync(latest, "utf8")
            );

            assert.equal(report.status, "FAIL");
            assert.equal(
                report.provenanceVerified, true
            );

            assert.equal(
                report.summary.status, "FAIL"
            );

            assert.equal(
                report.phases.native.exitCode, 0
            );

            assert.equal(
                report.phases.browser.exitCode, 0
            );

            assert.equal(
                report.exports.status, "FAIL"
            );

            assert.deepEqual(
                report.exports.files, []
            );

            assert.match(
                report.exports.error,
                /Injected export write failure/
            );

            assert.ok(!ids.has(report.runId));
            ids.add(report.runId);

            const directory = path.join(
                results, "runs", report.runId
            );

            assert.equal(
                fs.existsSync(
                    path.join(directory, "exports")
                ),
                false
            );

            assert.ok(
                !fs.readdirSync(directory).some(
                    name => name.startsWith(
                        ".export-"
                    )
                )
            );

            assert.deepEqual(
                JSON.parse(
                    fs.readFileSync(
                        path.join(
                            directory, "report.json"
                        )
                    )
                ),
                report
            );

            assert.equal(
                fs.existsSync(lock), false
            );
        });

        check("Recovery after failures", () => {
            const result = execute("success");

            assert.equal(
                result.status, 0,
                result.stdout + result.stderr
            );

            const report = JSON.parse(
                fs.readFileSync(latest)
            );

            assert.equal(report.status, "PASS");
            assert.equal(report.provenanceVerified, true);
            assert.ok(!ids.has(report.runId));

            checkExports(report);

            assert.equal(
                fs.existsSync(lock), false
            );
        });

        assert.equal(passed, 19);

        console.log("PASSED:", passed);
        console.log("TOTAL:", 19);
        console.log("FAILED:", 0);

    } finally {
        fs.rmSync(sandbox, {
            recursive: true,
            force: true
        });
    }

    console.log("PASS Temporary sandbox removed");
});
