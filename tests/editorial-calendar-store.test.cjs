"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const load = () => import("../supabase/functions/_shared/editorial-calendar-store.mjs");

function full() {
    const calendar = [];
    for (const media of ["movie","tv"]) {
        for (let id=1; id<=366; id++) {
            const date = new Date(Date.UTC(2026,11,12+id)).toISOString().slice(0,10);
            calendar.push({date,id,media,category:id <= (media==="movie" ? 147 : 202) ? "E" : "D"});
        }
    }
    return {today:"2026-12-13",calendar,candidates:[],history:[],
        scanStart:"2026-12-06",scanEnd:"2026-12-12"};
}

test("empty batch still archives elapsed dates with one bound call",async () => {
    const {extendCalendar}=await load();
    let calls=0;
    const result=await extendCalendar(full(),async (sql,args)=>{
        calls++;
        assert.match(sql,/moven_refresh_api\.apply_calendar_extension\(\$1::date, \$2::text::jsonb\)/);
        assert.deepEqual(args,["2026-12-13","[]"]);
        return {rows:[{outcome:{inserted:0,archived:2}}]};
    });
    assert.equal(calls,1);
    assert.equal(result.archived,2);
});
test("protected gap makes no call",async()=>{
    const {extendCalendar}=await load();
    const input=full();
    input.calendar.splice(1,1);
    let calls=0;
    await assert.rejects(extendCalendar(input,async()=>{calls++;}),/PROTECTED_CALENDAR_GAP/);
    assert.equal(calls,0);
});
test("never retries an uncertain write",async()=>{
    const {extendCalendar}=await load();
    let calls=0;
    await assert.rejects(extendCalendar(full(),async()=>{
        calls++; throw new Error("CONNECTION_LOST");
    }),/CONNECTION_LOST/);
    assert.equal(calls,1);
});
test("invalid results cannot report success",async()=>{
    const {extendCalendar}=await load();
    for(const outcome of [null,{}, {inserted:1,archived:0},{inserted:0,archived:-1}]) {
        await assert.rejects(extendCalendar(full(),async()=>({rows:[{outcome}]})),/COMMIT_UNCONFIRMED/);
    }
});
