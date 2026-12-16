"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const load=()=>import("../supabase/functions/_shared/editorial-priority.mjs");
const date=i=>new Date(Date.UTC(2026,11,13+i)).toISOString().slice(0,10);
function fixture(){
    const candidates=[],calendar=[];
    for(const media of ["movie","tv"]){
        for(let i=0;i<366;i++){
            const id=1000+i,category=i<=(media==="movie"?146:201)?"E":"D";
            calendar.push({date:date(i),media,category,id});
            candidates.push({media,category,id,genres:[{id:18}],countries:["US"],release:"1985-01-01",rating:8.1,votes:4000});
        }
    }
    const recent={media:"movie",id:2,category:"E",release:date(-2),genres:[{id:18}],countries:["US"],rating:8.8,votes:4500};
    candidates.push(recent);
    return {today:date(0),scanStart:date(-7),scanEnd:date(-1),calendar,candidates,history:[]};
}
test("earliest eligible day, no mutations or churn",async()=>{
    const {prioritize}=await load(), x=fixture(), before=structuredClone(x);
    const plan=prioritize(x);
    assert.deepEqual(plan.changes,[{media:"movie",date:date(8),id:2,category:"E",previousId:1008}]);
    assert.deepEqual(prioritize({...x,calendar:plan.calendar}).changes,[]);
    assert.deepEqual(x,before);
});
test("category AND media are retained, including shared IDs",async()=>{
    const {prioritize}=await load(),x=fixture();
    x.candidates.push({...x.candidates.at(-1),media:"tv",category:"D",rating:7.7});
    assert.deepEqual(prioritize(x).changes.map(c=>[c.media,c.category,c.date]),[["movie","E",date(8)],["tv","D",date(202)]]);
});
test("no repeat at 364, allowed exactly at 365",async()=>{
    const {prioritize}=await load(),x=fixture();
    x.history.push({media:"movie",id:2,date:date(8-364)});
    assert.equal(prioritize(x).changes[0].date,date(9));
});
test("diversity before rating, deterministic ID tie break",async()=>{
    const {prioritize}=await load(),x=fixture();
    for(const id of [5,4])x.candidates.push({...x.candidates.at(-1),id,countries:["FR"],genres:[{id:35}],rating:8.2});
    const result=prioritize(x);
    assert.equal(result.changes[0].id,4);
    assert.deepEqual(prioritize({...x,candidates:x.candidates.reverse()}).changes,result.changes);
});
test("existing new release retained; older reserve given no priority",async()=>{
    const {prioritize}=await load(),x=fixture();
    x.candidates[8].release=date(-1);
    assert.equal(prioritize(x).changes[0].date,date(9));
    x.candidates.at(-1).release=date(-8);
    assert.equal(prioritize(x).changes.length,0);
});
test("reserve capacity for missing dates in the 28-position API",async()=>{
    const {prioritize}=await load(),x=fixture();
    for(let i=3;i<40;i++)x.candidates.push({...x.candidates.at(-1),id:i});
    x.calendar=x.calendar.filter(row=>row.date<=date(363));
    assert.equal(prioritize(x).changes.length,24);
});
test("no eligible reserve when already scheduled",async()=>{
    const {prioritize}=await load(),x=fixture();
    x.calendar[100].id=2;
    assert.equal(prioritize(x).changes.length,0);
});
