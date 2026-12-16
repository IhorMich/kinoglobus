"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const load = () => import(
    "../supabase/functions/_shared/editorial-selection.mjs"
);

const context = {
    media: "movie",
    category: "E",
    referenceDay: "2026-12-13",
    scanStart: "2026-12-06",
    scanEnd: "2026-12-12"
};

function candidate(id, overrides = {}) {
    return {
        media: "movie",
        id,
        category: "E",
        release: "2000-01-01",
        rating: 8.5,
        votes: 4000,
        countries: ["US"],
        genres: [{id: 18}],
        ...overrides
    };
}

test("New release receives priority", async () => {
    const {rankCandidates} = await load();

    const ranked = rankCandidates({
        ...context,
        candidates: [
            candidate(1),
            candidate(2, {
                release: "2026-12-10",
                rating: 8
            })
        ]
    });

    assert.equal(ranked[0].id, 2);
});

test("Old newly discovered work is not a new release", async () => {
    const {rankCandidates} = await load();

    const ranked = rankCandidates({
        ...context,
        candidates: [candidate(1)]
    });

    assert.equal(ranked[0].newRelease, false);
});

test("New releases cannot override category quota", async () => {
    const {rankCandidates} = await load();

    const ranked = rankCandidates({
        ...context,
        candidates: [
            candidate(1),
            candidate(2, {
                category: "D",
                release: "2026-12-10"
            })
        ]
    });

    assert.deepEqual(ranked.map(row => row.id), [1]);
});

test("Diversity uses country genre and decade", async () => {
    const {rankCandidates} = await load();

    const ranked = rankCandidates({
        ...context,
        recent: [candidate(10)],
        candidates: [
            candidate(1),
            candidate(2, {
                countries: ["JP"],
                genres: [{id: 28}],
                release: "1985-01-01"
            })
        ]
    });

    assert.equal(ranked[0].id, 2);
    assert.equal(ranked[0].penalty, 0);
});

test("Candidate order cannot change ranking", async () => {
    const {rankCandidates} = await load();

    const candidates = [candidate(1), candidate(2)];

    assert.deepEqual(
        rankCandidates({...context, candidates}),
        rankCandidates({
            ...context,
            candidates: [...candidates].reverse()
        })
    );
});

test("Duplicate candidates rejected", async () => {
    const {rankCandidates} = await load();

    assert.throws(() => rankCandidates({
        ...context,
        candidates: [candidate(1), candidate(1)]
    }), /DUPLICATE_CANDIDATE/);
});

test("Future releases rejected", async () => {
    const {rankCandidates} = await load();

    assert.throws(() => rankCandidates({
        ...context,
        candidates: [
            candidate(1, {release: "2027-01-01"})
        ]
    }), /UNRELEASED_CANDIDATE/);
});

test("Insufficient category fails without substitution", async () => {
    const {previewSelection} = await load();

    assert.throws(() => previewSelection({
        ...context,
        candidates: [candidate(1)]
    }), /INSUFFICIENT_CATEGORY_E/);
});

test("Real V2 catalog: exact quotas and unique works", async () => {
    const {previewSelection, QUOTAS} = await load();

    const root = path.join(
        os.homedir(),
        "Desktop/MOVEN-management/reports",
        "HOME-DESIGN-13.6.1.KR0biu"
    );

    for (const media of ["movie", "tv"]) {
        const candidates = ["E","D"].flatMap(category =>
            JSON.parse(fs.readFileSync(
                path.join(root, `${media}-${category}-pool.json`),
                "utf8"
            )).map(row => ({...row, category}))
        );

        const selected = previewSelection({
            ...context,
            media,
            candidates
        });

        assert.equal(selected.length, 365);

        assert.equal(
            new Set(selected.map(row => row.id)).size,
            365
        );

        const counts = {E: 0, D: 0};

        for (const row of selected) counts[row.category]++;

        assert.deepEqual(counts, QUOTAS[media]);

        console.log("REAL_POOL_PASS:", media, counts);
    }
});
