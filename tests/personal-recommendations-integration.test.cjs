"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const availableOptions = {
  genres: [
    28,12,16,35,80,99,18,10751,14,36,
    27,10402,9648,10749,878,10770,53,10752,37
  ],
  countries: [
    "IT","US","ES","FR","DE","GB",
    "JP","CA","AU","SU","YU","DD"
  ],
  decades: [
    0,1950,1960,1970,1980,
    1990,2000,2010,2020
  ]
};

function loadEngine(path) {
  const window = {
    KGPersonalPreferences: {
      getOptions: () =>
        structuredClone(availableOptions)
    }
  };

  vm.runInNewContext(
    fs.readFileSync(path,"utf8"),
    {
      window,
      console,
      structuredClone,
      AbortController,
      DOMException
    }
  );

  return window.KGPersonalRecommendations;
}

const engine = loadEngine(require("node:path").join(__dirname, "..", "personal-recommendations.js"));
const original = loadEngine(require("node:path").join(__dirname, "fixtures", "recommendations", "engine-before-queue.js"));

const prefs = {
  enabled: true,
  genres: [37],
  countries: ["IT"],
  decades: []
};

const plain = value =>
  JSON.parse(JSON.stringify(value));

const ids = items =>
  Array.from(items, item => Number(item.id))
    .sort((a,b) => a-b);

function movie(id, country = null) {
  return {
    id,
    title: `Western ${id}`,
    genre_ids: [37],
    release_date: "1965-01-01",
    vote_average: 8,
    vote_count: 1000,
    popularity: 50,
    adult: false,
    ...(country ? {
      production_countries: [
        {iso_3166_1: country}
      ]
    } : {})
  };
}

let passed = 0;

function check(label, fn) {
  fn();
  passed++;
  console.log("PASS:", label);
}

const common = {
  availableOptions,
  today: "2026-12-03",
  matchMode: "exact",
  pagination: true,
  diversity: false,
  trackPending: true
};

function load(options) {
  return engine.getRecommendations(
    prefs, "movie", {...common,...options}
  );
}

function resume(result) {
  return {
    pageState: plain(result.pagination.state),
    pendingItems: plain(result.pendingItems)
  };
}

function complete(result) {
  return result.pagination.exhausted &&
    result.pendingItems.length === 0;
}

async function main() {
  console.log("=== FAILURE AND RECOVERY ===");

  let network = 0;
  let metadata = 0;
  let failure = true;

  const request = async (endpoint, params) => {
    network++;
    return {
      page: params.page,
      total_pages: 1,
      results: [
        movie(101,"IT"),
        movie(102),
        movie(103,"US")
      ]
    };
  };

  const loadCountries = async id => {
    metadata++;
    assert.equal(Number(id),102);

    if (failure) {
      throw new Error("Temporary failure");
    }

    return ["IT"];
  };

  const first = await load({
    request,loadCountries
  });

  check("Known exact result preserved", () => {
    assert.deepEqual(ids(first.items),[101]);
  });

  check("Failed candidate retained", () => {
    assert.deepEqual(ids(first.pendingItems),[102]);
  });

  check("Network exhausted but search incomplete", () => {
    assert.equal(first.pagination.exhausted,true);
    assert.equal(complete(first),false);
  });

  check("Failure reported", () => {
    assert.equal(first.status,"partial");
    assert.equal(first.stats.countries.failed,1);
  });

  const saved = resume(first);
  const savedBefore = JSON.stringify(saved);

  failure = false;

  const second = await load({
    ...saved,request,loadCountries
  });

  check("Retry does not repeat discovery page", () => {
    assert.equal(network,1);
  });

  check("Failed metadata requested again", () => {
    assert.equal(metadata,2);
  });

  check("Missing Italian western recovered", () => {
    assert.deepEqual(ids(second.items),[102]);
  });

  check("Successful retry clears queue", () => {
    assert.equal(second.pendingItems.length,0);
    assert.equal(second.stats.countries.failed,0);
  });

  check("Search completes only after recovery", () => {
    assert.equal(complete(second),true);
  });

  check("Input cursor and queue unchanged", () => {
    assert.equal(JSON.stringify(saved),savedBefore);
  });

  const third = await load({
    ...resume(second),request,loadCountries
  });

  check("Completed search makes no extra requests", () => {
    assert.equal(network,1);
    assert.equal(metadata,2);
    assert.equal(third.items.length,0);
  });

  console.log("=== REQUEST BUDGET ===");

  let budgetNetwork = 0;
  let budgetMetadata = 0;

  const largeRequest = async (endpoint,params) => {
    budgetNetwork++;

    return {
      page: params.page,
      total_pages: 1,
      results: Array.from(
        {length:45},
        (_,i) => movie(1000+i)
      )
    };
  };

  const largeMetadata = async () => {
    budgetMetadata++;
    return ["IT"];
  };

  const batch = await load({
    request:largeRequest,
    loadCountries:largeMetadata
  });

  check("First batch limited to 40 metadata calls", () => {
    assert.equal(budgetMetadata,40);
    assert.equal(batch.items.length,40);
  });

  check("Five candidates remain in queue", () => {
    assert.equal(batch.pendingItems.length,5);
    assert.equal(complete(batch),false);
  });

  const next = await load({
    ...resume(batch),
    request:largeRequest,
    loadCountries:largeMetadata
  });

  check("Remaining five processed without page replay", () => {
    assert.equal(budgetNetwork,1);
    assert.equal(budgetMetadata,45);
    assert.equal(next.items.length,5);
  });

  check("All 45 unique candidates recovered", () => {
    assert.deepEqual(
      ids([...batch.items,...next.items]),
      Array.from({length:45},(_,i)=>1000+i)
    );
  });

  check("Budget queue fully exhausted", () => {
    assert.equal(complete(next),true);
  });

  console.log("=== EMPTY METADATA ===");

  const empty = await load({
    request:async (endpoint,params)=>({
      page:params.page,
      total_pages:1,
      results:[movie(301)]
    }),
    loadCountries:async()=>[]
  });

  check("Empty metadata does not create exact match", () => {
    assert.equal(empty.items.length,0);
  });

  check("Successful empty metadata clears queue", () => {
    assert.equal(complete(empty),true);
    assert.equal(empty.stats.countries.succeeded,1);
  });

  console.log("=== LEGACY AND TV CONTROLS ===");

  const legacyOptions = {
    ...common,
    trackPending:false,
    request,
    loadCountries
  };

  const before = await original.getRecommendations(
    prefs,"movie",legacyOptions
  );

  const after = await engine.getRecommendations(
    prefs,"movie",legacyOptions
  );

  check("Existing loader contract unchanged", () => {
    assert.deepEqual(plain(after),plain(before));
  });

  const tv = await engine.getRecommendations(
    prefs,"tv",{
      ...common,
      request:async(endpoint,params)=>({
        page:params.page,
        total_pages:1,
        results:[
          {
            ...movie(401),
            name:"Italian western",
            first_air_date:"1965-01-01",
            origin_country:["IT"]
          },
          {
            ...movie(402),
            name:"American western",
            first_air_date:"1965-01-01",
            origin_country:["US"]
          }
        ]
      }),
      loadCountries:async()=>{
        throw new Error("Unexpected TV enrichment");
      }
    }
  );

  check("TV exact search unchanged", () => {
    assert.deepEqual(ids(tv.items),[401]);
    assert.equal(complete(tv),true);
    assert.equal(tv.stats.countries.requested,0);
  });

  console.log("=== INVALID QUEUE CONTROLS ===");

  await assert.rejects(
    ()=>load({
      request,loadCountries,
      pendingItems:[movie(501)]
    }),
    /Invalid pending queue context/
  );

  check("Queue without cursor rejected",()=>{});

  await assert.rejects(
    ()=>load({
      ...resume(first),
      request,loadCountries,
      pendingItems:[movie(102),movie(102)]
    }),
    /Invalid pending candidate/
  );

  check("Duplicate pending identity rejected",()=>{});

  await assert.rejects(
    ()=>load({
      ...resume(first),
      request,loadCountries,
      pendingItems:[{id:0}]
    }),
    /Invalid pending candidate/
  );

  check("Invalid pending identity rejected",()=>{});

  const aborted = new AbortController();
  aborted.abort();

  const networkBefore = network;
  const metadataBefore = metadata;

  await assert.rejects(
    ()=>load({
      ...resume(first),
      request,loadCountries,
      signal:aborted.signal
    }),
    error=>error.name==="AbortError"
  );

  check("Cancellation prevents queue processing",()=>{
    assert.equal(network,networkBefore);
    assert.equal(metadata,metadataBefore);
  });

  assert.equal(passed,24);

  console.log("CHECKS_PASSED:",passed);
  console.log("CHECKS_FAILED: 0");
  console.log("RESULT: QUEUE_LOADER_INTEGRATION_PASS");
}

main().catch(error=>{
  console.error("FAIL:",error);
  process.exitCode=1;
});
