"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const root=path.resolve(__dirname,"..");

const html=fs.readFileSync(
  path.join(root,"index.html"),"utf8"
);

const source=fs.readFileSync(
  path.join(root,"personal-preferences.js"),"utf8"
);

const match=html.match(
  /\bconst\s+COUNTRIES\s*=\s*(\[[^\]]*\])/
);

assert.ok(match,"Country list not found");

const countries=JSON.parse(match[1]);

const key="kgPersonalPreferences";

const defaults={
  enabled:false,
  genres:[],
  countries:[],
  decades:[]
};

const normal={
  enabled:true,
  genres:[37],
  countries:["IT"],
  decades:[1960]
};

const plain=value=>JSON.parse(JSON.stringify(value));

function setup(existingStorage=new Map()){
  const storage=existingStorage;
  const events=[];
  const flags={read:false,write:false};

  const sandbox={
    COUNTRIES:countries.slice(),
    GENRES:{
      "":"All",
      18:"Drama",
      28:"Action",
      37:"Western"
    },
    structuredClone,
    localStorage:{
      getItem(key){
        if(flags.read) throw Error("Read failed");
        return storage.get(key)??null;
      },
      setItem(key,value){
        if(flags.write) throw Error("Write failed");
        storage.set(key,String(value));
      }
    },
    CustomEvent:class {
      constructor(type,options){
        this.type=type;
        this.detail=options.detail;
      }
    },
    dispatchEvent:event=>events.push(event)
  };

  sandbox.window=sandbox;

  vm.runInNewContext(source,sandbox);

  return {
    p:sandbox.KGPersonalPreferences,
    storage,
    events,
    flags
  };
}

test("Exactly 100 unique application countries",()=>{
  assert.equal(countries.length,100);
  assert.equal(new Set(countries).size,100);
});

test("Preference options match application countries",()=>{
  const {p}=setup();

  assert.deepEqual(
    plain(p.getOptions().countries),
    countries
  );
});

test("Historical countries unavailable in options",()=>{
  const {p}=setup();

  for(const code of ["SU","YU","DD","CS"]){
    assert.ok(!countries.includes(code));
    assert.ok(!p.getOptions().countries.includes(code));
  }
});

test("Options include Italy and USA",()=>{
  const {p}=setup();

  assert.ok(p.getOptions().countries.includes("IT"));
  assert.ok(p.getOptions().countries.includes("US"));
});

test("Default preferences",()=>{
  const {p}=setup();

  assert.deepEqual(plain(p.get()),defaults);
  assert.equal(p.isActive(),false);
});

test("All genres option excluded",()=>{
  const {p}=setup();

  assert.deepEqual(
    plain(p.getOptions().genres),[18,28,37]
  );
});

test("Nine supported decade options",()=>{
  const {p}=setup();

  assert.deepEqual(
    plain(p.getOptions().decades),
    [0,1950,1960,1970,1980,1990,2000,2010,2020]
  );
});

test("Enable without selections remains inactive",()=>{
  const {p}=setup();

  p.setEnabled(true);

  assert.equal(p.get().enabled,true);
  assert.equal(p.isActive(),false);
});

test("Combined preferences are preserved",()=>{
  const {p}=setup();

  p.setEnabled(true);
  p.setGenres([37]);
  p.setCountries(["IT"]);
  p.setDecades([1960]);

  assert.deepEqual(plain(p.get()),normal);
  assert.equal(p.isActive(),true);
});

test("Multiple selections across every category",()=>{
  const {p}=setup();

  p.setGenres([18,37]);
  p.setCountries(["IT","FR"]);
  p.setDecades([1960,1970]);

  assert.deepEqual(plain(p.get()),{
    enabled:false,
    genres:[18,37],
    countries:["IT","FR"],
    decades:[1960,1970]
  });
});

test("Disable and re-enable preserve selections",()=>{
  const {p,storage}=setup();

  storage.set(key,JSON.stringify(normal));

  p.setEnabled(false);

  assert.deepEqual(
    plain(p.get()),{...normal,enabled:false}
  );

  assert.equal(p.isActive(),false);

  p.setEnabled(true);

  assert.deepEqual(plain(p.get()),normal);
});

test("Duplicate selections removed",()=>{
  const {p}=setup();

  p.setGenres([37,37]);
  p.setCountries(["IT","IT"]);
  p.setDecades([1960,1960]);

  assert.deepEqual(plain(p.get()),{
    ...normal,enabled:false
  });
});

test("Individual category reset preserves other data",()=>{
  const {p,storage}=setup();

  storage.set(key,JSON.stringify(normal));

  p.setCountries([]);

  assert.deepEqual(
    plain(p.get()),{...normal,countries:[]}
  );
});

test("Historical saved preferences remain readable",()=>{
  const {p,storage}=setup();

  const legacy={
    ...normal,
    countries:["IT","SU","YU","DD"]
  };

  storage.set(key,JSON.stringify(legacy));

  assert.deepEqual(plain(p.get()),legacy);
  assert.deepEqual(plain(p.validate(legacy)),legacy);

  assert.equal(
    p.getOptions().countries.length,100
  );
});

test("Changing legacy countries preserves other fields",()=>{
  const {p,storage}=setup();

  storage.set(key,JSON.stringify({
    ...normal,countries:["IT","SU"]
  }));

  p.setCountries(["IT"]);

  assert.deepEqual(plain(p.get()),normal);
});

const invalid=[
  ["unknown genre",p=>p.setGenres([999999])],
  ["string genre",p=>p.setGenres(["37"])],
  ["unknown country",p=>p.setCountries(["ZZ"])],
  ["unknown decade",p=>p.setDecades([1965])],
  ["string decade",p=>p.setDecades(["1960"])],
  ["invalid enabled",p=>p.setEnabled("true")],
  ["invalid genres",p=>p.setGenres(null)],
  ["invalid countries",p=>p.setCountries("IT")],
  ["invalid decades",p=>p.setDecades(1960)],
  ["unknown field",p=>p.validate({...normal,x:1})],
  ["missing field",p=>p.validate({enabled:true})]
];

for(const [name,action] of invalid){
  test("Reject "+name+" without modifying storage",()=>{
    const {p,storage,events}=setup();

    storage.set(key,JSON.stringify(normal));

    const before=storage.get(key);

    assert.throws(()=>action(p));
    assert.equal(storage.get(key),before);
    assert.equal(events.length,0);
  });
}

test("Persistence across module instances",()=>{
  const {p,storage}=setup();

  p.setGenres([37]);
  p.setCountries(["IT"]);
  p.setDecades([1960]);
  p.setEnabled(true);

  const restored=setup(storage);

  assert.deepEqual(
    plain(restored.p.get()),normal
  );
});

test("Returned values cannot mutate storage",()=>{
  const {p,storage}=setup();

  storage.set(key,JSON.stringify(normal));

  p.get().countries.push("US");

  assert.deepEqual(plain(p.get()),normal);
});

test("One change event with independent payload",()=>{
  const {p,events}=setup();

  p.setCountries(["IT"]);

  assert.equal(events.length,1);

  assert.equal(
    events[0].type,
    "kg:personal-preferences-changed"
  );

  assert.deepEqual(
    plain(events[0].detail),
    plain(p.get())
  );

  events[0].detail.countries.push("US");

  assert.deepEqual(
    plain(p.get().countries),["IT"]
  );
});

test("Failed storage write preserves data",()=>{
  const {p,storage,flags,events}=setup();

  storage.set(key,JSON.stringify(normal));

  const before=storage.get(key);

  flags.write=true;

  assert.throws(()=>p.setCountries(["US"]));

  assert.equal(storage.get(key),before);
  assert.equal(events.length,0);
});

test("Failed storage read returns defaults",()=>{
  const {p,flags}=setup();

  flags.read=true;

  assert.deepEqual(plain(p.get()),defaults);
});

test("Corrupted JSON is not overwritten by reading",()=>{
  const {p,storage}=setup();

  storage.set(key,"{broken");

  assert.deepEqual(plain(p.get()),defaults);
  assert.equal(storage.get(key),"{broken");
});

test("Invalid stored schema returns defaults",()=>{
  const {p,storage}=setup();

  storage.set(key,JSON.stringify({
    enabled:"true"
  }));

  assert.deepEqual(plain(p.get()),defaults);
});

test("Full reset preserves unrelated storage",()=>{
  const {p,storage,events}=setup();

  storage.set(key,JSON.stringify(normal));
  storage.set("unrelated-control","preserve");

  p.reset();

  assert.deepEqual(plain(p.get()),defaults);
  assert.equal(p.isActive(),false);
  assert.equal(events.length,1);
  assert.equal(
    storage.get("unrelated-control"),"preserve"
  );

  assert.deepEqual(
    plain(setup(storage).p.get()),defaults
  );
});

test("Existing movie scoring contract preserved",()=>{
  const {p}=setup();

  const italian={
    genre_ids:[37],
    origin_country:["IT"],
    release_date:"1965-01-01"
  };

  const american={
    ...italian,
    origin_country:["US"]
  };

  assert.equal(p.score(italian,normal),100);
  assert.equal(p.score(american,normal),70);

  assert.equal(
    p.score(italian,{...normal,enabled:false}),0
  );
});

test("Existing movie ranking remains stable",()=>{
  const {p}=setup();

  const films=[
    {id:1,genre_ids:[37],origin_country:["US"]},
    {id:2,genre_ids:[37],origin_country:["IT"]},
    {id:3,genre_ids:[37],origin_country:["IT"]}
  ];

  assert.deepEqual(
    plain(p.rank(films,normal).map(f=>f.id)),
    [2,3,1]
  );

  assert.deepEqual(
    films.map(f=>f.id),[1,2,3]
  );
});
