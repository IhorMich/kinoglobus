"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const {
    indexArtifacts
} = require("../scripts/artifact-index.cjs");

function sandbox(fn) {
    const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), "moven-artifact-")
    );

    try {
        fn(directory);
    } finally {
        fs.rmSync(directory, {
            recursive: true,
            force: true
        });
    }
}

function fixture(attachments = []) {
    return {
        suites: [{
            suites: [{
                specs: [{
                    id: "fixture-1",
                    file: "fixture.spec.cjs",
                    title: "Diagnostic fixture",
                    tests: [{
                        projectName: "desktop",
                        results: [{
                            status: "failed",
                            retry: 0,
                            attachments
                        }]
                    }]
                }]
            }]
        }]
    };
}

test("File attachment identity and hash retained", () => {
    sandbox(directory => {
        const file = path.join(directory, "test.png");
        const bytes = Buffer.from("synthetic");

        fs.writeFileSync(file, bytes);

        const index = indexArtifacts(
            fixture([{
                name: "screenshot",
                contentType: "image/png",
                path: file
            }]),
            directory,
            "run-1"
        );

        const row = index.attachments[0];

        assert.equal(index.status, "PASS");
        assert.equal(index.verifiedAttachments, 1);
        assert.equal(row.path, "test.png");
        assert.equal(row.runId, "run-1");
        assert.equal(row.specId, "fixture-1");
        assert.equal(row.project, "desktop");
        assert.equal(row.attempt, 0);
        assert.equal(row.bytes, bytes.length);

        assert.equal(
            row.sha256,
            crypto.createHash("sha256")
                .update(bytes).digest("hex")
        );
    });
});

test("Embedded attachment is indexed", () => {
    sandbox(directory => {
        const index = indexArtifacts(
            fixture([{
                name: "browser-console",
                body: Buffer.from("{}").toString("base64")
            }]),
            directory,
            "run-2"
        );

        assert.equal(index.status, "PASS");
        assert.equal(index.attachments[0].storage, "embedded");
        assert.equal(index.totalBytes, 2);
    });
});

test("Missing attachment is explicit failure", () => {
    sandbox(directory => {
        const index = indexArtifacts(
            fixture([{
                name: "trace",
                path: path.join(directory, "missing.zip")
            }]),
            directory,
            "run-3"
        );

        assert.equal(index.status, "FAIL");
        assert.equal(index.invalidAttachments, 1);
        assert.equal(index.verifiedAttachments, 0);
        assert.equal(
            index.errors[0].error,
            "Attachment file missing"
        );
    });
});

test("External attachment path is rejected", () => {
    sandbox(directory => {
        const index = indexArtifacts(
            fixture([{
                name: "external",
                path: __filename
            }]),
            directory,
            "run-4"
        );

        assert.equal(index.status, "FAIL");

        assert.match(
            index.errors[0].error,
            /outside run directory/
        );
    });
});

test("Symlink escaping run directory is rejected", () => {
    sandbox(directory => {
        const link = path.join(directory, "escape");

        fs.symlinkSync(__filename, link);

        const index = indexArtifacts(
            fixture([{name: "trace", path: link}]),
            directory,
            "run-5"
        );

        assert.equal(index.status, "FAIL");
        assert.equal(index.verifiedAttachments, 0);
    });
});

test("Empty and malformed attachments rejected", () => {
    sandbox(directory => {
        const index = indexArtifacts(
            fixture([
                {name: "empty", body: ""},
                {name: "invalid", body: "%%%"},
                {name: "missing"}
            ]),
            directory,
            "run-6"
        );

        assert.equal(index.status, "FAIL");
        assert.equal(index.invalidAttachments, 3);
    });
});

test("Successful run without attachments is valid", () => {
    sandbox(directory => {
        const report = fixture();

        report.suites[0].suites[0]
            .specs[0].tests[0]
            .results[0].status = "passed";

        const index = indexArtifacts(
            report, directory, "run-7"
        );

        assert.equal(index.status, "PASS");
        assert.equal(index.executions, 1);
        assert.equal(index.attempts, 1);
        assert.equal(index.failedAttempts, 0);
        assert.equal(index.totalAttachments, 0);
    });
});

test("Retry identity is preserved", () => {
    sandbox(directory => {
        const report = fixture([{
            name: "console",
            body: "e30="
        }]);

        const results = report.suites[0].suites[0]
            .specs[0].tests[0].results;

        results.push({
            status: "passed",
            retry: 1,
            attachments: [{
                name: "console",
                body: "e30="
            }]
        });

        const index = indexArtifacts(
            report, directory, "run-8"
        );

        assert.equal(index.attempts, 2);
        assert.equal(index.failedAttempts, 1);
        assert.equal(index.attachments[1].attempt, 1);
        assert.equal(index.attachments[1].retry, 1);
        assert.equal(index.byName.console, 2);
    });
});

test("Index does not mutate browser evidence", () => {
    sandbox(directory => {
        const report = fixture([{
            name: "console",
            body: "e30="
        }]);

        const before = JSON.stringify(report);

        indexArtifacts(
            report, directory, "run-9"
        );

        assert.equal(
            JSON.stringify(report), before
        );
    });
});

test("Malformed report and run ID rejected", () => {
    sandbox(directory => {
        assert.throws(() =>
            indexArtifacts(
                {}, directory, "run-10"
            )
        );

        assert.throws(() =>
            indexArtifacts(
                fixture(), directory, ""
            )
        );
    });
});


require("node:test")(
    "Strict mode detects entirely absent failure attachments",
    () => {
        const assert = require("node:assert/strict");
        const {indexArtifacts} = require(
            "../scripts/artifact-index.cjs"
        );

        const report = {
            suites: [{
                specs: [{
                    id: "missing",
                    title: "Missing diagnostics",
                    file: "diagnostic.spec.cjs",
                    tests: [{
                        projectName: "desktop",
                        results: [{
                            status: "failed",
                            attachments: []
                        }]
                    }]
                }]
            }]
        };

        const index = indexArtifacts(
            report,
            __dirname,
            "strict-test",
            {requireFailureAttachments: true}
        );

        assert.equal(index.status, "FAIL");
        assert.equal(index.missingRequiredAttachments, 4);
        assert.equal(index.invalidAttachments, 0);

        assert.deepEqual(
            index.missingRequired.map(item => item.name),
            [
                "screenshot",
                "trace",
                "browser-console",
                "network-journal"
            ]
        );
    }
);

require("node:test")(
    "Strict mode accepts passed attempt without attachments",
    () => {
        const assert = require("node:assert/strict");
        const {indexArtifacts} = require(
            "../scripts/artifact-index.cjs"
        );

        const report = {
            suites: [{
                specs: [{
                    id: "success",
                    tests: [{
                        projectName: "desktop",
                        results: [{
                            status: "passed",
                            attachments: []
                        }]
                    }]
                }]
            }]
        };

        const index = indexArtifacts(
            report,
            __dirname,
            "strict-success",
            {requireFailureAttachments: true}
        );

        assert.equal(index.status, "PASS");
        assert.equal(index.missingRequiredAttachments, 0);
    }
);
