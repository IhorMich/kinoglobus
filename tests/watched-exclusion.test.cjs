"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const root=path.resolve(__dirname,"..");

const scopes=[
  "recommendations",
  "collections",
  "roulette"
];

const keys={
  recommendations:"kgHideWatchedRecommendations",
  collections:"kgHideWatchedCollections",
  roulette:"kgHideWatchedRoulette"
};

const plain=value=>JSON.parse(JSON.stringify(value));

function setup(storage=new Map()){
  const events=[];
  const watched=new Set();
  const flags={write:false};

  const sandbox={
    structuredClone,
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,

    localStorage:{
      getItem:key=>storage.get(key)??null,
      setItem(key,value){
        if(flags.write)throw Error("Storage failure");
        storage.set(key,String(value));
      }
    },

    CustomEvent:class {
      constructor(type,options){
        this.type=type;
        this.detail=options?.detail;
      }
    },

    dispatchEvent:event=>events.push(event),

    KGIsFilmWatched:id=>watched.has(Number(id))
  };

  sandbox.window=sandbox;

  for(const name of [
    "viewing-preferences.js",
    "personal-recommendations.js"
  ]){
    vm.runInNewContext(
      fs.readFileSync(path.join(root,name),"utf8"),
      sandbox,
      {filename:name}
    );
  }

  return {
    viewing:sandbox.KGViewingPreferences,
    engine:sandbox.KGPersonalRecommendations,
    storage,
    events,
    watched,
    flags
  };
}

test("All watched exclusion settings default to off",()=>{
  const {viewing}=setup();

  for(const scope of scopes){
    assert.equal(viewing.get(scope),false);
  }
});

for(const scope of scopes){

  test(scope+": setting is independent",()=>{
    const {viewing,storage}=setup();

    viewing.set(scope,true);

    assert.equal(viewing.get(scope),true);
    assert.equal(storage.get(keys[scope]),"true");

    for(const other of scopes){
      if(other!==scope){
        assert.equal(viewing.get(other),false);
      }
    }
  });

  test(scope+": enabled setting survives restart",()=>{
    const {viewing,storage}=setup();

    viewing.set(scope,true);

    assert.equal(
      setup(storage).viewing.get(scope),true
    );
  });

  test(scope+": watched film remains visible when disabled",()=>{
    const {viewing,watched}=setup();

    watched.add(10);

    assert.equal(
      viewing.allows(scope,{id:10}),true
    );
  });

  test(scope+": watched film excluded when enabled",()=>{
    const {viewing,watched}=setup();

    watched.add(10);

    viewing.set(scope,true);

    assert.equal(
      viewing.allows(scope,{id:10}),false
    );

    assert.equal(
      viewing.allows(scope,{id:20}),true
    );
  });

  test(scope+": filter preserves source list and order",()=>{
    const {viewing,watched}=setup();

    const films=[
      {id:10},{id:20},{id:30},{id:40}
    ];

    watched.add(10);
    watched.add(30);

    viewing.set(scope,true);

    assert.deepEqual(
      plain(viewing.filter(scope,films).map(f=>f.id)),
      [20,40]
    );

    assert.deepEqual(
      films.map(f=>f.id),
      [10,20,30,40]
    );
  });

  test(scope+": disabling restores watched candidates",()=>{
    const {viewing,watched}=setup();

    const films=[{id:10},{id:20}];

    watched.add(10);
    viewing.set(scope,true);

    assert.equal(
      viewing.filter(scope,films).length,1
    );

    viewing.set(scope,false);

    assert.equal(
      viewing.filter(scope,films).length,2
    );
  });

  test(scope+": successful setting emits change event",()=>{
    const {viewing,events}=setup();

    viewing.set(scope,true);

    assert.equal(events.length,1);

    assert.equal(
      events[0].type,
      "kg:viewing-preferences-changed"
    );

    assert.deepEqual(
      plain(events[0].detail),
      {scope,enabled:true}
    );
  });

  test(scope+": failed write preserves setting",()=>{
    const {viewing,storage,flags,events}=setup();

    viewing.set(scope,true);

    flags.write=true;

    assert.throws(()=>viewing.set(scope,false));

    assert.equal(
      storage.get(keys[scope]),"true"
    );

    assert.equal(events.length,1);
  });
}

test("Invalid setting name rejected",()=>{
  const {viewing,storage}=setup();

  assert.throws(()=>viewing.set("unknown",true));
  assert.equal(storage.size,0);
});

test("Non-boolean setting rejected",()=>{
  const {viewing,storage}=setup();

  assert.throws(
    ()=>viewing.set("recommendations","true")
  );

  assert.equal(storage.size,0);
});

test("Invalid stored setting is not enabled",()=>{
  const {viewing,storage}=setup();

  storage.set(keys.recommendations,"invalid");

  assert.equal(
    viewing.get("recommendations"),false
  );
});

test("Invalid film list safely returns empty list",()=>{
  const {viewing}=setup();

  assert.deepEqual(
    plain(viewing.filter("recommendations",null)),
    []
  );
});

const TV_OFFSET=1000000000000;

function candidate(type,id){
  return {
    id:type==="tv"?TV_OFFSET+id:id,
    media_type:type,
    adult:false,
    title:"Film "+id,
    name:"Series "+id,
    release_date:"1965-01-01",
    first_air_date:"1965-01-01",
    genre_ids:[37],
    origin_country:["IT"],
    vote_average:8.5,
    vote_count:5000,
    popularity:50
  };
}

function candidates(type){
  return [10,20,30].map(
    id=>candidate(type,id)
  );
}

const ids=items=>plain(items.map(f=>f.id));

for(const type of ["movie","tv"]){

  test(type+": baseline candidates accepted",()=>{
    const {engine}=setup();

    const films=candidates(type);

    const result=engine.filterCandidates(
      films,type,{
        today:"2026-12-03",
        hideWatched:false
      }
    );

    assert.deepEqual(ids(result.items),ids(films));
    assert.equal(result.rejected.watched,0);
  });

  test(type+": excludes exactly watched candidate",()=>{
    const {engine}=setup();

    const films=candidates(type);

    const result=engine.filterCandidates(
      films,type,{
        today:"2026-12-03",
        hideWatched:true,
        isWatched:id=>id===films[1].id
      }
    );

    assert.deepEqual(ids(result.items),[
      films[0].id,films[2].id
    ]);

    assert.equal(result.rejected.watched,1);
    assert.equal(result.accepted,2);
  });

  test(type+": all watched produces empty result",()=>{
    const {engine}=setup();

    const result=engine.filterCandidates(
      candidates(type),type,{
        today:"2026-12-03",
        hideWatched:true,
        isWatched:()=>true
      }
    );

    assert.equal(result.items.length,0);
    assert.equal(result.rejected.watched,3);
  });

  test(type+": disabled filter restores candidates",()=>{
    const {engine}=setup();

    const films=candidates(type);

    const result=engine.filterCandidates(
      films,type,{
        today:"2026-12-03",
        hideWatched:false,
        isWatched:()=>true
      }
    );

    assert.deepEqual(ids(result.items),ids(films));
    assert.equal(result.rejected.watched,0);
  });

  test(type+": source candidates remain unchanged",()=>{
    const {engine}=setup();

    const films=candidates(type);
    const before=JSON.stringify(films);

    engine.filterCandidates(films,type,{
      today:"2026-12-03",
      hideWatched:true,
      isWatched:id=>id===films[0].id
    });

    assert.equal(JSON.stringify(films),before);
  });

  test(type+": enabled filter requires watched checker",()=>{
    const {engine}=setup();

    assert.throws(
      ()=>engine.filterCandidates(
        candidates(type),type,{
          today:"2026-12-03",
          hideWatched:true
        }
      ),
      /Missing watched checker/
    );
  });
}

test("Movie and TV identities remain independent",()=>{
  const {engine}=setup();

  const watched=new Set([10]);

  const options={
    today:"2026-12-03",
    hideWatched:true,
    isWatched:id=>watched.has(id)
  };

  const movies=engine.filterCandidates(
    candidates("movie"),"movie",options
  );

  const series=engine.filterCandidates(
    candidates("tv"),"tv",options
  );

  assert.equal(movies.items.length,2);
  assert.equal(series.items.length,3);

  watched.clear();
  watched.add(TV_OFFSET+10);

  assert.equal(
    engine.filterCandidates(
      candidates("movie"),"movie",options
    ).items.length,3
  );

  assert.equal(
    engine.filterCandidates(
      candidates("tv"),"tv",options
    ).items.length,2
  );
});
