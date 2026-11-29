"use strict";

const fs = require("node:fs");
const path = require("node:path");

function escapeXml(value) {
    return String(value ?? "")
        .replace(
            /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,
            "\uFFFD"
        )
        .replace(
            /[\uD800-\uDFFF]/gu,
            "\uFFFD"
        )
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");
}

function seconds(ms) {
    if (
        !Number.isFinite(ms) ||
        ms < 0
    ) {
        throw new TypeError("Invalid duration");
    }

    return (ms / 1000).toFixed(6);
}

function validateReport(report) {
    if (
        !report ||
        typeof report.runId !== "string" ||
        !["PASS", "FAIL"].includes(report.status)
    ) {
        throw new TypeError("Invalid unified report");
    }

    seconds(report.elapsedMs);

    if (
        report.status === "PASS" &&
        (
            !report.summary ||
            report.provenanceVerified !== true ||
            report.summary.status !== "PASS"
        )
    ) {
        throw new Error(
            "Unverified successful report"
        );
    }

    if (report.summary) {
        for (const name of ["native", "browser"]) {
            const group = report.summary[name];

            if (
                !group ||
                !group.counts ||
                !Array.isArray(group.rows)
            ) {
                throw new TypeError(
                    "Invalid report group: " + name
                );
            }
        }
    }

    return report;
}

function toJson(report) {
    validateReport(report);

    return JSON.stringify(
        report, null, 2
    ) + "\n";
}

function toHtml(report) {
    validateReport(report);

    const esc = escapeXml;

    const groupTable = (name, group) => {
        const c = group.counts;

        return `
<section>
<h2>${esc(name)}</h2>
<table>
<thead><tr>
<th>Total</th><th>PASS</th><th>FAIL</th>
<th>SKIP</th><th>Cancelled</th>
<th>TODO</th><th>Flaky</th><th>Success rate</th>
</tr></thead>
<tbody><tr>
<td>${esc(c.total)}</td>
<td>${esc(c.passed)}</td>
<td>${esc(c.failed)}</td>
<td>${esc(c.skipped)}</td>
<td>${esc(c.cancelled)}</td>
<td>${esc(c.todo)}</td>
<td>${esc(c.flaky)}</td>
<td>${group.successRate == null
    ? "N/A"
    : esc(group.successRate) + "%"}</td>
</tr></tbody>
</table>
<p>Duration: ${seconds(group.elapsedMs)} s</p>
</section>`;
    };

    const slowTable = (name, rows) => `
<section>
<h2>${esc(name)}</h2>
<table>
<thead><tr>
<th>File</th><th>Test</th>
<th>Project</th><th>Duration (ms)</th>
</tr></thead>
<tbody>
${rows.map(row => `
<tr>
<td>${esc(row.file)}</td>
<td>${esc(row.title)}</td>
<td>${esc(row.project)}</td>
<td>${esc(row.elapsedMs)}</td>
</tr>`).join("")}
</tbody>
</table>
${rows.length === 0
    ? "<p>No entries above threshold.</p>"
    : ""}
</section>`;

    const diagnostics = report.diagnostics;

    const diagnosticHtml = diagnostics
        ? `
<section>
<h2>Diagnostic artifacts</h2>
<p>Status: ${esc(diagnostics.status)}</p>
<p>Verified attachments:
${esc(diagnostics.verifiedAttachments ?? 0)}
/ ${esc(diagnostics.totalAttachments ?? 0)}</p>
<p>Missing required attachments:
${esc(diagnostics.missingRequiredAttachments ?? 0)}</p>
${Object.entries(diagnostics.byName ?? {})
    .map(([name, count]) =>
        `<p>${esc(name)}: ${esc(count)}</p>`
    ).join("")}
${(diagnostics.attachments ?? []).length ? `
<table>
<thead><tr>
<th>Project</th><th>Test</th><th>Attempt</th>
<th>Attachment</th><th>Storage</th>
<th>Bytes</th><th>SHA256</th><th>Status</th>
</tr></thead>
<tbody>
${diagnostics.attachments.map(item => `
<tr>
<td>${esc(item.project)}</td>
<td>${esc(item.title)}</td>
<td>${esc(item.attempt)}</td>
<td>${esc(item.name)}</td>
<td>${esc(item.storage)}
${item.path ? `<div>${esc(item.path)}</div>` : ""}
</td>
<td>${esc(item.bytes)}</td>
<td>${esc(item.sha256)}</td>
<td>${esc(item.status)}</td>
</tr>`).join("")}
</tbody>
</table>` : "<p>No diagnostic attachments.</p>"}
${[
    ...(diagnostics.errors ?? []),
    ...(diagnostics.missingRequired ?? [])
].map(error => `<p>${esc(
    typeof error === "string"
        ? error
        : JSON.stringify(error)
)}</p>`).join("")}
</section>`
        : "";

    const history = report.history;
    const comparison = history?.comparison;

    const countDelta = value =>
        value == null ? "N/A" :
        value > 0 ? "+" + value : String(value);

    const comparisonTable = (name, group, rows) =>
        group && rows ? `
<h3>${esc(name)}</h3>
<table>
<thead><tr>
<th>Total delta</th>
<th>PASS delta</th>
<th>FAIL delta</th>
<th>Matched</th>
<th>Added</th>
<th>Removed</th>
<th>New failures</th>
<th>Fixed failures</th>
</tr></thead>
<tbody><tr>
<td>${esc(countDelta(group.countsDelta.total))}</td>
<td>${esc(countDelta(group.countsDelta.passed))}</td>
<td>${esc(countDelta(group.countsDelta.failed))}</td>
<td>${esc(rows.matched)}</td>
<td>${esc(rows.added.length)}</td>
<td>${esc(rows.removed.length)}</td>
<td>${esc(rows.newFailures.length)}</td>
<td>${esc(rows.fixedFailures.length)}</td>
</tr></tbody>
</table>` : "";

    const historyHtml = history ? `
<section>
<h2>Run history</h2>
<p>Status: ${esc(history.status)}</p>
<p>Previous runs:
${esc(history.previousRuns?.length ?? 0)}</p>
<p>Invalid archives:
${esc(history.invalid?.length ?? 0)}</p>
<p>Incomplete archives:
${esc(history.incomplete?.length ?? 0)}</p>
${history.error
    ? `<p>${esc(history.error)}</p>` : ""}
<table>
<thead><tr>
<th>Run ID</th>
<th>Started</th>
<th>Status</th>
<th>Native</th>
<th>Browser</th>
<th>Duration (s)</th>
</tr></thead>
<tbody>
${(history.previousRuns ?? []).map(item => `
<tr>
<td>${esc(item.runId)}</td>
<td>${esc(item.startedAt)}</td>
<td>${esc(item.status)}</td>
<td>${esc(item.nativeCounts?.total ?? "N/A")}</td>
<td>${esc(item.browserCounts?.total ?? "N/A")}</td>
<td>${seconds(item.elapsedMs)}</td>
</tr>`).join("")}
</tbody>
</table>
${(history.invalid ?? []).map(item =>
    `<p>Invalid: ${esc(item.directory)}:
    ${esc(item.error)}</p>`
).join("")}
${(history.incomplete ?? []).map(item =>
    `<p>Incomplete: ${esc(item)}</p>`
).join("")}
</section>
<section>
<h2>Run comparison</h2>
${comparison ? `
<p>Status: ${esc(comparison.status)}</p>
<p>Baseline: ${esc(comparison.baselineRunId)}</p>
<p>Current: ${esc(comparison.currentRunId)}</p>
<p>Duration delta (ms):
${esc(countDelta(comparison.elapsedMsDelta))}</p>
<p>Same Git commit:
${esc(comparison.sameCommit)}</p>
${comparisonTable(
    "Native tests",
    comparison.native,
    comparison.native?.tests
)}
${comparisonTable(
    "Browser executions",
    comparison.browser,
    comparison.browser?.executions
)}
${(comparison.native?.unavailableTestDetails ?? [])
    .map(file =>
        `<p>Individual details unavailable:
        ${esc(file)}</p>`
    ).join("")}
${comparison.browser?.projects?.length ? `
<h3>Browser configuration comparison</h3>
<table>
<thead><tr>
<th>Configuration</th>
<th>Status</th>
<th>Total delta</th>
<th>FAIL delta</th>
</tr></thead>
<tbody>
${comparison.browser.projects.map(item => `
<tr>
<td>${esc(item.project)}</td>
<td>${esc(item.status)}</td>
<td>${esc(countDelta(item.delta?.total))}</td>
<td>${esc(countDelta(item.delta?.failed))}</td>
</tr>`).join("")}
</tbody>
</table>` : ""}
` : "<p>No verified baseline available.</p>"}
</section>` : "";

    const summary = report.summary;

    const body = summary
        ? `
${groupTable("Native tests", summary.native)}
<section>
<h2>Native files</h2>
<p>Passed: ${esc(summary.native.files.passed)}
/ ${esc(summary.native.files.total)}</p>
<p>Legacy files: ${esc(summary.native.legacy.passed)}
/ ${esc(summary.native.legacy.total)}</p>
<p>Legacy timings are file-level only.</p>
<p>Unknown test counts:
${esc(summary.native.unknownTestCounts)}</p>
</section>
${groupTable("Browser executions", summary.browser)}
<section>
<h2>Browser matrix</h2>
<p>Scenarios: ${esc(summary.browser.scenarios)}</p>
<table>
<thead><tr>
<th>Configuration</th><th>Total</th>
<th>PASS</th><th>FAIL</th><th>SKIP</th>
</tr></thead>
<tbody>
${Object.entries(summary.browser.projects)
    .map(([name, c]) => `
<tr>
<td>${esc(name)}</td>
<td>${esc(c.total)}</td>
<td>${esc(c.passed)}</td>
<td>${esc(c.failed)}</td>
<td>${esc(c.skipped)}</td>
</tr>`).join("")}
</tbody>
</table>
</section>
${slowTable(
    "Slow Native files",
    summary.slow?.nativeFiles ?? []
)}
${slowTable(
    "Slow Native tests",
    summary.slow?.nativeTests ?? []
)}
${slowTable(
    "Slow browser executions",
    summary.slow?.browserExecutions ?? []
)}`
        : "<p>Normalized results unavailable.</p>";

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport"
 content="width=device-width,initial-scale=1">
<title>MOVEN Test Report</title>
<style>
*{box-sizing:border-box}
body{font:15px system-ui,sans-serif;
background:#f3f5f8;color:#182235;
margin:0;padding:24px}
main{max-width:1100px;margin:auto}
header,section{background:white;
border:1px solid #dce2ea;
border-radius:12px;padding:20px;
margin-bottom:16px;overflow-x:auto}
h1,h2{margin-top:0}
h2{font-size:20px}
table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:10px;
border-bottom:1px solid #e3e7ee}
th{background:#eef2f7}
td{overflow-wrap:anywhere}
.PASS{color:#167342}
.FAIL{color:#b42318}
.meta{color:#526174;overflow-wrap:anywhere}
@media(max-width:600px){
body{padding:10px}
header,section{padding:14px}
th,td{padding:8px}
}
</style>
</head>
<body>
<main>
<header>
<h1>MOVEN Test Report</h1>
<h2 class="${esc(report.status)}">
${esc(report.status)}</h2>
<p class="meta">Run ID: ${esc(report.runId)}</p>
<p class="meta">Commit: ${esc(report.commit)}</p>
<p>Duration: ${seconds(report.elapsedMs)} s</p>
<p>Provenance verified:
${esc(report.provenanceVerified)}</p>
</header>
${body}
${diagnosticHtml}
${historyHtml}
<section>
<h2>Errors</h2>
${(report.errors ?? []).length
    ? `<ul>${report.errors.map(
        error => `<li>${esc(error)}</li>`
    ).join("")}</ul>`
    : "<p>No report errors.</p>"}
</section>
</main>
</body>
</html>`;
}

function junitCases(report) {
    const groups = [];

    if (!report.summary) {
        return [{
            name: "Infrastructure",
            cases: [{
                name: "Unified report unavailable",
                classname: "MOVEN.Infrastructure",
                elapsedMs: 0,
                status: "ERROR",
                message: (report.errors ?? [])
                    .join("; ") ||
                    "Normalized results unavailable"
            }]
        }];
    }

    const native = [];
    const legacy = [];
    const browser = [];

    for (const row of report.summary.native.rows) {
        if (row.format === "legacy") {
            legacy.push({
                name: row.file,
                classname: "MOVEN.LegacyFile",
                elapsedMs: row.elapsedMs,
                status: row.status,
                message: "Legacy file execution"
            });

            continue;
        }

        if (row.testDetails?.complete) {
            for (const item of row.testDetails.rows) {
                native.push({
                    name: item.title,
                    classname: row.file,
                    elapsedMs: item.elapsedMs,
                    status: item.status
                });
            }
        } else {
            native.push({
                name: row.file,
                classname: "MOVEN.NativeFileFallback",
                elapsedMs: row.elapsedMs,
                status: row.status,
                message:
                    "Individual test details incomplete"
            });
        }
    }

    for (const row of report.summary.browser.rows) {
        let status = "PASS";

        if (row.counts.skipped) {
            status = "SKIP";
        } else if (row.counts.cancelled) {
            status = "ERROR";
        } else if (
            row.counts.failed ||
            row.counts.flaky
        ) {
            status = "FAIL";
        }

        browser.push({
            name: row.title,
            classname:
                row.project + "." + row.file,
            elapsedMs: row.elapsedMs,
            status,
            message:
                "Outcome: " + row.outcome +
                "; expected: " + row.expectedStatus +
                "; actual: " + row.finalStatus
        });
    }

    groups.push(
        {name: "Native", cases: native},
        {name: "Legacy files", cases: legacy},
        {name: "Browser", cases: browser}
    );

    if (report.status === "FAIL") {
        groups.push({
            name: "Infrastructure",
            cases: [{
                name: "Unified execution failed",
                classname: "MOVEN.Infrastructure",
                elapsedMs: 0,
                status: "ERROR",
                message: (report.errors ?? [])
                    .join("; ") ||
                    "Unified runner returned FAIL"
            }]
        });
    }

    return groups;
}

function toJunit(report) {
    validateReport(report);

    const esc = escapeXml;

    const groups = junitCases(report);

    function totals(cases) {
        return {
            tests: cases.length,
            failures: cases.filter(
                c => c.status === "FAIL"
            ).length,
            errors: cases.filter(
                c => ![
                    "PASS", "FAIL", "SKIP"
                ].includes(c.status)
            ).length,
            skipped: cases.filter(
                c => c.status === "SKIP"
            ).length
        };
    }

    function attributes(counts) {
        return Object.entries(counts)
            .map(([key, value]) =>
                `${key}="${value}"`
            ).join(" ");
    }

    function testcase(item) {
        const status = item.status;
        const message = esc(
            item.message ?? status
        );

        let body = "";

        if (status === "FAIL") {
            body = `<failure message="${message}"/>`;
        } else if (status === "SKIP") {
            body = `<skipped message="${message}"/>`;
        } else if (status !== "PASS") {
            body = `<error message="${message}"/>`;
        }

        return `<testcase name="${esc(item.name)}" ` +
            `classname="${esc(item.classname)}" ` +
            `time="${seconds(item.elapsedMs)}">` +
            body + "</testcase>";
    }

    const all = groups.flatMap(
        group => group.cases
    );

    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
        `<testsuites name="MOVEN" ` +
        `${attributes(totals(all))} ` +
        `time="${seconds(report.elapsedMs)}">\n` +
        groups.map(group =>
            `<testsuite name="${esc(group.name)}" ` +
            `${attributes(totals(group.cases))} ` +
            `time="${seconds(group.cases.reduce(
                (sum, item) =>
                    sum + item.elapsedMs,
                0
            ))}">\n` +
            group.cases.map(testcase).join("\n") +
            "\n</testsuite>"
        ).join("\n") +
        "\n</testsuites>\n";
}

function exportReports(report, directory) {
    const files = {
        "report.json": toJson(report),
        "report.html": toHtml(report),
        "junit.xml": toJunit(report)
    };

    fs.mkdirSync(directory, {
        recursive: true,
        mode: 0o700
    });

    for (const name of Object.keys(files)) {
        if (fs.existsSync(
            path.join(directory, name)
        )) {
            throw new Error(
                "Export destination exists: " + name
            );
        }
    }

    for (const [name, content] of
        Object.entries(files)) {
        fs.writeFileSync(
            path.join(directory, name),
            content,
            {flag: "wx", mode: 0o600}
        );
    }

    return Object.keys(files);
}


function exportReportsAtomic(report, directory) {
    const destination = path.resolve(directory);
    const parent = path.dirname(destination);

    fs.mkdirSync(parent, {
        recursive: true,
        mode: 0o700
    });

    if (fs.existsSync(destination)) {
        throw new Error(
            "Export destination exists: " + destination
        );
    }

    const temporary = fs.mkdtempSync(
        path.join(parent, ".export-")
    );

    try {
        const files = exportReports(
            report, temporary
        );

        if (fs.existsSync(destination)) {
            throw new Error(
                "Export destination exists: " +
                destination
            );
        }

        fs.renameSync(
            temporary, destination
        );

        return files;
    } finally {
        fs.rmSync(temporary, {
            recursive: true,
            force: true
        });
    }
}

module.exports = Object.freeze({
    escapeXml,
    toJson,
    toHtml,
    toJunit,
    exportReports,
    exportReportsAtomic
});
