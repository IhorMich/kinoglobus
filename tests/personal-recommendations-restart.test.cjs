"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const cachePath = require("node:path").join(
  __dirname, "helpers", "recommendation-cache-loader.cjs"
);
const enginePath = require("node:path").join(
  __dirname, "..", "personal-recommendations.js"
);

const cache = require(cachePath);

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

const preferences = {
  enabled: true,
  genres: [37],
  countries: ["IT"],
  decades: []
};

const now = 1800000000000;
const key = "italian-western";
const plain = v => JSON.parse(JSON.stringify(v));

const ids = items =>
  Array.from(items, item => Number(item.id))
    .sort((a,b) => a-b);

function createEngine() {
  const window = {
    KGPersonalPreferences: {
      getOptions: () =>
        structuredClone(availableOptions)
    }
  };

  vm.runInNewContext(
    fs.readFileSync(enginePath, "utf8"),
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

function createStorage(snapshot = {}) {
  const values = new Map(
    Object.entries(snapshot)
  );

  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key,value) =>
      values.set(key,String(value)),
    snapshot: () =>
      Object.fromEntries(values)
  };
}

function movie(id,country = null,genre = 37) {
  return {
    id,
    title: `Film ${id}`,
    genre_ids: [genre],
    release_date: "1965-01-01",
    vote_average: 8,
    vote_count: 1000,
    popularity: 50,
    adult: false,
    ...(country ? {
      production_countries: [
        {iso_3166_1:country}
      ]
    } : {})
  };
}

function entry(type = "movie") {
  return {
    version: 2,
    type,
    key,
    savedAt: now,
    items: [],
    partialItems: [],
    exactPendingItems: [],
    partialPendingItems: [],
    exactPagination: null,
    partialPagination: null
  };
}

const common = {
  availableOptions,
  today: "2026-12-03",
  matchMode: "exact",
  pagination: true,
  trackPending: true,
  diversity: false
};

let passed = 0;

function check(label,fn) {
  fn();
  passed++;
  console.log("PASS:",label);
}

function exactComplete(value) {
  return value.exactPagination?.exhausted === true &&
    value.exactPagination.failed === 0 &&
    value.exactPendingItems.length === 0;
}

async function main() {
  let engine = createEngine();
  let store = createStorage();

  let discoveryCalls = 0;
  let metadataCalls = 0;
  let metadataFailure = true;

  const request = async (endpoint,params) => {
    discoveryCalls++;
    assert.equal(endpoint,"discover/movie");

    return {
      page:params.page,
      total_pages:1,
      results:[
        movie(101,"IT"),
        movie(102),
        movie(103,"US")
      ]
    };
  };

  const loadCountries = async id => {
    metadataCalls++;
    assert.equal(Number(id),102);

    if (metadataFailure) {
      throw new Error("Temporary metadata failure");
    }

    return ["IT"];
  };

  console.log("=== EXACT SEARCH BEFORE RESTART ===");

  const first = await engine.getRecommendations(
    preferences,"movie",{
      ...common,
      request,
      loadCountries
    }
  );

  check("Exact known film returned",()=>{
    assert.deepEqual(ids(first.items),[101]);
  });

  check("Unknown country candidate retained",()=>{
    assert.deepEqual(ids(first.pendingItems),[102]);
  });

  check("Discovery exhausted but metadata incomplete",()=>{
    assert.equal(first.pagination.exhausted,true);
    assert.equal(first.status,"partial");
  });

  let state = {
    ...entry(),
    items:plain(first.items),
    exactPendingItems:plain(first.pendingItems),
    exactPagination:plain(first.pagination)
  };

  check("Partial search remains blocked",()=>{
    assert.equal(exactComplete(state),false);

    const premature = {
      ...state,
      partialPagination:state.exactPagination
    };

    assert.equal(
      cache.validate(premature,"movie",key,now),
      false
    );
  });

  check("Actual loader result accepted by cache",()=>{
    assert.equal(
      cache.validate(state,"movie",key,now),
      true
    );
  });

  check("Cards queue and cursor persisted",()=>{
    assert.equal(
      cache.write(store,"movie",key,state,now),
      true
    );
  });

  console.log("=== SIMULATED APPLICATION RESTART ===");

  const savedStorage = plain(store.snapshot());

  store = createStorage(savedStorage);
  engine = createEngine();

  state = cache.read(store,"movie",key,now);

  check("Actual cached state restored",()=>{
    assert.ok(state);
    assert.deepEqual(ids(state.items),[101]);
  });

  check("Unresolved candidate survives restart",()=>{
    assert.deepEqual(
      ids(state.exactPendingItems),[102]
    );
  });

  check("Exhausted discovery cursor survives restart",()=>{
    assert.equal(
      state.exactPagination.exhausted,true
    );
  });

  check("Changed preferences reject saved state",()=>{
    assert.equal(
      cache.read(store,"movie","changed",now),
      null
    );
  });

  metadataFailure = false;

  const retry = await engine.getRecommendations(
    preferences,"movie",{
      ...common,
      request,
      loadCountries,
      pageState:state.exactPagination.state,
      pendingItems:state.exactPendingItems
    }
  );

  check("Restart does not repeat discovery",()=>{
    assert.equal(discoveryCalls,1);
  });

  check("Missing country retried exactly once",()=>{
    assert.equal(metadataCalls,2);
  });

  check("Lost Italian western recovered",()=>{
    assert.deepEqual(ids(retry.items),[102]);
  });

  state = {
    ...state,
    items:[...state.items,...plain(retry.items)],
    exactPendingItems:plain(retry.pendingItems),
    exactPagination:plain(retry.pagination)
  };

  check("Both exact films retained",()=>{
    assert.deepEqual(ids(state.items),[101,102]);
  });

  check("Exact search now complete",()=>{
    assert.equal(exactComplete(state),true);
  });

  check("Recovered state saved successfully",()=>{
    assert.equal(
      cache.write(store,"movie",key,state,now),
      true
    );
  });

  console.log("=== LAZY PARTIAL SEARCH ===");

  let partialCalls = 0;
  let partialMetadataCalls = 0;
  let partialFailure = true;

  const partialRequest = async (endpoint,params) => {
    partialCalls++;

    return {
      page:params.page,
      total_pages:1,
      results:[
        movie(101,"IT"),
        movie(103,"US"),
        movie(104,"IT",18),
        movie(105)
      ]
    };
  };

  const partialMetadata = async id => {
    partialMetadataCalls++;
    assert.equal(Number(id),105);

    if (partialFailure) {
      throw new Error("Partial metadata failure");
    }

    return ["US"];
  };

  check("No partial request before explicit start",()=>{
    assert.equal(partialCalls,0);
    assert.equal(state.partialPagination,null);
  });

  const partial = await engine.getRecommendations(
    preferences,"movie",{
      ...common,
      matchMode:"partial",
      request:partialRequest,
      loadCountries:partialMetadata
    }
  );

  check("Partial search excludes exact matches",()=>{
    assert.deepEqual(ids(partial.items),[103,104]);
  });

  check("Partial queue retains unresolved film",()=>{
    assert.deepEqual(ids(partial.pendingItems),[105]);
  });

  state = {
    ...state,
    partialItems:plain(partial.items),
    partialPendingItems:plain(partial.pendingItems),
    partialPagination:plain(partial.pagination)
  };

  check("Exact and partial states persist together",()=>{
    assert.equal(
      cache.write(store,"movie",key,state,now),
      true
    );
  });

  store = createStorage(plain(store.snapshot()));
  engine = createEngine();

  state = cache.read(store,"movie",key,now);

  check("Second restart restores both groups",()=>{
    assert.deepEqual(ids(state.items),[101,102]);
    assert.deepEqual(ids(state.partialItems),[103,104]);
    assert.deepEqual(
      ids(state.partialPendingItems),[105]
    );
  });

  const partialCallsBefore = partialCalls;
  const partialMetadataBefore = partialMetadataCalls;

  partialFailure = false;

  const partialRetry =
    await engine.getRecommendations(
      preferences,"movie",{
        ...common,
        matchMode:"partial",
        request:partialRequest,
        loadCountries:partialMetadata,
        pageState:state.partialPagination.state,
        pendingItems:state.partialPendingItems
      }
    );

  check("Partial recovery avoids discovery replay",()=>{
    assert.equal(partialCalls,partialCallsBefore);
    assert.equal(
      partialMetadataCalls,
      partialMetadataBefore+1
    );
  });

  check("Partial candidate recovered",()=>{
    assert.deepEqual(ids(partialRetry.items),[105]);
  });

  state = {
    ...state,
    partialItems:[
      ...state.partialItems,
      ...plain(partialRetry.items)
    ],
    partialPendingItems:plain(
      partialRetry.pendingItems
    ),
    partialPagination:plain(
      partialRetry.pagination
    )
  };

  check("Both searches complete without duplicates",()=>{
    assert.equal(exactComplete(state),true);
    assert.equal(
      state.partialPagination.exhausted,true
    );
    assert.equal(state.partialPendingItems.length,0);

    const all = ids([
      ...state.items,...state.partialItems
    ]);

    assert.deepEqual(all,[101,102,103,104,105]);
    assert.equal(new Set(all).size,all.length);
  });

  check("Final movie state persisted",()=>{
    assert.equal(
      cache.write(store,"movie",key,state,now),
      true
    );
  });

  console.log("=== TV INDEPENDENCE ===");

  const tv = await engine.getRecommendations(
    preferences,"tv",{
      ...common,
      request:async(endpoint,params)=>({
        page:params.page,
        total_pages:1,
        results:[
          {
            id:201,
            name:"Italian western series",
            genre_ids:[37],
            origin_country:["IT"],
            first_air_date:"1965-01-01",
            vote_average:8,
            vote_count:1000,
            popularity:50,
            adult:false
          }
        ]
      }),
      loadCountries:async()=>{
        throw new Error("Unexpected TV metadata");
      }
    }
  );

  const tvState = {
    ...entry("tv"),
    items:plain(tv.items),
    exactPendingItems:plain(tv.pendingItems),
    exactPagination:plain(tv.pagination)
  };

  check("Actual TV result accepted by cache",()=>{
    assert.deepEqual(ids(tv.items),[201]);
    assert.equal(
      cache.write(store,"tv",key,tvState,now),
      true
    );
  });

  check("TV write does not affect movie state",()=>{
    assert.deepEqual(
      cache.read(store,"movie",key,now),
      state
    );
  });

  check("TV state restored independently",()=>{
    assert.deepEqual(
      cache.read(store,"tv",key,now),
      tvState
    );
  });

  console.log("=== STORAGE FAILURE CONTROL ===");

  check("Failed write preserves complete movie state",()=>{
    const before = plain(store.snapshot());

    const broken = {
      getItem: name=>store.getItem(name),
      setItem(){
        throw new Error("Quota exceeded");
      }
    };

    assert.equal(
      cache.write(broken,"movie",key,state,now),
      false
    );

    assert.deepEqual(store.snapshot(),before);
  });

  console.log("CHECKS_PASSED:",passed);
  console.log("CHECKS_FAILED: 0");
  console.log("RESULT: CACHE_LOADER_RESTART_PASS");
}

main().catch(error=>{
  console.error("FAIL:",error);
  process.exitCode=1;
});
