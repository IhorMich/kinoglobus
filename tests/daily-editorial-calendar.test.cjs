"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  POLICY,
  dateStamp,
  addDays,
  normalizeCandidate,
  buildPool,
  diversityPenalty,
  buildCalendar
} = require("../scripts/daily-editorial-calendar.cjs");

const AS_OF = "2026-12-10";
const START = "2027-01-01";

function candidate(id,type="movie",overrides={}) {
  const year = 1950+(id%70);

  return {
    id,
    media_type:type,
    adult:false,
    vote_average:7.8,
    vote_count:type==="movie"?500:200,
    release_date:`${year}-06-01`,
    first_air_date:`${year}-06-01`,
    backdrop_path:`/fixture-${type}-${id}.jpg`,
    genre_ids:[18+(id%9)],
    origin_country:[
      ["US","FR","IT","JP","GB","PL","KR"][id%7]
    ],
    ...overrides
  };
}

function pool(type,size=370) {
  return Array.from(
    {length:size},
    (_,index)=>candidate(index+1,type)
  );
}

function calendar(
  movies=pool("movie"),
  series=pool("tv"),
  days=365
) {
  return buildCalendar({
    asOf:AS_OF,
    startDate:START,
    days,movies,series
  });
}

test("Movie and TV editorial rating thresholds",()=>{
  assert.equal(POLICY.movie.minRating,7);
  assert.equal(POLICY.tv.minRating,7);

  for (const type of ["movie","tv"]) {
    assert.ok(normalizeCandidate(
      candidate(1,type,{vote_average:7}),
      type,AS_OF
    ));

    assert.equal(normalizeCandidate(
      candidate(1,type,{vote_average:6.99}),
      type,AS_OF
    ),null);
  }
});

test("Movie vote threshold exactly 300",()=>{
  for (const [votes,allowed] of [
    [299,false],
    [300,true],
    [301,true]
  ]) {
    assert.equal(
      Boolean(normalizeCandidate(
        candidate(1,"movie",{vote_count:votes}),
        "movie",AS_OF
      )),
      allowed
    );
  }
});

test("TV vote threshold exactly 100",()=>{
  for (const [votes,allowed] of [
    [99,false],
    [100,true],
    [101,true]
  ]) {
    assert.equal(
      Boolean(normalizeCandidate(
        candidate(1,"tv",{vote_count:votes}),
        "tv",AS_OF
      )),
      allowed
    );
  }
});

test("Adult and unclassified adult entries excluded",()=>{
  for (const adult of [true,undefined,null]) {
    assert.equal(normalizeCandidate(
      candidate(1,"movie",{adult}),
      "movie",AS_OF
    ),null);
  }
});

test("Future and undated movies excluded",()=>{
  for (const release_date of [
    "2026-12-11",
    "",
    "2026-02-30"
  ]) {
    assert.equal(normalizeCandidate(
      candidate(1,"movie",{release_date}),
      "movie",AS_OF
    ),null);
  }
});

test("Future TV premieres excluded",()=>{
  assert.equal(normalizeCandidate(
    candidate(1,"tv",{
      first_air_date:"2026-12-11"
    }),
    "tv",AS_OF
  ),null);

  assert.ok(normalizeCandidate(
    candidate(1,"tv",{
      first_air_date:AS_OF
    }),
    "tv",AS_OF
  ));
});

test("Missing or invalid backdrop paths excluded",()=>{
  for (const backdrop_path of [
    null,"","invalid","/fixture.exe"
  ]) {
    assert.equal(normalizeCandidate(
      candidate(1,"movie",{backdrop_path}),
      "movie",AS_OF
    ),null);
  }
});

test("Invalid IDs, scores and vote counts excluded",()=>{
  for (const overrides of [
    {id:0},
    {id:-1},
    {id:1.5},
    {vote_average:NaN},
    {vote_average:11},
    {vote_count:Infinity},
    {vote_count:300.5}
  ]) {
    assert.equal(normalizeCandidate(
      candidate(1,"movie",overrides),
      "movie",AS_OF
    ),null);
  }
});

test("Movie and TV identities remain independent",()=>{
  assert.equal(normalizeCandidate(
    candidate(1,"tv"),
    "movie",AS_OF
  ),null);

  const result = calendar(
    [candidate(1,"movie")],
    [candidate(1,"tv")],
    1
  );

  assert.equal(result.entries[0].movieId,1);
  assert.equal(result.entries[0].tvId,1);
});

test("Identical duplicate candidates eliminated",()=>{
  const row = candidate(1);

  assert.equal(
    buildPool([row,{...row}],"movie",AS_OF).length,
    1
  );
});

test("Conflicting duplicate candidates rejected",()=>{
  assert.throws(()=>buildPool([
    candidate(1),
    candidate(1,"movie",{vote_average:8.9})
  ],"movie",AS_OF),/Conflicting candidate/);
});

test("Production country and genre normalization",()=>{
  const row = normalizeCandidate(
    candidate(1,"movie",{
      genre_ids:[18,18,35],
      genres:[{id:28},{id:18}],
      origin_country:["FR","FR"],
      production_countries:[
        {iso_3166_1:"IT"},
        {iso_3166_1:"FR"}
      ]
    }),
    "movie",AS_OF
  );

  assert.deepEqual(row.genres,[18,28,35]);
  assert.deepEqual(row.countries,["FR","IT"]);
});

test("Diversity favors different recent metadata",()=>{
  const recent = [{
    genres:[18],
    countries:["US"],
    decade:2000
  }];

  const repeated = {
    genres:[18],
    countries:["US"],
    decade:2000
  };

  const diverse = {
    genres:[35],
    countries:["FR"],
    decade:1980
  };

  assert.equal(diversityPenalty(diverse,recent),0);

  assert.ok(
    diversityPenalty(repeated,recent) >
    diversityPenalty(diverse,recent)
  );
});

test("365 unique films and 365 unique series",()=>{
  const result = calendar();

  assert.equal(result.entries.length,365);

  assert.equal(new Set(
    result.entries.map(row=>row.movieId)
  ).size,365);

  assert.equal(new Set(
    result.entries.map(row=>row.tvId)
  ).size,365);

  assert.equal(result.entries[0].date,START);

  assert.equal(
    result.entries.at(-1).date,
    "2027-12-31"
  );

  console.log("MOVIE_UNIQUE: 365/365");
  console.log("TV_UNIQUE: 365/365");
});

test("Calendar is deterministic",()=>{
  assert.deepEqual(calendar(),calendar());
});

test("A continuation skips titles recently shown in the published calendar",()=>{
  const editorial = require("../daily-editorial.js");
  const endDate = editorial.info.endDate;
  const last = editorial.getDay(endDate);
  const movies = [candidate(last.movie.id,"movie")];
  const series = [candidate(last.tv.id,"tv")];
  const next = {
    asOf:endDate,
    startDate:addDays(endDate,1),
    days:1,
    movies,
    series
  };

  assert.throws(()=>buildCalendar(next), /Calendar exhausted: movie/);
  assert.throws(()=>buildCalendar({
    ...next,
    movies:[candidate(900000001,"movie")]
  }), /Calendar exhausted: tv/);

  const result = buildCalendar({
    ...next,
    movies:[...movies,candidate(900000001,"movie")],
    series:[...series,candidate(900000001,"tv")]
  });
  assert.deepEqual(result.entries,[{
    date:next.startDate,
    movieId:900000001,
    tvId:900000001
  }]);
});

test("Previous calendar dates enforce 365 UTC days independently by media type",()=>{
  const previousDate = "2028-03-01";
  const next = {
    asOf:previousDate,
    startDate:addDays(previousDate,364),
    days:1,
    movies:[candidate(1,"movie")],
    series:[candidate(2,"tv")],
    previousEntries:[{date:previousDate,movieId:1,tvId:2}]
  };

  assert.throws(()=>buildCalendar(next), /Calendar exhausted: movie/);
  assert.throws(()=>buildCalendar({
    ...next,
    movies:[candidate(2,"movie")]
  }), /Calendar exhausted: tv/);

  const result = buildCalendar({
    ...next,
    startDate:addDays(previousDate,365)
  });
  assert.deepEqual(result.entries,[{
    date:"2029-03-01",
    movieId:1,
    tvId:2
  }]);
});

test("A title becomes available on the exact boundary during a continuation",()=>{
  const previousDate = "2027-03-01";
  const startDate = addDays(previousDate,364);
  const result = buildCalendar({
    asOf:previousDate,
    startDate,
    days:2,
    movies:[candidate(1,"movie"),candidate(2,"movie")],
    series:[candidate(1,"tv"),candidate(2,"tv")],
    previousEntries:[{date:previousDate,movieId:1,tvId:2}]
  });

  assert.deepEqual(result.entries,[
    {date:"2028-02-28",movieId:2,tvId:1},
    {date:"2028-02-29",movieId:1,tvId:2}
  ]);
});

test("Candidate input order does not change calendar",()=>{
  assert.deepEqual(
    calendar(),
    calendar(
      pool("movie").reverse(),
      pool("tv").reverse()
    )
  );
});

test("TV pool changes cannot alter movie selections",()=>{
  const before = calendar();

  const after = calendar(
    pool("movie"),
    pool("tv").map(row=>({
      ...row,
      id:row.id+1000
    }))
  );

  assert.deepEqual(
    before.entries.map(row=>row.movieId),
    after.entries.map(row=>row.movieId)
  );
});

test("Movie pool changes cannot alter TV selections",()=>{
  const before = calendar();

  const after = calendar(
    pool("movie").map(row=>({
      ...row,
      id:row.id+1000
    })),
    pool("tv")
  );

  assert.deepEqual(
    before.entries.map(row=>row.tvId),
    after.entries.map(row=>row.tvId)
  );
});

test("Insufficient unique candidates fail explicitly",()=>{
  assert.throws(
    ()=>calendar(
      pool("movie",364),pool("tv")
    ),
    /Insufficient movie candidates/
  );

  assert.throws(
    ()=>calendar(
      pool("movie"),pool("tv",364)
    ),
    /Insufficient tv candidates/
  );
});

test("UTC date validation and leap day",()=>{
  assert.equal(
    addDays("2028-02-28",1),
    "2028-02-29"
  );

  assert.equal(
    addDays("2028-02-29",1),
    "2028-03-01"
  );

  assert.throws(
    ()=>dateStamp("2027-02-29"),
    /Invalid UTC date/
  );
});

test("Invalid calendar length rejected",()=>{
  for (const days of [0,366,1.5]) {
    assert.throws(
      ()=>calendar(pool("movie"),pool("tv"),days),
      /Invalid calendar length/
    );
  }
});

test("Calendar never starts before snapshot",()=>{
  assert.throws(()=>buildCalendar({
    asOf:AS_OF,
    startDate:"2026-12-09",
    days:1,
    movies:pool("movie"),
    series:pool("tv")
  }),/Calendar starts before candidate snapshot/);
});
