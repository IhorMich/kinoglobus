const {test}=require('node:test');
const assert=require('node:assert/strict');
const today='2026-12-14';
const date=n=>new Date(Date.parse(today)+n*86400000).toISOString().slice(0,10);
let plan,defaults;
test.before(async()=>{
    ({planPolicyRebalance:plan}=await import('../supabase/functions/_shared/editorial-policy-rebalance.mjs'));
    ({DEFAULT_POLICY:defaults}=await import('../supabase/functions/_shared/editorial-policy.mjs'));
});
function fixture(media='movie'){
    const policy=structuredClone(defaults);
    const calendar=[], candidates=[];
    for(let n=0;n<=365;n++){
        const id=n+1, category=n<=policy[media].E.slots?'E':'D';
        calendar.push({date:date(n),media,id,category});
        candidates.push({media,id,rating:category==='E'?8.8:7.8,votes:5000,
            release:'2001-01-01',genres:[18],countries:['US']});
    }
    return {today,policy,media,calendar,candidates,history:[],pins:[]};
}
function pin(x,n){const {media,id,date}=x.calendar[n];x.pins.push({media,id,date});}
function verify(x,r){
    assert.equal(r.protectedRows.length,8);
    assert.equal(r.planned.length,358);
    assert.equal(new Set(r.planned.map(p=>p.id)).size,358);
    const rows=[...r.protectedRows.slice(1),...r.planned];
    assert.deepEqual(rows.map(p=>p.date),Array.from({length:365},(_,i)=>date(i+1)));
    for(const c of ['E','D'])assert.equal(rows.filter(p=>p.category===c).length,x.policy[x.media][c].slots);
    for(const p of x.pins)if(p.media===x.media && p.date>today)
        assert.equal(rows.find(r=>r.date===p.date).id,p.id);
}
for(const media of ['movie','tv'])test(media+' protected, both boundaries, same ID across media, no churn',()=>{
    const x=fixture(media);
    for(const n of [0,1,7,8,365])pin(x,n);
    x.pins.push({media:media==='tv'?'movie':'tv',date:date(8),id:10});
    x.calendar[8].pinned=true;
    const before=structuredClone(x),r=plan(x);
    verify(x,r);assert.deepEqual(r.changes,[]);assert.deepEqual(x,before);
});
test('late pin spends quota before earlier unpinned positions',()=>{
    const x=fixture();pin(x,146);
    Object.assign(x.policy.movie.E,{percent:39,slots:142});
    Object.assign(x.policy.movie.D,{percent:61,slots:223});
    for(let i=0;i<4;i++)x.candidates.push({...x.candidates[365],id:501+i});
    const r=plan(x);verify(x,r);assert.equal(r.changes.length,4);
    x.pins=[];x.calendar[146].pinned=true;
    assert.deepEqual(plan(x),r);
});
test('category update keeps identity and date',()=>{
    const x=fixture();pin(x,150);x.candidates[150].rating=9;x.candidates[10].rating=7.6;
    const r=plan(x);verify(x,r);assert.equal(r.changes.length,2);
    assert.equal(r.planned[142].category,'E');
});
for(const [reason,mutate] of [
    ['NOT_ELIGIBLE',x=>x.candidates[8].rating=5],
    ['POSITION_MISMATCH',x=>x.pins[0].id=32],
    ['DUPLICATE_DATE',x=>pin(x,8)],
    ['UNRELEASED',x=>x.candidates[8].release=date(1)],
    ['REPEAT',x=>x.history.push({media:x.media,id:9,date:date(8-364)})],
    ['QUOTA_EXCEEDED',x=>{
        Object.assign(x.policy.movie.E,{percent:2,slots:7});
        Object.assign(x.policy.movie.D,{percent:98,slots:358});
    }]
])test('pin conflict '+reason,()=>{
    const x=fixture();pin(x,8);mutate(x);
    assert.throws(()=>plan(x),{code:'EDITORIAL_PIN_CONFLICT',reason});
});
test('repeat exactly at 365 days',()=>{
    const x=fixture();pin(x,8);x.history.push({media:x.media,id:9,date:date(8-365)});
    verify(x,plan(x));
});
test('fallback reserves the last pin and never moves it',()=>{
    const x=fixture();pin(x,365);
    x.calendar.splice(8,1);
    x.history.push({media:x.media,id:9,date:date(8-364)});
    x.candidates[365].rating=7.99;
    const r=plan(x);verify(x,r);assert.notEqual(r.planned[0].id,9);
});
test('old callers without pins',()=>{
    const x=fixture();delete x.pins;assert.deepEqual(plan(x).changes,[]);
});
function classic(media,n) {
    const x=fixture(media);
    pin(x,n);
    x.pins[0].classic=true;
    const c=x.candidates[n];
    c.votes=12;
    c.category=x.calendar[n].category;
    c.classicDate=date(n);
    c.rating=x.policy[media][c.category].rating;
    return x;
}
for(const media of ['movie','tv']) for(const n of [8,365]){
    test('classic '+media+' '+n+' accepts low votes at floor, only for this date',()=>{
        const x=classic(media,n);
        const before=structuredClone(x);
        const r=plan(x);
        verify(x,r);
        assert.equal(r.planned[n-8].votes,12);
        assert.equal(r.changes.length,0);
        assert.deepEqual(x,before);
    });
    test('classic '+media+' '+n+' rejects stricter criteria',()=>{
        const x=classic(media,n);
        x.policy[media][x.calendar[n].category].rating+=0.1;
        assert.throws(()=>plan(x),{reason:'CLASSIC_INELIGIBLE'});
    });
}
test('no classic exception without exact pin',()=>{
    const x=classic('movie',8);
    x.pins=[];
    assert.throws(()=>plan(x),{reason:'CLASSIC_PIN_REQUIRED'});
});
test('wrong date fails',()=>{
    const x=classic('movie',8);
    x.candidates[8].classicDate=date(9);
    assert.throws(()=>plan(x),{reason:'CLASSIC_INELIGIBLE'});
});
test('ordinary pin still requires votes',()=>{
    const x=classic('movie',8);
    delete x.candidates[8].classicDate;delete x.pins[0].classic;
    assert.throws(()=>plan(x),{reason:'NOT_ELIGIBLE'});
});
test('365 day rule for classics',()=>{
    const x=classic('tv',8);
    x.history.push({media:'tv',id:9,date:date(8-364)});
    assert.throws(()=>plan(x),{reason:'REPEAT'});
});
