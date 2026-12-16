"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const options = require("../reminder-options.js");

const dateOnly = {
  date:"2026-12-17",
  precision:"date"
};

const exact = {
  date:"2026-12-17",
  precision:"exact",
  verified:true,
  source:"controlled-test-fixture",
  at:new Date(2026,11,17,21,30).getTime()
};

const now = new Date(2026,11,9,12).getTime();

const ids = release =>
  options.optionsFor(release).map(row=>row.id);

test("01 date-only release displays only calendar options",()=>{
  assert.deepEqual(ids(dateOnly),[
    "release-day","previous-day"
  ]);
});

test("02 date-only release has no minute or hour options",()=>{
  const result=options.optionsFor(dateOnly);

  assert.ok(result.every(row=>
    row.mode==="date-relative"
  ));

  assert.ok(!ids(dateOnly).includes("before-15"));
  assert.ok(!ids(dateOnly).includes("before-60"));
  assert.ok(!ids(dateOnly).includes("at-release"));
});

test("03 verified exact release displays exact options",()=>{
  assert.deepEqual(ids(exact),[
    "before-15",
    "before-60",
    "at-release",
    "before-day"
  ]);
});

test("04 timestamp without verified status is insufficient",()=>{
  assert.deepEqual(ids({
    ...exact,verified:false
  }),ids(dateOnly));
});

test("05 timestamp without source is insufficient",()=>{
  assert.deepEqual(ids({
    ...exact,source:""
  }),ids(dateOnly));
});

test("06 missing or invalid timestamp is insufficient",()=>{
  for(const at of [null,undefined,NaN,Infinity,"21:30"]) {
    assert.deepEqual(ids({...exact,at}),ids(dateOnly));
  }
});

test("07 date precision cannot be promoted by timestamp",()=>{
  assert.deepEqual(ids({
    ...exact,precision:"date"
  }),ids(dateOnly));
});

test("08 exact metadata arrival changes available buttons",()=>{
  assert.equal(ids(dateOnly).length,2);
  assert.equal(ids(exact).length,4);

  assert.ok(ids(exact).includes("before-15"));
  assert.ok(ids(exact).includes("before-60"));
});

test("09 loss of verified metadata hides exact buttons",()=>{
  assert.equal(ids(exact).length,4);

  assert.deepEqual(ids({
    ...exact,verified:false
  }),[
    "release-day","previous-day"
  ]);
});

test("10 mixed season cannot promise exact alarms",()=>{
  assert.deepEqual(ids([
    exact,
    {...dateOnly,date:"2026-12-24"}
  ]),ids(dateOnly));
});

test("11 fully verified season supports exact options",()=>{
  assert.deepEqual(ids([
    exact,
    {
      ...exact,
      date:"2026-12-24",
      at:new Date(2026,11,24,21,30).getTime()
    }
  ]),ids(exact));
});

test("12 unknown release date cannot create options",()=>{
  for(const release of [
    null,{},[],{date:""},
    {date:"2026-02-30"}
  ]) {
    assert.deepEqual(ids(release),[]);
  }
});

test("13 date-relative alarm requires explicit time",()=>{
  for(const time of ["",null,undefined,"24:00"]) {
    assert.equal(options.preferenceFor(
      dateOnly,"release-day",time
    ),null);
  }
});

test("14 hidden options cannot be selected programmatically",()=>{
  for(const id of [
    "before-15","before-60","at-release"
  ]) {
    assert.equal(options.preferenceFor(
      dateOnly,id,"18:45"
    ),null);
  }
});

test("15 user-selected minute precision is preserved",()=>{
  const result=options.availableFor(
    dateOnly,"release-day","18:45",now
  );

  assert.equal(result.length,1);
  assert.equal(result[0].at,
    new Date(2026,11,17,18,45).getTime()
  );
});

test("16 previous calendar day uses selected clock",()=>{
  const result=options.availableFor(
    dateOnly,"previous-day","20:17",now
  );

  assert.equal(result[0].at,
    new Date(2026,11,16,20,17).getTime()
  );
});

test("17 exact fifteen-minute calculation",()=>{
  const result=options.availableFor(
    exact,"before-15",null,now
  );

  assert.equal(result[0].at,exact.at-15*60000);
});

test("18 exact one-hour calculation",()=>{
  const result=options.availableFor(
    exact,"before-60",null,now
  );

  assert.equal(result[0].at,exact.at-60*60000);
});

test("19 at-release uses verified timestamp",()=>{
  const result=options.availableFor(
    exact,"at-release",null,now
  );

  assert.equal(result[0].at,exact.at);
});

test("20 elapsed exact interval cannot schedule alarm",()=>{
  const result=options.availableFor(
    exact,"before-60",null,exact.at-30*60000
  );

  assert.deepEqual(result,[]);
});

test("21 metadata changes do not mutate saved preference",()=>{
  const saved=Object.freeze({
    mode:"date-relative",
    daysBefore:0,
    time:"18:45"
  });

  const before=JSON.stringify(saved);

  options.optionsFor(dateOnly);
  options.optionsFor(exact);
  options.optionsFor({...exact,verified:false});

  assert.equal(JSON.stringify(saved),before);
});

test("22 dynamic option generation is independent",()=>{
  const first=options.optionsFor(exact);

  first[0].minutesBefore=999;
  first.pop();

  const second=options.optionsFor(exact);

  assert.equal(second.length,4);
  assert.equal(second[0].minutesBefore,15);
});
