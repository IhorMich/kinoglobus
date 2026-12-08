const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const BASE=1000000000000;
const plain=value=>JSON.parse(JSON.stringify(value));

const source=fs.readFileSync(
  path.join(__dirname,"../hall-of-fame.js"),"utf8"
);

const marker="  window.KGHallOfFame={open(){";

assert.equal(source.split(marker).length,2);

// Expose private functions only inside the isolated test VM.
// The production module is not modified.
const instrumented=source.replace(marker,`
  globalThis.__hall={
    directorJob,fold,surname,knownWorks,normalizeWork,
    addCredits,pickWorks,cachedPerson,loadCatalogue,
    loadFeature,art,esc,
    setMode:mode=>{current=mode;},
    setReady:()=>{readyKey=apiKey;},
    openDialog:()=>{dialog.open=true;},
    featureHTML:()=>spotlight.innerHTML,
    snapshot:()=>({
      nextPage,hasMore,loadError,
      loading:!!loading,
      directors:[...library.directors.values()],
      actors:[...library.actors.values()]
    })
  };
`+marker);

class Element {
  constructor(){
    this.children=new Map();
    this.dataset={};
    this.innerHTML="";
    this.textContent="";
    this.open=false;
    this.hidden=false;
  }
  querySelector(selector){
    if(!this.children.has(selector)){
      this.children.set(selector,new Element());
    }
    return this.children.get(selector);
  }
  querySelectorAll(){return [];}
  setAttribute(){}
  addEventListener(){}
  append(){}
  replaceChildren(){this.innerHTML="";}
}

function harness(handler=async()=>({}),language="ru"){
  let now=Date.parse("2026-01-15T12:00:00Z");
  const calls=[];

  class FixedDate extends Date {
    constructor(...args){
      super(...(args.length?args:[now]));
    }
    static now(){return now;}
  }

  const context=vm.createContext({
    console,
    Date:FixedDate,
    setTimeout,
    clearTimeout,
    interfaceLanguage:language,
    filmLocale:"ru-RU",
    apiKey:"hall-test-key",
    store:{get:(_key,fallback)=>fallback},
    uiText:(text,params={})=>
      text.replace(/\{(\w+)\}/g,(_,k)=>params[k]??""),
    localizeFilmListItem:work=>work,
    movieCatalog:{allows:work=>work.adult!==true},
    requestTmdb:async(endpoint,params)=>{
      calls.push({endpoint,params:plain(params)});
      return handler(endpoint,params);
    },
    document:{
      createElement:()=>new Element(),
      body:new Element(),
      addEventListener(){}
    },
    IntersectionObserver:class {
      disconnect(){}
      observe(){}
      unobserve(){}
    },
    window:{
      KGFavoritePersonIds:()=>[],
      KGSeries:{
        normalize:work=>({
          ...work,
          id:BASE+Number(work.id),
          title:work.name||work.title
        })
      },
      KGCollectionPoster:()=>"<img>"
    }
  });

  vm.runInContext(instrumented,context);

  const hall=context.__hall;
  hall.setReady();

  return {
    hall,calls,
    state:()=>plain(hall.snapshot()),
    setTime:value=>{now=Date.parse(value);},
    setKey:value=>{context.apiKey=value;}
  };
}

const movie=(id,extra={})=>({
  id,media_type:"movie",title:`Movie ${id}`,
  release_date:"2020-01-01",
  vote_count:500,vote_average:8,popularity:10,
  adult:false,...extra
});

const tv=(id,extra={})=>({
  id,media_type:"tv",name:`Series ${id}`,
  first_air_date:"2021-01-01",
  vote_count:500,vote_average:8,popularity:10,
  adult:false,...extra
});

const person=(id,extra={})=>({
  id,name:`Person ${id}`,popularity:id,...extra
});

const crew=[
  person(101,{job:"Director"}),
  person(102,{job:"Co-Director"}),
  person(103,{job:"Series Director"}),
  person(104,{job:"Producer"})
];

const cast=Array.from(
  {length:7},(_,i)=>person(201+i)
);

const credits={crew,cast};

const page=(results,total_pages=1)=>({
  results,total_pages
});

test("FT-04.10.2.01 Exact director professions",()=>{
  const {hall}=harness();

  for(const job of [
    "Director","director","Co-Director","Series Director"
  ]){
    assert.equal(hall.directorJob({job}),true,job);
  }

  for(const job of [
    "Producer","Writer","Assistant Director",
    "Art Director","Director of Photography",""
  ]){
    assert.equal(hall.directorJob({job}),false,job);
  }
});

test("FT-04.10.2.02 Surname and accented-name normalization",()=>{
  const {hall}=harness();

  assert.equal(hall.fold("  ÉLODIE  "),"elodie");
  assert.equal(hall.surname("  Jean Reno  "),"reno");
  assert.equal(hall.surname("Анна Смирнова"),"смирнова");
  assert.equal(hall.surname(""),"");
});

test("FT-04.10.2.03 Unique work IDs and ranking order",()=>{
  const {hall}=harness();

  const rows=plain(hall.knownWorks([
    movie(1,{vote_count:80,popularity:5}),
    movie(2,{vote_count:90,popularity:3}),
    tv(1,{vote_count:90,popularity:20}),
    movie(3,{adult:true,vote_count:999}),
    movie("invalid",{vote_count:999}),
    movie(1,{title:"Updated",vote_count:100})
  ]));

  assert.deepEqual(rows.map(f=>f.id),[
    1,BASE+1,2
  ]);

  assert.equal(rows[0].title,"Updated");
  assert.equal(rows[1].title,"Series 1");
});

test("FT-04.10.2.04 Credit identity validation and deduplication",()=>{
  const {hall}=harness();
  const map=new Map();

  hall.addCredits(map,[
    person(10),
    person(0),
    person(-1),
    person(11,{adult:true}),
    person(12,{name:""}),
    person("invalid")
  ],movie(1));

  hall.addCredits(map,[
    person(10,{profile_path:"/portrait.jpg"})
  ],movie(1));

  hall.addCredits(map,[person(10)],movie(2));

  assert.deepEqual([...map.keys()],[10]);
  assert.equal(map.get(10).profile_path,"/portrait.jpg");
  assert.deepEqual(plain(
    map.get(10).works.map(f=>f.id)
  ),[1,2]);
});

test("FT-04.10.2.05 Released works prioritized and limited to three",()=>{
  const {hall}=harness();

  const rows=plain(hall.pickWorks([
    movie(1,{release_date:"2027-01-01"}),
    movie(2,{release_date:"2020-01-01"}),
    tv(3,{first_air_date:"2026-01-15"}),
    movie(4,{release_date:"2025-01-01"}),
    movie(5,{release_date:"2019-01-01"})
  ]));

  assert.deepEqual(rows.map(f=>f.id),[2,3,4]);

  assert.deepEqual(plain(hall.pickWorks([
    movie(8,{release_date:"2027-01-01"}),
    movie(9)
  ])).map(f=>f.id),[9,8]);
});

test("FT-04.10.2.06 Person request cache and role isolation",async()=>{
  const h=harness(async()=>({
    id:25,name:"Test Person",
    biography:"First paragraph.\n\nSecond paragraph.",
    combined_credits:{
      crew:[
        movie(1,{job:"Director"}),
        movie(2,{job:"Producer"}),
        tv(3,{job:"Series Director"})
      ],
      cast:[movie(4),movie(5,{adult:true})]
    }
  }));

  const first=h.hall.cachedPerson(25,"directors");
  const second=h.hall.cachedPerson(25,"directors");

  assert.equal(first,second);

  const director=await first;
  const actor=await h.hall.cachedPerson(25,"actors");

  assert.equal(director.biography,"First paragraph.");
  assert.deepEqual(plain(director.works.map(f=>f.id)),[
    1,BASE+3
  ]);
  assert.deepEqual(plain(actor.works.map(f=>f.id)),[4]);

  assert.deepEqual(h.calls,[
    {endpoint:"person/25",params:{
      language:"ru-RU",append_to_response:"combined_credits"
    }},
    {endpoint:"person/25",params:{
      language:"ru-RU",append_to_response:"combined_credits"
    }}
  ]);
});

test("FT-04.10.2.07 Failed person requests are retryable",async()=>{
  let attempt=0;

  const h=harness(async()=>{
    attempt++;
    if(attempt===1)throw new Error("HTTP 503");
    if(attempt===2)return {};
    return {id:25,name:"Recovered"};
  },"en");

  await assert.rejects(
    h.hall.cachedPerson(25,"actors"),/503/
  );
  await assert.rejects(
    h.hall.cachedPerson(25,"actors"),/Missing person name/
  );

  const recovered=await h.hall.cachedPerson(25,"actors");

  assert.equal(recovered.name,"Recovered");
  assert.equal(attempt,3);

  await h.hall.cachedPerson(25,"actors");
  assert.equal(attempt,3);

  assert.ok(h.calls.every(
    r=>r.params.language==="en-US"
  ));
});

test("FT-04.10.2.08 Catalogue limits concurrency and pagination",async()=>{
  let active=0,peak=0;

  const h=harness(async(endpoint,params)=>{
    if(endpoint==="discover/movie"){
      return page([
        movie(999,{adult:true}),
        ...Array.from({length:13},(_,i)=>movie(i+1))
      ],2);
    }

    if(endpoint==="discover/tv"){
      return page(
        Array.from({length:9},(_,i)=>tv(i+1)),2
      );
    }

    assert.match(endpoint,/^movie\/\d+\/credits$/);

    active++;
    peak=Math.max(peak,active);

    await new Promise(resolve=>setImmediate(resolve));

    active--;
    return credits;
  });

  await Promise.all([
    h.hall.loadCatalogue(),
    h.hall.loadCatalogue()
  ]);

  const first=h.state();

  assert.equal(first.nextPage,2);
  assert.equal(first.hasMore,true);
  assert.equal(first.loading,false);
  assert.equal(first.loadError,"");
  assert.equal(peak,5);

  assert.deepEqual(
    h.calls.filter(r=>r.endpoint.startsWith("discover/")),
    ["movie","tv"].map(kind=>({
      endpoint:`discover/${kind}`,
      params:{
        language:"ru-RU",
        sort_by:"popularity.desc",
        "vote_count.gte":250,
        page:"1"
      }
    }))
  );

  const requested=h.calls
    .filter(r=>r.endpoint.endsWith("/credits"))
    .map(r=>Number(r.endpoint.split("/")[1]));

  assert.deepEqual(requested,[
    ...Array.from({length:12},(_,i)=>i+1),
    ...Array.from({length:8},(_,i)=>BASE+i+1)
  ]);

  assert.deepEqual(
    first.directors.map(p=>p.id),[101,102,103]
  );

  assert.deepEqual(
    first.actors.map(p=>p.id),
    [201,202,203,204,205,206]
  );

  for(const p of [...first.directors,...first.actors]){
    assert.deepEqual(p.works.map(f=>f.id),requested);
  }

  await h.hall.loadCatalogue();

  const final=h.state();

  assert.equal(final.nextPage,3);
  assert.equal(final.hasMore,false);
  assert.equal(final.loadError,"");

  for(const p of [...final.directors,...final.actors]){
    assert.equal(p.works.length,20);
    assert.equal(new Set(p.works.map(f=>f.id)).size,20);
  }

  const total=h.calls.length;
  assert.equal(total,44);

  await h.hall.loadCatalogue();
  assert.equal(h.calls.length,total);
});

test("FT-04.10.2.09 Both discovery failures preserve retry page",async()=>{
  let failing=true;

  const h=harness(async(endpoint)=>{
    if(endpoint.startsWith("discover/")){
      if(failing)throw new Error("HTTP 503");
      return page(endpoint.endsWith("/movie")?[movie(1)]:[]);
    }
    return credits;
  });

  await h.hall.loadCatalogue();

  let s=h.state();

  assert.equal(s.nextPage,1);
  assert.equal(s.hasMore,true);
  assert.equal(s.loading,false);
  assert.equal(s.loadError,"Не удалось загрузить каталог.");
  assert.equal(s.directors.length,0);

  failing=false;

  await h.hall.loadCatalogue();
  s=h.state();

  assert.equal(s.nextPage,2);
  assert.equal(s.loadError,"");
  assert.equal(s.directors.length,3);
  assert.equal(s.actors.length,6);

  assert.deepEqual(
    h.calls.filter(r=>r.endpoint.startsWith("discover/"))
      .map(r=>r.params.page),
    ["1","1","1","1"]
  );
});

test("FT-04.10.2.10 All credit failures preserve retry page",async()=>{
  let failing=true;

  const h=harness(async(endpoint)=>{
    if(endpoint==="discover/movie")return page([movie(1)]);
    if(endpoint==="discover/tv")return page([tv(1)]);
    if(failing)throw new Error("Credits HTTP 503");
    return credits;
  });

  await h.hall.loadCatalogue();

  assert.equal(h.state().nextPage,1);
  assert.equal(h.state().hasMore,true);
  assert.equal(h.state().actors.length,0);
  assert.equal(h.state().loadError,"Не удалось загрузить каталог.");

  failing=false;
  await h.hall.loadCatalogue();

  const s=h.state();

  assert.equal(s.nextPage,2);
  assert.equal(s.hasMore,false);
  assert.equal(s.loadError,"");
  assert.deepEqual(s.actors[0].works.map(f=>f.id),[
    1,BASE+1
  ]);
});

test("FT-04.10.2.11 Partial API failure preserves successful credits",async()=>{
  const h=harness(async(endpoint)=>{
    if(endpoint==="discover/movie"){
      return page([movie(1),movie(2)]);
    }
    if(endpoint==="discover/tv"){
      throw new Error("TV HTTP 503");
    }
    if(endpoint==="movie/2/credits"){
      throw new Error("Credits HTTP 503");
    }
    return credits;
  });

  await h.hall.loadCatalogue();

  const s=h.state();

  assert.equal(s.loading,false);
  assert.equal(s.directors.length,3);
  assert.equal(s.actors.length,6);

  for(const p of [...s.directors,...s.actors]){
    assert.deepEqual(p.works.map(f=>f.id),[1]);
  }

  // Record existing partial-load behavior without claiming
  // that incomplete catalogues are fully recovered.
  console.log("HALL_PARTIAL_OBSERVATION:",JSON.stringify({
    nextPage:s.nextPage,
    hasMore:s.hasMore,
    loadError:s.loadError
  }));
});

test("FT-04.10.2.12 Missing key and empty catalogue boundaries",async()=>{
  const h=harness(async()=>page([],9));

  h.setKey("");
  await h.hall.loadCatalogue();

  assert.equal(h.calls.length,0);
  assert.equal(h.state().nextPage,1);

  h.setKey("hall-test-key");
  h.hall.setReady();

  await h.hall.loadCatalogue();

  assert.equal(h.calls.length,2);
  assert.equal(h.state().hasMore,false);
  assert.equal(h.state().directors.length,0);
  assert.equal(h.state().actors.length,0);

  await h.hall.loadCatalogue();
  assert.equal(h.calls.length,2);
});

test("FT-04.10.2.13 Independent monthly feature rotation",async()=>{
  const h=harness(async(endpoint)=>({
    id:Number(endpoint.split("/")[1]),
    name:`Featured ${endpoint.split("/")[1]}`,
    biography:"First paragraph.",
    combined_credits:{crew:[],cast:[]}
  }));

  h.hall.openDialog();

  for(const [mode,ids] of [
    ["directors",[525,137427,7467,7399]],
    ["actors",[2037,3894,6193,5064]]
  ]){
    h.hall.setMode(mode);

    for(let i=0;i<5;i++){
      h.setTime(
        `2026-${String(i+1).padStart(2,"0")}-15T12:00:00Z`
      );

      await h.hall.loadFeature();

      assert.ok(h.hall.featureHTML().includes(
        `data-hof-person="${ids[i%4]}"`
      ));
    }
  }

  assert.equal(h.calls.length,8);

  h.setKey("");
  await h.hall.loadFeature();
  assert.equal(h.hall.featureHTML(),"");
});

test("FT-04.10.2.14 Image paths and markup escaping",()=>{
  const {hall}=harness();

  assert.equal(
    hall.art("/portrait.jpg","w342"),
    "https://image.tmdb.org/t/p/w342/portrait.jpg"
  );

  for(const value of [
    "https://external.example/photo.jpg",
    "//external.example/photo.jpg",
    "/nested/photo.jpg",
    '"/portrait.jpg"',
    ""
  ]){
    assert.equal(hall.art(value,"w342"),"");
  }

  assert.equal(
    hall.esc(`<b>&"'`),
    "&lt;b&gt;&amp;&quot;&#39;"
  );
});
