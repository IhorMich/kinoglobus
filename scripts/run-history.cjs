"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const COUNT_KEYS = [
    "total", "passed", "failed", "skipped",
    "cancelled", "todo", "flaky"
];

function requireValue(condition, message) {
    if (!condition) {
        throw new TypeError(message);
    }
}

function validCounts(counts) {
    return counts &&
        COUNT_KEYS.every(key =>
            Number.isSafeInteger(counts[key]) &&
            counts[key] >= 0
        ) &&
        counts.total === COUNT_KEYS
            .slice(1)
            .reduce((sum, key) => sum + counts[key], 0);
}

function validateReport(report) {
    requireValue(
        report &&
        report.schemaVersion === 1 &&
        typeof report.runId === "string" &&
        report.runId.length > 0 &&
        ["PASS", "FAIL"].includes(report.status),
        "Invalid unified report"
    );

    requireValue(
        typeof report.startedAt === "string" &&
        typeof report.finishedAt === "string" &&
        Number.isFinite(Date.parse(report.startedAt)) &&
        Number.isFinite(Date.parse(report.finishedAt)) &&
        Date.parse(report.finishedAt) >=
            Date.parse(report.startedAt) &&
        Number.isFinite(report.elapsedMs) &&
        report.elapsedMs >= 0,
        "Invalid run timing"
    );

    if (report.status === "PASS") {
        requireValue(
            report.provenanceVerified === true &&
            report.summary?.status === "PASS",
            "Unverified successful report"
        );
    }

    if (report.summary) {
        for (const name of ["native", "browser"]) {
            const group = report.summary[name];

            requireValue(
                group &&
                validCounts(group.counts) &&
                Array.isArray(group.rows),
                "Invalid group: " + name
            );
        }
    }

    return report;
}

function readRun(directory) {
    const file = path.join(directory, "report.json");

    requireValue(
        !fs.lstatSync(file).isSymbolicLink(),
        "Symbolic report path rejected"
    );

    const report = validateReport(
        JSON.parse(fs.readFileSync(file, "utf8"))
    );

    requireValue(
        report.runId === path.basename(directory),
        "Run identity mismatch"
    );

    const verified = [];

    for (const name of ["native", "browser"]) {
        const phase = report.phases?.[name];

        if (!phase?.report) {
            requireValue(
                report.status !== "PASS",
                "Missing successful phase: " + name
            );
            continue;
        }

        const expected = name + ".json";

        requireValue(
            phase.report.file === expected,
            "Invalid phase filename"
        );

        const raw = path.join(directory, expected);

        requireValue(
            !fs.lstatSync(raw).isSymbolicLink(),
            "Symbolic phase path rejected"
        );

        const bytes = fs.readFileSync(raw);

        const hash = crypto.createHash("sha256")
            .update(bytes).digest("hex");

        requireValue(
            hash === phase.report.sha256 &&
            bytes.length === phase.report.bytes,
            "Phase integrity mismatch: " + name
        );

        verified.push(name);
    }

    return {report, verified};
}

function listHistory(root) {
    const runs = [];
    const invalid = [];
    const incomplete = [];

    for (const entry of fs.readdirSync(root, {
        withFileTypes: true
    })) {
        if (entry.isSymbolicLink()) {
            invalid.push({
                directory: entry.name,
                error: "Symbolic run directory rejected"
            });
            continue;
        }

        if (!entry.isDirectory()) continue;

        const directory = path.join(root, entry.name);

        if (!fs.existsSync(
            path.join(directory, "report.json")
        )) {
            incomplete.push(entry.name);
            continue;
        }

        try {
            const {report, verified} = readRun(directory);

            runs.push({
                runId: report.runId,
                status: report.status,
                commit: report.commit ?? null,
                startedAt: report.startedAt,
                finishedAt: report.finishedAt,
                elapsedMs: report.elapsedMs,
                provenanceVerified:
                    report.provenanceVerified === true,
                verifiedPhases: verified,
                nativeCounts:
                    report.summary?.native.counts ?? null,
                browserCounts:
                    report.summary?.browser.counts ?? null,
                exports:
                    report.exports?.status ?? null,
                diagnostics:
                    report.diagnostics?.status ?? null
            });
        } catch (error) {
            invalid.push({
                directory: entry.name,
                error: String(error.message || error)
            });
        }
    }

    runs.sort((a, b) =>
        Date.parse(b.startedAt) -
        Date.parse(a.startedAt) ||
        a.runId.localeCompare(b.runId)
    );

    invalid.sort((a, b) =>
        a.directory.localeCompare(b.directory)
    );

    incomplete.sort();

    return {schemaVersion: 1, runs, invalid, incomplete};
}

function delta(before, after) {
    return Object.fromEntries(
        COUNT_KEYS.map(key => [
            key, after[key] - before[key]
        ])
    );
}

function nativeFiles(group) {
    return group.rows.map(row => ({
        id: row.file,
        file: row.file,
        status: row.status
    }));
}

function nativeTests(group) {
    const rows = [];
    const unavailable = [];

    for (const file of group.rows) {
        if (file.format === "legacy") continue;

        if (!file.testDetails?.complete) {
            unavailable.push(file.file);
            continue;
        }

        const items = file.testDetails.rows;
        const counts = new Map();

        for (const item of items) {
            counts.set(
                item.title,
                (counts.get(item.title) ?? 0) + 1
            );
        }

        if ([...counts.values()].some(n => n > 1)) {
            unavailable.push(file.file);
            continue;
        }

        for (const item of items) {
            rows.push({
                id: JSON.stringify([
                    file.file, item.title
                ]),
                file: file.file,
                title: item.title,
                status: item.status
            });
        }
    }

    return {rows, unavailable};
}

function browserTests(group) {
    return group.rows.map(row => {
        requireValue(
            validCounts(row.counts) &&
            row.counts.total === 1,
            "Invalid browser execution counts"
        );

        const status = COUNT_KEYS.slice(1).find(
            key => row.counts[key] === 1
        );

        return {
            id: row.id,
            file: row.file,
            title: row.title,
            project: row.project,
            status: {
                passed: "PASS",
                failed: "FAIL",
                skipped: "SKIP",
                cancelled: "CANCELLED",
                todo: "TODO",
                flaky: "FLAKY"
            }[status]
        };
    });
}

function compareRows(before, after) {
    function index(rows) {
        const result = new Map();

        for (const row of rows) {
            requireValue(
                typeof row.id === "string" &&
                !result.has(row.id),
                "Invalid or duplicate test identity"
            );

            result.set(row.id, row);
        }

        return result;
    }

    const old = index(before);
    const current = index(after);

    const result = {
        matched: 0,
        unchanged: 0,
        added: [],
        removed: [],
        changed: [],
        newFailures: [],
        fixedFailures: []
    };

    const failed = status =>
        ["FAIL", "TIMEOUT", "CANCELLED", "FLAKY"]
            .includes(status);

    for (const [id, row] of current) {
        if (!old.has(id)) {
            result.added.push(row);
            continue;
        }

        result.matched++;

        const previous = old.get(id);

        if (previous.status === row.status) {
            result.unchanged++;
            continue;
        }

        const change = {
            ...row,
            previousStatus: previous.status
        };

        result.changed.push(change);

        if (!failed(previous.status) &&
            failed(row.status)) {
            result.newFailures.push(change);
        }

        if (failed(previous.status) &&
            row.status === "PASS") {
            result.fixedFailures.push(change);
        }
    }

    for (const [id, row] of old) {
        if (!current.has(id)) {
            result.removed.push(row);
        }
    }

    return result;
}

function compareProjects(before, after) {
    const names = new Set([
        ...Object.keys(before),
        ...Object.keys(after)
    ]);

    return [...names].sort().map(name => {
        const old = Object.hasOwn(before, name)
            ? before[name] : null;

        const current = Object.hasOwn(after, name)
            ? after[name] : null;

        return {
            project: name,
            status: !old ? "ADDED" :
                !current ? "REMOVED" : "MATCHED",
            before: old,
            after: current,
            delta: old && current
                ? delta(old, current) : null
        };
    });
}

function compareRuns(before, after) {
    validateReport(before);
    validateReport(after);

    requireValue(
        before.runId !== after.runId,
        "Cannot compare identical run IDs"
    );

    const result = {
        schemaVersion: 1,
        baselineRunId: before.runId,
        currentRunId: after.runId,
        baselineStatus: before.status,
        currentStatus: after.status,
        sameCommit: before.commit === after.commit,
        provenanceVerified:
            before.provenanceVerified === true &&
            after.provenanceVerified === true,
        elapsedMsDelta: Number(
            (after.elapsedMs - before.elapsedMs)
                .toFixed(2)
        ),
        status: "UNAVAILABLE",
        native: null,
        browser: null
    };

    if (!before.summary || !after.summary ||
        !result.provenanceVerified) {
        return result;
    }

    const oldNative = before.summary.native;
    const newNative = after.summary.native;

    const oldBrowser = before.summary.browser;
    const newBrowser = after.summary.browser;

    const oldTests = nativeTests(oldNative);
    const newTests = nativeTests(newNative);

    const unavailable = [...new Set([
        ...oldTests.unavailable,
        ...newTests.unavailable
    ])].sort();

    const excluded = new Set(unavailable);

    result.native = {
        countsDelta: delta(
            oldNative.counts, newNative.counts
        ),
        files: compareRows(
            nativeFiles(oldNative),
            nativeFiles(newNative)
        ),
        tests: compareRows(
            oldTests.rows.filter(
                row => !excluded.has(row.file)
            ),
            newTests.rows.filter(
                row => !excluded.has(row.file)
            )
        ),
        unavailableTestDetails: unavailable
    };

    result.browser = {
        countsDelta: delta(
            oldBrowser.counts, newBrowser.counts
        ),
        executions: compareRows(
            browserTests(oldBrowser),
            browserTests(newBrowser)
        ),
        projects: compareProjects(
            oldBrowser.projects,
            newBrowser.projects
        )
    };

    result.status =
        unavailable.length ||
        before.summary.matrixComplete !== true ||
        after.summary.matrixComplete !== true
            ? "PARTIAL" : "COMPLETE";

    return result;
}

module.exports = Object.freeze({
    listHistory,
    readRun,
    compareRuns
});
