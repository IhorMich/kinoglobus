"use strict";

const { test, expect } =
    require("../helpers/playwright-fixture.cjs");

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(
    path.resolve(__dirname, "../../index.html"),
    "utf8"
);

const source = html.match(
    /function globeFrameDecision\(state, now, interval\) \{[\s\S]*?\n\}/
);

if (!source) {
    throw new Error(
        "Production frame scheduler not found"
    );
}

const decide = vm.runInNewContext(
    "(" + source[0] + ")"
);

function fresh() {
    return {
        previous: null,
        interval: null,
        credit: 0
    };
}

test("GLOBE-03 production frame scheduler", async () => {
    let checks = 0;

    function check(label, condition) {
        expect(condition, label).toBe(true);
        checks++;
        console.log("PASS GLOBE-03:", label);
    }

    const state = fresh();
    const interval = 1000 / 30;

    check("First frame accepted",
        decide(state, 0, interval) === true);

    check("Initial timestamp recorded",
        state.previous === 0);

    check("Initial interval recorded",
        state.interval === interval);

    check("Initial credit zero",
        state.credit === 0);

    check("Duplicate timestamp rejected",
        decide(state, 0, interval) === false);

    check("Early frame rejected",
        decide(state, 5, interval) === false);

    check("Frame accepted at interval",
        decide(state, interval, interval) === true);

    check("Credit consumed",
        Math.abs(state.credit) < 0.000001);

    for (const fps of [15, 24, 30, 60]) {
        for (const hz of [60, 90, 120, 144]) {
            const s = fresh();
            const duration = 60000;
            const frameInterval = 1000 / fps;
            const callbacks = hz * 60;

            let frames = 0;
            let valid = true;

            for (let i = 0; i <= callbacks; i++) {
                const now = i * 1000 / hz;

                if (decide(s, now, frameInterval)) {
                    frames++;
                }

                if (
                    !Number.isFinite(s.credit) ||
                    s.credit > frameInterval * 2 ||
                    s.credit < -2.000001
                ) {
                    valid = false;
                }
            }

            const expected = duration / 1000 * fps;

            check(
                `FPS ${fps} at ${hz}Hz accuracy`,
                Math.abs(frames - expected) <= 2
            );

            check(
                `FPS ${fps} at ${hz}Hz credit bounds`,
                valid
            );

            console.log("SCHEDULER_SAMPLE:", JSON.stringify({
                fps,
                hz,
                frames,
                expected,
                duration
            }));
        }
    }

    const switched = fresh();

    decide(switched, 0, 1000 / 30);
    decide(switched, 10, 1000 / 30);

    check("Profile change accepts first frame",
        decide(switched, 11, 1000 / 60) === true);

    check("Profile change clears credit",
        switched.credit === 0);

    check("Profile change updates interval",
        switched.interval === 1000 / 60);

    check("Profile change updates timestamp",
        switched.previous === 11);

    const delayed = fresh();

    decide(delayed, 0, interval);

    check("Frame accepted after long delay",
        decide(delayed, 60000, interval) === true);

    check("Long delay credit bounded",
        delayed.credit <= interval);

    check("Accumulated credit consumed",
        decide(delayed, 60000, interval) === true);

    check("Unlimited catch-up prevented",
        decide(delayed, 60000, interval) === false);

    delayed.previous = null;
    delayed.credit = 0;

    check("First frame after reset accepted",
        decide(delayed, 120000, interval) === true);

    check("Reset prevents accumulated backlog",
        delayed.credit === 0);

    check("Immediate duplicate after reset rejected",
        decide(delayed, 120000, interval) === false);

    const backwards = fresh();

    decide(backwards, 100, interval);

    check("Negative time delta rejected",
        decide(backwards, 90, interval) === false);

    check("Negative delta does not create credit",
        backwards.credit === 0);

    check("Timestamp remains finite",
        Number.isFinite(backwards.previous));

    expect(checks).toBe(54);

    console.log("SCHEDULER_CHECKS:", checks);
    console.log("SCHEDULER_FAILURES: 0");
    console.log("GLOBE-03: PASS");
});
