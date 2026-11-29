"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function digest(bytes) {
    return crypto.createHash("sha256")
        .update(bytes)
        .digest("hex");
}

function inside(root, target) {
    const relative = path.relative(root, target);

    return relative !== "" &&
        relative !== ".." &&
        !relative.startsWith(".." + path.sep) &&
        !path.isAbsolute(relative);
}

function indexArtifacts(
    report, directory, runId,
    {requireFailureAttachments = false} = {}
) {
    if (
        !report ||
        !Array.isArray(report.suites)
    ) {
        throw new TypeError(
            "Invalid browser report"
        );
    }

    if (
        typeof runId !== "string" ||
        !runId.trim()
    ) {
        throw new TypeError("Invalid run ID");
    }

    const root = fs.realpathSync(directory);

    const attachments = [];
    const errors = [];

    let executions = 0;
    let attempts = 0;
    let failedAttempts = 0;
    let attemptsWithAttachments = 0;
    const missingRequired = [];

    function visit(suite) {
        for (const spec of suite.specs ?? []) {
            for (const test of spec.tests ?? []) {
                executions++;

                for (const [attempt, result] of
                    (test.results ?? []).entries()) {

                    attempts++;

                    if (
                        result.status !== "passed" &&
                        result.status !== "skipped"
                    ) {
                        failedAttempts++;
                    }

                    const items =
                        result.attachments ?? [];

                    if (
                        requireFailureAttachments &&
                        result.status !== "passed" &&
                        result.status !== "skipped"
                    ) {
                        for (const required of [
                            "screenshot",
                            "trace",
                            "browser-console",
                            "network-journal"
                        ]) {
                            if (!items.some(
                                item => item.name === required
                            )) {
                                missingRequired.push({
                                    specId: spec.id ?? null,
                                    project: test.projectName ?? null,
                                    attempt,
                                    name: required,
                                    error: "Required attachment missing"
                                });
                            }
                        }
                    }

                    if (items.length) {
                        attemptsWithAttachments++;
                    }

                    for (const [position, item] of
                        items.entries()) {

                        const entry = {
                            runId,
                            specId: spec.id ?? null,
                            file: spec.file ?? null,
                            title: spec.title ?? null,
                            project:
                                test.projectName ?? null,
                            attempt,
                            retry:
                                result.retry ?? attempt,
                            attemptStatus:
                                result.status ?? null,
                            position,
                            name: item.name ?? null,
                            contentType:
                                item.contentType ?? null,
                            status: "PASS"
                        };

                        try {
                            let bytes;

                            if (
                                typeof item.path ===
                                "string"
                            ) {
                                const candidate =
                                    path.resolve(item.path);

                                const canonical =
                                    fs.realpathSync(candidate);

                                if (
                                    !inside(root, canonical)
                                ) {
                                    throw new Error(
                                        "Attachment outside run directory"
                                    );
                                }

                                if (
                                    !fs.statSync(canonical)
                                        .isFile()
                                ) {
                                    throw new Error(
                                        "Attachment is not a file"
                                    );
                                }

                                bytes =
                                    fs.readFileSync(canonical);

                                entry.storage = "file";

                                entry.path = path.relative(
                                    root, canonical
                                ).split(path.sep).join("/");

                            } else if (
                                typeof item.body ===
                                "string"
                            ) {
                                if (
                                    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
                                        .test(item.body)
                                ) {
                                    throw new Error(
                                        "Invalid base64 attachment"
                                    );
                                }

                                bytes = Buffer.from(
                                    item.body, "base64"
                                );

                                entry.storage = "embedded";

                                entry.source =
                                    "browser-report";

                            } else {
                                throw new Error(
                                    "Attachment content unavailable"
                                );
                            }

                            if (!bytes.length) {
                                throw new Error(
                                    "Empty attachment"
                                );
                            }

                            entry.bytes = bytes.length;
                            entry.sha256 = digest(bytes);

                        } catch (error) {
                            entry.status = "FAIL";

                            entry.error =
                                error.code === "ENOENT"
                                ? "Attachment file missing"
                                : String(
                                    error.message || error
                                );

                            errors.push({
                                specId: entry.specId,
                                project: entry.project,
                                attempt,
                                position,
                                name: entry.name,
                                error: entry.error
                            });
                        }

                        attachments.push(entry);
                    }
                }
            }
        }

        for (const child of suite.suites ?? []) {
            visit(child);
        }
    }

    for (const suite of report.suites) {
        visit(suite);
    }

    const verified = attachments.filter(
        item => item.status === "PASS"
    );

    const byName = Object.create(null);

    for (const item of verified) {
        const name = item.name ?? "unknown";

        byName[name] = (byName[name] ?? 0) + 1;
    }

    return {
        schemaVersion: 1,
        runId,
        status: errors.length || missingRequired.length
            ? "FAIL" : "PASS",
        executions,
        attempts,
        failedAttempts,
        attemptsWithAttachments,
        totalAttachments: attachments.length,
        verifiedAttachments: verified.length,
        invalidAttachments: errors.length,
        missingRequiredAttachments: missingRequired.length,
        missingRequired,
        totalBytes: verified.reduce(
            (sum, item) => sum + item.bytes,
            0
        ),
        byName,
        attachments,
        errors
    };
}

module.exports = Object.freeze({
    indexArtifacts
});
