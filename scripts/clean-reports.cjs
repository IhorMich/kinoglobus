"use strict";

const fs = require("node:fs");
const path = require("node:path");

const TEMPORARY_FILES = Object.freeze([
    "syntax-latest.json"
]);

function cleanReports(directory, { apply = false } = {}) {
    const root = path.resolve(directory);

    if (!fs.existsSync(root)) {
        return {
            status: "PASS",
            apply,
            candidates: [],
            removed: []
        };
    }

    const rootStat = fs.lstatSync(root);

    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
        throw new Error("Unsafe report directory");
    }

    const lock = path.join(root, ".unified-run.lock");
    const fd = fs.openSync(lock, "wx", 0o600);

    try {
        const candidates = [];
        const removed = [];

        for (const name of TEMPORARY_FILES) {
            const file = path.join(root, name);
            let stat;

            try {
                stat = fs.lstatSync(file);
            } catch (error) {
                if (error.code === "ENOENT") continue;
                throw error;
            }

            if (!stat.isFile() || stat.isSymbolicLink()) {
                throw new Error("Unsafe cleanup target: " + name);
            }

            candidates.push({
                file: name,
                bytes: stat.size
            });
        }

        if (apply) {
            for (const item of candidates) {
                fs.unlinkSync(path.join(root, item.file));
                removed.push(item.file);
            }
        }

        return {
            status: "PASS",
            apply,
            candidates,
            removed
        };

    } finally {
        fs.closeSync(fd);
        fs.unlinkSync(lock);
    }
}

function main(args) {
    if (
        args.length > 1 ||
        (args.length === 1 && args[0] !== "--apply")
    ) {
        console.error("Usage: node scripts/clean-reports.cjs [--apply]");
        return 2;
    }

    try {
        const result = cleanReports(
            path.join(__dirname, "..", "test-results"),
            { apply: args[0] === "--apply" }
        );

        console.log(JSON.stringify(result, null, 2));
        console.log("FINAL_STATUS: PASS");
        return 0;

    } catch (error) {
        console.error(error.message);
        console.log("FINAL_STATUS: FAIL");
        return 1;
    }
}

if (require.main === module) {
    process.exitCode = main(process.argv.slice(2));
}

module.exports = Object.freeze({ cleanReports });
