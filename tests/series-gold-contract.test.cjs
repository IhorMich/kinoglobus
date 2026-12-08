const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const source=fs.readFileSync(
  path.join(__dirname,"../series-gold.js"),"utf8"
);

const BASE=1000000000000;
const uid=id=>BASE+id;

function series(id,extra={}){
  return {
    id:uid(id),
    title:`Gold fixture ${id}`,
    first_air_date:"2010-01-01",
    vote_average:8,
    vote_count:200,
    genre_ids:[18],
    adult:false,
    ...extra
  };
}

const page=(results,total_pages=1)=>({
  results,total_pages
});

const ids=rows=>Array.from(rows,row=>row.id-BASE);

function environment(discover=async()=>page([])){

  const calls=[];

  const context=vm.createContext({
    window:{
      KGSeries:{
        isSeriesId:id=>Number.isSafeInteger(id)&&id>BASE,
        discover:async params=>{
          calls.push({...params});
          return discover(params);
        }
      }
    },
    movieCatalog:{
      allows:show=>show.adult!==true
    }
  });

  // Expose private functions only inside this VM.
  // The actual application file remains untouched.
  const ending=/\}\)\(\);\s*$/;

  assert.match(source,ending);

  const instrumented=source.replace(ending,`
    globalThis.goldTest={
      loadRanking,dailySeries,localDay,
      inEra,inGenre,visible,
      setState(rows,options={}){
        entries=rows;
        era=options.era||"all";
        genre=options.genre||"all";
        sort=options.sort||"rating";
      }
    };
  })();`);

  vm.runInContext(instrumented,context,{
    filename:"series-gold.js"
  });

  return {api:context.goldTest,calls};
}

function pagesOf(rows,size=20){
  const pages=[];

  for(let i=0;i<rows.length;i+=size){
    pages.push(rows.slice(i,i+size));
  }

  return pages;
}

test("Gold discovery request uses the exact ranking contract",async()=>{
  const {api,calls}=environment(async()=>page([series(1)]));

  const rows=await api.loadRanking();

  assert.deepEqual(ids(rows),[1]);
  assert.equal(rows[0]._goldRank,1);

  assert.deepEqual(calls.map(x=>({...x})),[{
    sort_by:"vote_average.desc",
    "vote_count.gte":200,
    without_genres:"10763,10764,10767",
    page:1
  }]);
});

test("Gold rejects invalid identities, adult entries and insufficient votes",async()=>{
  const {api}=environment(async()=>page([
    series(1),
    series(2,{vote_count:199}),
    series(3,{vote_average:0}),
    series(4,{adult:true}),
    series(5,{id:5}),
    series(6,{vote_count:200}),
    series(7,{vote_average:-1}),
    series(8,{vote_average:9,vote_count:201})
  ]));

  assert.deepEqual(ids(await api.loadRanking()),[8,1,6]);
});

test("Gold deduplicates pages and ranks by rating, votes and identity",async()=>{

  const pages=[
    [
      series(5,{vote_average:9,vote_count:500}),
      series(3,{vote_average:9,vote_count:500}),
      series(1,{vote_average:8,vote_count:900})
    ],
    [
      series(5,{vote_average:9,vote_count:500}),
      series(4,{vote_average:9,vote_count:600}),
      series(2,{vote_average:8,vote_count:900})
    ]
  ];

  const {api}=environment(async p=>page(
    pages[p.page-1],pages.length
  ));

  const rows=await api.loadRanking();

  assert.deepEqual(ids(rows),[4,3,5,1,2]);

  assert.deepEqual(
    Array.from(rows,r=>r._goldRank),
    [1,2,3,4,5]
  );
});

test("Gold returns exactly 250 ranked identities from a larger catalogue",async()=>{

  const input=Array.from({length:260},(_,i)=>
    series(i+1,{vote_count:200+i})
  );

  const pages=pagesOf(input);

  const {api,calls}=environment(async p=>
    page(pages[p.page-1],pages.length)
  );

  const rows=await api.loadRanking();

  assert.equal(rows.length,250);
  assert.equal(new Set(ids(rows)).size,250);

  assert.deepEqual(
    ids(rows),
    Array.from({length:250},(_,i)=>260-i)
  );

  assert.deepEqual(
    Array.from(rows,r=>r._goldRank),
    Array.from({length:250},(_,i)=>i+1)
  );

  assert.equal(calls.length,13);
});

test("Gold continues at an equal rating cutoff to resolve vote ties",async()=>{

  const pages=pagesOf(
    Array.from({length:250},(_,i)=>series(i+1))
  );

  const late=series(999,{
    vote_average:8,
    vote_count:10000
  });

  const {api,calls}=environment(async p=>page(
    pages[p.page-1]||
      (p.page===14?[late]:[]),
    17
  ));

  const rows=await api.loadRanking();

  assert.equal(rows.length,250);
  assert.equal(rows[0].id,uid(999));

  assert.deepEqual(
    ids(rows),
    [999,...Array.from({length:249},(_,i)=>i+1)]
  );

  assert.ok(calls.some(p=>p.page===14));
});

test("Gold stops pagination only below the established rating cutoff",async()=>{

  const pages=pagesOf(
    Array.from({length:260},(_,i)=>series(i+1,{
      vote_average:i<250?8:7
    }))
  );

  const {api,calls}=environment(async p=>
    page(pages[p.page-1]||[],17)
  );

  const rows=await api.loadRanking();

  assert.deepEqual(
    ids(rows),
    Array.from({length:250},(_,i)=>i+1)
  );

  assert.deepEqual(
    calls.map(p=>p.page),
    Array.from({length:13},(_,i)=>i+1)
  );
});

test("Gold never requests discovery pages beyond 500",async()=>{

  const {api,calls}=environment(async()=>page([],900));

  const rows=await api.loadRanking();

  assert.equal(rows.length,0);

  assert.deepEqual(
    calls.map(p=>p.page),
    Array.from({length:500},(_,i)=>i+1)
  );
});

test("Gold ranking requests at most four pages concurrently",async()=>{

  let active=0,peak=0;

  const {api,calls}=environment(async p=>{

    active++;
    peak=Math.max(peak,active);

    await new Promise(resolve=>setImmediate(resolve));

    active--;

    return page([series(p.page)],10);
  });

  const rows=await api.loadRanking();

  assert.equal(rows.length,10);
  assert.equal(calls.length,10);
  assert.equal(peak,4);
  assert.equal(active,0);
});

test("Gold propagates initial and subsequent ranking failures",async()=>{

  const first=environment(async()=>{
    throw new Error("Initial HTTP 503");
  });

  await assert.rejects(
    first.api.loadRanking(),
    /Initial HTTP 503/
  );

  assert.equal(first.calls.length,1);

  const partial=environment(async p=>{

    if(p.page===3){
      throw new Error("Page 3 HTTP 503");
    }

    return page([series(p.page)],6);
  });

  await assert.rejects(
    partial.api.loadRanking(),
    /Page 3 HTTP 503/
  );

  assert.deepEqual(
    partial.calls.map(p=>p.page),
    [1,2,3,4,5]
  );
});

test("Gold daily rotation covers every identity before repeating",()=>{

  const {api}=environment();

  api.setState([]);

  assert.equal(api.dailySeries(100),null);

  for(const size of [1,7,249,250]){

    const rows=Array.from({length:size},(_,i)=>series(i+1));

    api.setState([...rows].reverse());

    const start=20000;

    const cycle=Array.from({length:size},(_,i)=>
      api.dailySeries(start+i).id
    );

    assert.equal(new Set(cycle).size,size);
    assert.equal(api.dailySeries(start+size).id,cycle[0]);

    api.setState(rows);

    assert.equal(api.dailySeries(start).id,cycle[0]);
  }

  const morning=new Date(2026,11,5,0,1);
  const evening=new Date(2026,11,5,23,59);
  const tomorrow=new Date(2026,11,6,0,1);

  assert.equal(api.localDay(morning),api.localDay(evening));

  assert.equal(
    api.localDay(tomorrow)-api.localDay(evening),
    1
  );
});

test("Gold era boundaries are exact, including unknown years",()=>{

  const {api}=environment();

  const cases=[
    ["1999-12-31","classic"],
    ["2000-01-01","gold"],
    ["2015-12-31","gold"],
    ["2016-01-01","recent"],
    ["2026-01-01","recent"],
    ["",null]
  ];

  for(const [date,expected] of cases){

    const row=series(1,{first_air_date:date});

    assert.equal(api.inEra(row,"all"),true);

    for(const era of ["classic","gold","recent"]){
      assert.equal(
        api.inEra(row,era),
        era===expected,
        `${date}: ${era}`
      );
    }
  }

  assert.equal(api.inGenre(series(1),"18"),true);
  assert.equal(api.inGenre(series(1),"80"),false);
  assert.equal(api.inGenre(series(1),"all"),true);
});

test("Gold combines era and genre and preserves rank in alternative sorts",()=>{

  const {api}=environment();

  const rows=[
    series(1,{
      _goldRank:1,
      first_air_date:"1999-01-01",
      vote_average:9.5,
      vote_count:300,
      genre_ids:[18,80]
    }),
    series(2,{
      _goldRank:2,
      first_air_date:"2015-01-01",
      vote_average:9.1,
      vote_count:800,
      genre_ids:[18]
    }),
    series(3,{
      _goldRank:3,
      first_air_date:"2016-01-01",
      vote_average:8.9,
      vote_count:900,
      genre_ids:[80]
    }),
    series(4,{
      _goldRank:4,
      first_air_date:"2015-01-01",
      vote_average:8.8,
      vote_count:800,
      genre_ids:[18,80]
    }),
    series(5,{
      _goldRank:5,
      first_air_date:"2000-01-01",
      vote_average:8.5,
      vote_count:400,
      genre_ids:[18]
    })
  ];

  const before=JSON.stringify(rows);

  for(const [options,expected] of [
    [{},[1,2,3,4,5]],
    [{sort:"votes"},[3,2,4,5,1]],
    [{sort:"new"},[3,2,4,5,1]],
    [{era:"gold",genre:"18"},[2,4,5]],
    [{era:"gold",genre:"80"},[4]],
    [{era:"classic",genre:"35"},[]],
    [{era:"recent",genre:"80"},[3]]
  ]){

    api.setState(rows,options);

    assert.deepEqual(ids(api.visible()),expected);
  }

  assert.equal(JSON.stringify(rows),before);
});
