"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../reminder-time.js");

const release = {date:"2026-12-17", precision:"date"};
const now = new Date(2026, 11, 9, 12).getTime();

const pref = (daysBefore, time="18:45") => ({
  mode:"date-relative", daysBefore, time
});

test("01 date-only release never invents time", () => {
  assert.equal(engine.resolve(release, null, now), null);
  assert.equal(engine.resolve(release, {
    mode:"date-relative", daysBefore:0
  }, now), null);
});

test("02 exact release mode rejects date-only source", () => {
  for (const minutesBefore of [0,15,30,60,120,1440,10080]) {
    assert.equal(engine.resolve(release, {
      mode:"exact-relative", minutesBefore
    }, now), null);
  }
});

test("03 user-selected hours and minutes", () => {
  const result = engine.resolve(release,pref(0),now);
  assert.equal(result.at,new Date(2026,11,17,18,45).getTime());
  assert.equal(result.time,"18:45");
  assert.equal(result.reminderDate,"2026-12-17");
});

test("04 previous calendar day", () => {
  const result = engine.resolve(release,pref(1),now);
  assert.equal(result.at,new Date(2026,11,16,18,45).getTime());
  assert.equal(result.reminderDate,"2026-12-16");
});

test("05 previous calendar week", () => {
  const result = engine.resolve(release,pref(7),now);
  assert.equal(result.at,new Date(2026,11,10,18,45).getTime());
});

test("06 explicit custom date and time", () => {
  const result = engine.resolve(release,{
    mode:"custom",date:"2026-12-15",time:"20:35"
  },now);
  assert.equal(result.at,new Date(2026,11,15,20,35).getTime());
});

test("07 elapsed time rejected", () => {
  assert.equal(engine.resolve(release,{
    mode:"custom",date:"2026-12-09",time:"11:59"
  },now),null);
});

test("08 same day future time accepted", () => {
  const result=engine.resolve({
    date:"2026-12-09"
  },pref(0,"19:15"),now);
  assert.equal(result.at,new Date(2026,11,9,19,15).getTime());
});

test("09 time equal to current instant rejected", () => {
  assert.equal(engine.resolve({
    date:"2026-12-09"
  },pref(0,"12:00"),now),null);
});

test("10 invalid clock values rejected", () => {
  for (const time of ["24:00","18:60","9:00","",null]) {
    assert.equal(engine.resolve(release,pref(0,time),now),null);
  }
});

test("11 impossible calendar dates rejected", () => {
  for (const date of [
    "2026-02-29","2026-04-31","2026-13-01",
    "2026-12-00","2026-00-15","2026-2-3"
  ]) {
    assert.equal(engine.resolve({date},pref(0),now),null);
  }
});

test("12 month boundary", () => {
  assert.equal(engine.shiftDate("2027-03-01",-1),"2027-02-28");
});

test("13 year boundary", () => {
  assert.equal(engine.shiftDate("2027-01-01",-1),"2026-12-31");
});

test("14 leap year boundary", () => {
  assert.equal(engine.shiftDate("2028-03-01",-1),"2028-02-29");
});

test("15 changed release date recalculates relative reminder", () => {
  const updated = engine.resolve({
    date:"2026-12-19"
  },pref(1),now);
  assert.equal(updated.reminderDate,"2026-12-18");
  assert.equal(updated.time,"18:45");
});

test("16 custom reminder remains independent of release date", () => {
  const p={mode:"custom",date:"2026-12-15",time:"20:35"};

  assert.equal(
    engine.resolve(release,p,now).at,
    engine.resolve({date:"2026-12-22"},p,now).at
  );
});

test("17 trusted exact timestamp calculation", () => {
  const exact={
    date:"2026-12-17",
    precision:"exact",
    source:"controlled-test-fixture",
    at:new Date(2026,11,17,21,30).getTime()
  };

  for (const minutesBefore of [0,15,30,60,120,1440,10080]) {
    const result=engine.resolve(exact,{
      mode:"exact-relative",minutesBefore
    },now);

    assert.equal(result.at,exact.at-minutesBefore*60000);
  }
});

test("18 exact timestamp without source rejected", () => {
  assert.equal(engine.resolve({
    date:"2026-12-17",
    precision:"exact",
    at:new Date(2026,11,17,21).getTime()
  },{mode:"exact-relative",minutesBefore:15},now),null);
});

test("19 invalid offsets rejected", () => {
  for (const days of [-1,0.5,2,1000,undefined]) {
    assert.equal(engine.resolve(release,pref(days),now),null);
  }
});

test("20 legacy configuration is not silently converted", () => {
  for (const lead of [0,15,60,120,1440,10080]) {
    assert.equal(engine.resolve(release,{lead},now),null);
  }
});

test("21 calculations do not modify input objects", () => {
  const r=Object.freeze({...release});
  const p=Object.freeze(pref(1));

  assert.ok(engine.resolve(r,p,now));
  assert.equal(r.date,"2026-12-17");
  assert.equal(p.time,"18:45");
});

test("22 calendar days retain local time across DST", () => {
  const result=engine.resolve({
    date:"2027-03-29"
  },pref(1,"18:45"),now);

  const local=new Date(result.at);
  assert.equal(local.getDate(),28);
  assert.equal(local.getHours(),18);
  assert.equal(local.getMinutes(),45);
});

test("23 nonexistent DST time rejected in Warsaw", () => {
  if (process.env.TZ === "Europe/Warsaw") {
    assert.equal(
      engine.localTimestamp("2027-03-28","02:30"),
      null
    );
  }
});

test("24 no hidden default 09:00", () => {
  for (const time of ["00:00","09:00","12:17","23:59"]) {
    const result=engine.resolve(release,pref(0,time),now);
    assert.equal(result.time,time);
  }

  assert.equal(engine.resolve(release,{
    mode:"date-relative",daysBefore:0,time:""
  },now),null);
});
