"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const load=()=>import("../supabase/functions/_shared/editorial-daily.mjs");
const dispatchId="10000000-0000-4000-8000-000000000001";
const row=outcome=>({rows:[{outcome}]});
test("duplicate dispatch cannot run reserve or calendar",async()=>{
    const {runDailyDispatch}=await load();
    let n=0;
    const result=await runDailyDispatch({dispatchId,query:async(sql,args)=>{
        n++;assert.match(sql,/claim_daily/);assert.deepEqual(args,[dispatchId]);return row(false);
    }});
    assert.equal(result.status,"skipped");assert.equal(n,1);
});
test("unconfirmed claim fails closed",async()=>{
    const {runDailyDispatch}=await load();
    await assert.rejects(runDailyDispatch({dispatchId,query:async()=>row("true")}),/INVALID_DAILY_CLAIM/);
});
test("error reports only a fixed code, preserves original error",async()=>{
    const {runDailyDispatch}=await load();
    const calls=[];
    await assert.rejects(runDailyDispatch({dispatchId,query:async(sql,args)=>{
        calls.push([sql,args]);if(calls.length===1)return row(true);
        if(calls.length===2)throw Error("sensitive test value");
        return row(true);
    }}),/sensitive test value/);
    assert.equal(calls.length,3);assert.match(calls[2][0],/fail_daily/);
    assert.deepEqual(calls[2][1],[dispatchId]);
});
test("complete calendar commits once with dispatch ID",async()=>{
    const {runDailyDispatch}=await load();
    const calendar=[], calls=[];
    for(const media of ["movie","tv"]){
        for(let i=0;i<366;i++)calendar.push({media,id:i+100,
            date:new Date(Date.UTC(2026,11,13+i)).toISOString().slice(0,10),
            category:i<=(media==="movie"?146:201)?"E":"D"});
    }
    const result=await runDailyDispatch({dispatchId,query:async(sql,args)=>{
        calls.push(sql);
        if(calls.length===1)return row(true);
        if(calls.length===2)return row({considered:0,inserted:0,deferred:0});
        if(calls.length===3)return {rows:[{value:{today:"2026-12-13",revision:"a".repeat(32),calendar,candidates:[],history:[]}}]};
        assert.match(sql,/commit_daily/);assert.equal(args[3],dispatchId);
        return row({inserted:0,archived:0,replaced:0});
    }});
    assert.equal(result.status,"succeeded");assert.equal(calls.length,4);
});
test("authenticated handler refuses wrong token, method and invalid ID",async()=>{
    const {createDispatchHandler}=await import("../supabase/functions/_shared/editorial-dispatch-handler.mjs");
    const token="x".repeat(40);
    let count=0;
    const handle=createDispatchHandler({token,start:async()=>{count++;},waitUntil:()=>{}});
    const send=(secret,id)=>handle(new Request("https://example.invalid",{method:"POST",
        headers:{authorization:"Bearer "+secret},body:JSON.stringify({dispatchId:id})}));
    assert.equal((await handle(new Request("https://example.invalid"))).status,405);
    assert.equal((await send("z".repeat(40),dispatchId)).status,401);
    assert.equal((await send(token,"bad")).status,400);
    assert.equal(count,0);
    assert.equal((await send(token,dispatchId)).status,202);
    assert.equal(count,1);
});
