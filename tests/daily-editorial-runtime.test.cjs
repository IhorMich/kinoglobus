"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const editorial=require("../daily-editorial.js");

const {
  addDays,
  normalizeCandidate
}=require("../scripts/daily-editorial-calendar.cjs");

const START="2026-12-10";
const END="2027-12-11";

test("Accepted calendar identity",()=>{
  assert.equal(editorial.info.days,367);
  assert.equal(editorial.info.startDate,START);
  assert.equal(editorial.info.endDate,END);
  assert.equal(editorial.info.timezone,"UTC");
  assert.equal(
    editorial.info.sourceSha256,
    "44843343f784c2e708b7b6acd1c0f3a1716900e687949116be5fce4767341306"
  );
});

test("First accepted editorial day",()=>{
  assert.equal(
    editorial.get("movie",START).id,
    15774
  );

  assert.equal(
    editorial.get("tv",START).id,
    96346
  );
});

test("Second accepted editorial day",()=>{
  assert.equal(
    editorial.get("movie","2026-12-11").id,
    639933
  );

  assert.equal(
    editorial.get("tv","2026-12-11").id,
    65334
  );
});

test("All 367 dates exist",()=>{
  for(let i=0;i<367;i++){
    const date=addDays(START,i);
    const day=editorial.getDay(date);
    assert.ok(day);
    assert.equal(day.date,date);
    assert.ok(day.movie);
    assert.ok(day.tv);
  }
});

test("Historical repeat intervals remain valid",()=>{
  const movies=new Set();
  const series=new Set();

  for(let i=0;i<367;i++){
    const day=editorial.getDay(
      addDays(START,i)
    );

    movies.add(day.movie.id);
    series.add(day.tv.id);
  }

  assert.equal(movies.size,367);
  assert.equal(series.size,366);

  for(const type of ["movie","tv"]){
    const history=new Map();

    for(let i=0;i<367;i++){
      const date=addDays(START,i);
      const id=editorial.get(type,date).id;

      if(history.has(id)){
        assert.ok(i-history.get(id)>=365);
      }

      history.set(id,i);
    }
  }
});

test("All runtime entries preserve editorial policy",()=>{
  for(let i=0;i<367;i++){
    const day=editorial.getDay(
      addDays(START,i)
    );

    for(const type of ["movie","tv"]){
      const item=day[type];

      const result=normalizeCandidate(
        item,type,editorial.info.asOf
      );

      assert.ok(result);
      assert.ok(result.genres.length);
      assert.ok(result.countries.length);
      assert.ok(item.title);
    }
  }
});

test("Same UTC day has stable movie and TV identities",()=>{
  for(const type of ["movie","tv"]){
    const first=editorial.get(
      type,"2026-12-10T00:00:00Z"
    );

    const last=editorial.get(
      type,"2026-12-10T23:59:59.999Z"
    );

    assert.deepEqual(first,last);
  }
});

test("UTC midnight changes both selections",()=>{
  for(const type of ["movie","tv"]){

    const first=editorial.get(
      type,"2026-12-10T23:59:59.999Z"
    );

    const second=editorial.get(
      type,"2026-12-11T00:00:00Z"
    );

    assert.notEqual(first.id,second.id);
  }
});

test("Different timezones resolve same UTC day",()=>{
  assert.deepEqual(
    editorial.getDay(
      "2026-12-11T01:00:00+02:00"
    ),
    editorial.getDay(
      "2026-12-10T23:00:00Z"
    )
  );

  assert.deepEqual(
    editorial.getDay(
      "2026-12-10T19:00:00-05:00"
    ),
    editorial.getDay(
      "2026-12-11T00:00:00Z"
    )
  );
});

test("Dates outside calendar never silently repeat",()=>{
  assert.equal(
    editorial.getDay("2026-12-09"),
    null
  );

  assert.equal(
    editorial.getDay("2027-12-12"),
    null
  );

  assert.ok(editorial.getDay(END));
});

test("Invalid and ambiguous dates rejected",()=>{
  for(const date of [
    null,
    "invalid",
    "2027-02-29",
    "2026-12-10T14:00:00",
    new Date(NaN),
    {},
    true
  ]){
    assert.equal(
      editorial.getDay(date),
      null
    );
  }
});

test("Invalid media type rejected",()=>{
  assert.throws(
    ()=>editorial.get("person",START),
    RangeError
  );
});

test("Movie and TV records remain independent",()=>{
  const day=editorial.getDay(START);

  assert.equal(day.movie.media_type,"movie");
  assert.equal(day.tv.media_type,"tv");

  assert.deepEqual(
    day.movie,
    editorial.get("movie",START)
  );

  assert.deepEqual(
    day.tv,
    editorial.get("tv",START)
  );
});

test("Caller cannot mutate calendar records",()=>{
  const movie=editorial.get("movie",START);

  movie.id=0;
  movie.title="Modified";
  movie.genre_ids.push(999999);

  const next=editorial.get("movie",START);

  assert.equal(next.id,15774);
  assert.notEqual(next.title,"Modified");
  assert.ok(!next.genre_ids.includes(999999));
});

test("Calendar API and metadata immutable",()=>{
  assert.ok(Object.isFrozen(editorial));
  assert.ok(Object.isFrozen(editorial.info));

  assert.throws(()=>{
    editorial.info.days=1;
  },TypeError);
});

test("Browser runtime independent from network and preferences",()=>{

  const source=fs.readFileSync(
    path.join(
      __dirname,"../daily-editorial.js"
    ),
    "utf8"
  );

  let externalAccess=0;

  const browser=vm.createContext({
    fetch(){
      externalAccess++;
      throw new Error("Unexpected network access");
    },

    get localStorage(){
      externalAccess++;
      throw new Error("Unexpected storage access");
    },

    get KGViewingPreferences(){
      externalAccess++;
      throw new Error("Unexpected viewing preferences");
    },

    get KGPersonalPreferences(){
      externalAccess++;
      throw new Error("Unexpected personal preferences");
    }
  });

  vm.runInContext(source,browser);

  assert.ok(browser.KGDailyEditorial);

  assert.equal(
    browser.KGDailyEditorial.get(
      "movie",START
    ).id,15774
  );

  assert.equal(
    browser.KGDailyEditorial.get(
      "tv",START
    ).id,96346
  );

  assert.equal(externalAccess,0);
});
