"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const load = () => import(
    "../supabase/functions/_shared/editorial-rolling-calendar.mjs"
);

const root = path.join(
    os.homedir(),
    "Desktop/MOVEN-management/reports"
);

function fixture(media) {
    const candidates = ["E","D"].flatMap(category =>
        JSON.parse(fs.readFileSync(
            path.join(
                root,
                "HOME-DESIGN-13.6.1.KR0biu",
                `${media}-${category}-pool.json`
            ),
            "utf8"
        )).map(row => ({...row, category}))
    );

    const data = JSON.parse(fs.readFileSync(
        path.join(
            root,
            "HOME-DESIGN-13.6.3.7A1DbU",
            "calendar-candidate.json"
        ),
        "utf8"
    ));

    const calendar = data[media].map(row => ({
        ...row.work,
        media,
        category: row.category,
        date: row.date
    }));

    return {
        media,
        today: "2026-12-13",
        scanStart: "2026-12-06",
        scanEnd: "2026-12-12",
        candidates,
        calendar,
        history: []
    };
}

for (const media of ["movie","tv"]) {
    test(`${media}: extends real calendar to 365 days`, async () => {
        const {planExtension} = await load();
        const input = fixture(media);
        const before = JSON.stringify(input);

        const result = planExtension(input);

        assert.equal(result.targetEnd, "2027-12-13");
        assert.equal(result.additions.length, 2);

        assert.deepEqual(result.counts,
            media === "movie"
                ? {E:146,D:219}
                : {E:201,D:164}
        );

        assert.equal(JSON.stringify(input), before);

        for (const entry of result.additions) {
            assert.ok(entry.date > "2026-12-20");

            for (const previous of input.calendar) {
                if (previous.id === entry.id) {
                    assert.ok(
                        Math.abs(
                            Date.parse(entry.date) -
                            Date.parse(previous.date)
                        ) >= 365 * 86400000
                    );
                }
            }
        }

        console.log("EXTENSION_PASS", media,
            result.additions.map(row => ({
                date: row.date,
                id: row.id,
                category: row.category
            }))
        );

        const repeated = planExtension({
            ...input,
            calendar: [
                ...input.calendar,
                ...result.additions
            ]
        });

        assert.equal(repeated.additions.length, 0);
    });
}

test("Protected gaps cannot be silently filled", async () => {
    const {planExtension} = await load();
    const input = fixture("movie");

    input.calendar = input.calendar.filter(
        row => row.date !== "2026-12-14"
    );

    assert.throws(
        () => planExtension(input),
        /PROTECTED_CALENDAR_GAP/
    );
});

test("Insufficient reserve fails without changing calendar", async () => {
    const {planExtension} = await load();
    const input = fixture("movie");

    input.candidates = [];

    const before = JSON.stringify(input);

    assert.throws(
        () => planExtension(input),
        /INSUFFICIENT_ELIGIBLE_RESERVE/
    );

    assert.equal(JSON.stringify(input), before);
});

test("Permanent history prevents premature repeats", async () => {
    const {planExtension} = await load();
    const input = fixture("movie");

    const first = planExtension(input);

    input.history = first.additions.map(row => ({
        media: row.media,
        id: row.id,
        date: "2027-01-01"
    }));

    const second = planExtension(input);

    const blocked = new Set(
        input.history.map(row => row.id)
    );

    assert.ok(second.additions.every(
        row => !blocked.has(row.id)
    ));
});
