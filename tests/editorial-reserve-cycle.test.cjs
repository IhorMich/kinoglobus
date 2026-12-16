"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const load=()=>import("../supabase/functions/_shared/editorial-reserve-cycle.mjs");
for(const outcome of [null,{considered:1,inserted:2,deferred:0},{considered:0,inserted:1,deferred:-1}]){
    test("invalid response stops before calendar "+JSON.stringify(outcome),async()=>{
        const {runDailyEditorialCycle}=await load();
        let calls=0;
        await assert.rejects(runDailyEditorialCycle({query:async()=>{calls++;return {rows:[{outcome}]};}}),/RESERVE_COMMIT_UNCONFIRMED/);
        assert.equal(calls,1);
    });
}
test("reserve failure stops the cycle without retry",async()=>{
    const {runDailyEditorialCycle}=await load();
    let calls=0;
    await assert.rejects(runDailyEditorialCycle({query:async()=>{calls++;throw Error("EDITORIAL_EXTENSION_BUSY");}}),/EXTENSION_BUSY/);
    assert.equal(calls,1);
});
test("reserve import precedes calendar read, deferred count preserved",async()=>{
    const {runDailyEditorialCycle}=await load();
    const calendar=[], calls=[];
    for(const media of ["movie","tv"]){
        for(let i=0;i<366;i++)calendar.push({media,id:i+100,
            date:new Date(Date.UTC(2026,11,13+i)).toISOString().slice(0,10),
            category:i<=(media==="movie"?146:201)?"E":"D"});
    }
    const result=await runDailyEditorialCycle({query:async(sql,args)=>{
        calls.push(sql);
        if(calls.length===1){
            assert.deepEqual(args,[]);
            assert.match(sql,/import_editorial_reserve/);
            return {rows:[{outcome:{considered:3,inserted:2,deferred:1}}]};
        }
        if(calls.length===2){
            assert.match(sql,/calendar_inputs/);
            return {rows:[{value:{today:"2026-12-13",candidates:[],calendar,history:[],revision:"a".repeat(32)}}]};
        }
        assert.match(sql,/commit_calendar/);
        return {rows:[{outcome:{inserted:0,archived:0}}]};
    }});
    assert.equal(result.reserve.deferred,1);
    assert.equal(result.calendar.inserted,0);
    assert.equal(calls.length,3);
});
