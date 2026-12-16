
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const runtime = require("../daily-editorial.js");

const languages = [
  "ru","en","uk","pl","de","fr","es","it"
];

const html = fs.readFileSync(
  path.join(__dirname,"../index.html"),"utf8"
);

function extract(name){
  const match=html.match(new RegExp(
    "^function "+name+
    "\\([^\\n]*\\)\\s*\\{[\\s\\S]*?^\\}",
    "m"
  ));

  assert.ok(match,name);
  return match[0];
}

function selector(language){
  const context=vm.createContext({
    filmLanguage:language
  });

  vm.runInContext(
    extract("filmTextLanguage")+"\n"+
    extract("selectMovieText"),
    context
  );

  return context.selectMovieText;
}

function dayAt(i){
  return new Date(
    Date.parse("2026-12-12T00:00:00Z")
    + i*86400000
  ).toISOString().slice(0,10);
}

test("V2 quotas and 365-day uniqueness",()=>{
  const counts={
    movie:{E:0,D:0},
    tv:{E:0,D:0}
  };

  const seen={
    movie:new Set(),
    tv:new Set()
  };

  for(let i=0;i<365;i++){
    const date=dayAt(i);

    for(const media of ["movie","tv"]){
      const row=runtime.get(media,date);

      assert.ok(row);
      assert.equal(row.media_type,media);
      assert.ok(!seen[media].has(row.id));

      seen[media].add(row.id);

      const e=row.vote_average>=8 &&
        row.vote_count>=(
          media==="movie"?3000:1500
        );

      const d=row.vote_average>=7.5 &&
        row.vote_count>=(
          media==="movie"?2000:1000
        );

      assert.ok(d);

      assert.equal(
        row.editorialCategory,e?"E":"D"
      );

      counts[media][row.editorialCategory]++;
    }
  }

  assert.deepEqual(counts,{
    movie:{E:146,D:219},
    tv:{E:201,D:164}
  });

  console.log("CALENDAR_QUOTAS: 730/730");
});

test("All eight localized descriptions",()=>{
  let checked=0;

  for(const language of languages){
    const select=selector(language);

    for(let i=0;i<365;i++){
      for(const media of ["movie","tv"]){
        const raw=runtime.get(media,dayAt(i));

        const row=runtime.localize(
          raw,language,select
        );

        const translation=
          raw.translations.translations.find(
            t=>t.iso_639_1===language
          );

        assert.ok(translation);
        assert.equal(row.overviewLang,language);
        assert.equal(
          row.overview,
          translation.data.overview.trim()
        );

        assert.equal(
          row.title,
          translation.data.title.trim()
            ||raw.original_title
        );

        for(const field of [
          "id","media_type","poster_path",
          "backdrop_path","vote_average",
          "vote_count","original_title",
          "original_language"
        ]){
          assert.equal(row[field],raw[field]);
        }

        checked++;
      }
    }

    console.log("LANGUAGE_PASS:",language,"730/730");
  }

  assert.equal(checked,5840);
});

test("Original titles and invalid language protection",()=>{
  const select=selector("original");
  let checked=0;

  for(let i=0;i<365;i++){
    for(const media of ["movie","tv"]){
      const raw=runtime.get(media,dayAt(i));

      const row=runtime.localize(
        raw,"original",select
      );

      assert.equal(
        row.title,raw.original_title
      );

      assert.ok(row.overview.trim());

      checked++;
    }
  }

  assert.equal(checked,730);

  for(const invalid of [
    "xx","",null,undefined,{},123
  ]){
    assert.throws(
      ()=>runtime.localize(
        runtime.get("movie",dayAt(0)),
        invalid,select
      ),
      RangeError
    );
  }
});

test("All UTC daily selections remain stable",()=>{
  let checked=0;

  for(let i=0;i<365;i++){
    const day=dayAt(i);

    for(const media of ["movie","tv"]){
      const first=runtime.get(
        media,day+"T00:00:00Z"
      );

      assert.deepEqual(
        first,
        runtime.get(
          media,day+"T23:59:59.999Z"
        )
      );

      const changed=runtime.get(media,day);
      changed.id=0;

      assert.deepEqual(
        runtime.get(media,day),first
      );

      if(i<364){
        assert.notEqual(
          first.id,
          runtime.get(media,dayAt(i+1)).id
        );
      }

      checked++;
    }
  }

  assert.equal(checked,730);
});

test("Historical records and repeat boundary",()=>{
  assert.equal(
    runtime.get("movie","2026-12-10").id,15774
  );

  assert.equal(
    runtime.get("tv","2026-12-10").id,96346
  );

  assert.equal(
    runtime.get("movie","2026-12-11").id,639933
  );

  assert.equal(
    runtime.get("tv","2026-12-11").id,65334
  );

  assert.equal(runtime.info.timezone,"UTC");
  assert.equal(runtime.info.days,367);
  assert.equal(runtime.info.startDate,"2026-12-10");
  assert.equal(runtime.info.endDate,"2027-12-11");

  for(const media of ["movie","tv"]){
    const previous=new Map();

    for(let i=0;i<367;i++){
      const date=new Date(
        Date.parse("2026-12-10T00:00:00Z")
        +i*86400000
      ).toISOString().slice(0,10);

      const id=runtime.get(media,date).id;

      if(previous.has(id)){
        assert.ok(i-previous.get(id)>=365);
      }

      previous.set(id,i);
    }
  }

  assert.equal(
    runtime.getDay("2027-12-12"),null
  );
});
