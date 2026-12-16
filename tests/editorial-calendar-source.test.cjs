"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const load=()=>import("../supabase/functions/_shared/editorial-calendar-source.mjs");
const revision="c".repeat(32);
function source(){
    const calendar=[], candidates=[];
    for (const media of ["movie","tv"]){
        for(let i=0;i<365;i++) calendar.push({media,id:i+100,
            date:new Date(Date.UTC(2026,11,13+i)).toISOString().slice(0,10),
            category:i<=(media==="movie"?146:201)?"E":"D"});
        candidates.push({media,id:1,category:"D",rating:7.8,votes:2500,release:"2020-01-01",
            genres:[{id:18,name:"Drama"}],countries:["US"]});
    }
    return {today:"2026-12-13",revision,calendar,candidates,history:[]};
}
function full(w){
    return {...w,title:"A",originalTitle:"A",originalLanguage:"en",adult:false,backdrop:"/a.jpg",
        localized:Object.fromEntries("de en es fr it pl ru uk".split(" ").map(k=>[k,{overview:"A",overviewRegion:"US"}])),
        detailSnapshot:{id:w.id,adult:false,type:"Scripted",poster_path:"/p.jpg",vote_average:7.8,
          vote_count:2500,release_date:w.release,first_air_date:w.release,production_countries:[],
          origin_country:["US"],overview:"A",status:"Released"}};
}
const reply=value=>({rows:[{value}]});
test("fetch selected only, match by media+id, bind revision on both calls",async()=>{
    const {runCalendarCycle}=await load();
    const x=source();
    x.candidates.push({...x.candidates[0],id:5,rating:7.5});
    const calls=[];
    const result=await runCalendarCycle({query:async(sql,args)=>{
        calls.push(sql);
        if(calls.length===1)return reply(x);
        if(calls.length===2){
            assert.equal(args[1],revision);
            assert.deepEqual(JSON.parse(args[0]),[{media:"movie",id:1},{media:"tv",id:1}]);
            return reply(x.candidates.slice(0,2).reverse().map(full));
        }
        assert.match(sql,/commit_calendar/);
        assert.equal(args[2],revision);
        assert.deepEqual(JSON.parse(args[1]).map(e=>e.payload.media_type),["movie","tv"]);
        return {rows:[{outcome:{inserted:2,archived:0}}]};
    }});
    assert.equal(result.inserted,2);
    assert.equal(calls.length,3);
});
for (const [label,details,error] of [
    ["missing",()=>[],/MISSING_SELECTED/],
    ["duplicate",x=>[x[0],x[0]],/UNEXPECTED_SELECTED/],
    ["wrong release",x=>[{...x[0],release:"2020-02-02"}],/UNEXPECTED_SELECTED/],
    ["expired revision",()=>{throw Error("EDITORIAL_STALE_INPUT");},/STALE_INPUT/]
]) test(label+" stops before commit",async()=>{
    const {runCalendarCycle}=await load();
    const x=source();
    let n=0;
    await assert.rejects(runCalendarCycle({query:async()=>++n===1?reply(x):reply(details(x.candidates))}),error);
    assert.equal(n,2);
});
test("empty batch skips detail query, stale commit never retried",async()=>{
    const {runCalendarCycle}=await load();
    const x=source();
    for(const media of ["movie","tv"])x.calendar.push({media,id:1,category:"D",date:"2027-12-13"});
    let n=0;
    await assert.rejects(runCalendarCycle({query:async(sql,args)=>{
        if(++n===1)return reply(x);
        assert.match(sql,/commit_calendar/);
        assert.equal(args[1],"[]");
        throw Error("EDITORIAL_STALE_INPUT");
    }}),/STALE_INPUT/);
    assert.equal(n,2);
});
test("missing revision",async()=>{
    const {runCalendarCycle}=await load();
    await assert.rejects(runCalendarCycle({query:async()=>reply({})}),/INVALID_CALENDAR_REVISION/);
});
