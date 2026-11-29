"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const {
    cleanReports
} = require("../scripts/clean-reports.cjs");

function fixture(t) {
    const dir = fs.mkdtempSync(
        path.join(os.tmpdir(), "moven-cleanup-")
    );

    t.after(() => fs.rmSync(dir, {
        recursive: true,
        force: true
    }));

    return dir;
}

test("Cleanup preview preserves temporary report", t => {
    const dir = fixture(t);
    const file = path.join(dir, "syntax-latest.json");
    fs.writeFileSync(file, "temporary");

    const result = cleanReports(dir);

    assert.equal(result.status, "PASS");
    assert.equal(result.candidates.length, 1);
    assert.deepEqual(result.removed, []);
    assert.equal(fs.readFileSync(file, "utf8"), "temporary");
    assert.equal(fs.existsSync(path.join(
        dir, ".unified-run.lock"
    )), false);
});

test("Explicit cleanup preserves historical and diagnostic reports", t => {
    const dir = fixture(t);

    const preserved = [
        "latest.json",
        "unified-latest.json",
        "runs/example/report.json",
        "runs/example/native.json",
        "runs/example/browser.json",
        "runs/example/artifacts/trace.zip",
        "exports/example/report.html",
        "playwright/results.json",
        "unknown.json"
    ];

    for (const name of preserved) {
        const file = path.join(dir, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, name);
    }

    fs.writeFileSync(
        path.join(dir, "syntax-latest.json"),
        "temporary"
    );

    const result = cleanReports(dir, { apply: true });

    assert.deepEqual(result.removed, ["syntax-latest.json"]);

    for (const name of preserved) {
        assert.equal(
            fs.readFileSync(path.join(dir, name), "utf8"),
            name
        );
    }
});

test("Repeated cleanup is harmless", t => {
    const dir = fixture(t);

    fs.writeFileSync(
        path.join(dir, "syntax-latest.json"), "temporary"
    );

    cleanReports(dir, { apply: true });

    assert.deepEqual(
        cleanReports(dir, { apply: true }).removed,
        []
    );
});

test("Missing report directory is harmless", t => {
    const dir = fixture(t);
    const missing = path.join(dir, "missing");

    assert.equal(cleanReports(missing).status, "PASS");
    assert.equal(fs.existsSync(missing), false);
});

test("Active runner lock blocks cleanup and remains intact", t => {
    const dir = fixture(t);
    const lock = path.join(dir, ".unified-run.lock");
    const file = path.join(dir, "syntax-latest.json");

    fs.writeFileSync(lock, "existing owner");
    fs.writeFileSync(file, "temporary");

    assert.throws(() => cleanReports(dir, { apply: true }));
    assert.equal(fs.readFileSync(lock, "utf8"), "existing owner");
    assert.equal(fs.readFileSync(file, "utf8"), "temporary");
});

test("Symbolic link cleanup target is rejected", t => {
    const dir = fixture(t);
    const target = path.join(dir, "protected.json");

    fs.writeFileSync(target, "protected");

    fs.symlinkSync(
        target,
        path.join(dir, "syntax-latest.json")
    );

    assert.throws(() => cleanReports(dir, { apply: true }));
    assert.equal(fs.readFileSync(target, "utf8"), "protected");
    assert.equal(fs.existsSync(path.join(
        dir, ".unified-run.lock"
    )), false);
});

test("Directory masquerading as temporary report is rejected", t => {
    const dir = fixture(t);

    fs.mkdirSync(path.join(dir, "syntax-latest.json"));

    assert.throws(() => cleanReports(dir, { apply: true }));
    assert.equal(fs.statSync(path.join(
        dir, "syntax-latest.json"
    )).isDirectory(), true);
});

test("Symbolic link report root is rejected", t => {
    const dir = fixture(t);
    const target = path.join(dir, "actual");
    const link = path.join(dir, "alias");

    fs.mkdirSync(target);
    fs.symlinkSync(target, link);

    assert.throws(() => cleanReports(link, { apply: true }));
});

test("Cleanup CLI rejects unknown arguments with exit code 2", () => {
    const run = spawnSync(process.execPath, [
        path.join(__dirname, "../scripts/clean-reports.cjs"),
        "--unknown"
    ], { encoding: "utf8" });

    assert.equal(run.status, 2);
});

test("Unified runner rejects unknown arguments with exit code 2", () => {
    const run = spawnSync(process.execPath, [
        path.join(__dirname, "../scripts/run-all-tests.cjs"),
        "--unknown"
    ], { encoding: "utf8" });

    assert.equal(run.status, 2);
});
