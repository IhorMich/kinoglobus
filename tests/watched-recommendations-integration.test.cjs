"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {test} = require("node:test");

const controllerSource =
  fs.readFileSync(require("node:path").join(__dirname, "..", "home-recommendations-controller.js"), "utf8");

const engineSource =
  fs.readFileSync(require("node:path").join(__dirname, "..", "personal-recommendations.js"), "utf8");

const OFFSET = 1000000000000;
let checks = 0;

function check(label, condition) {
  assert.ok(condition, label);
  checks++;
  console.log("PASS:", label);
}

function equal(label, actual, expected) {
  assert.deepEqual(
    JSON.parse(JSON.stringify(actual)),
    JSON.parse(JSON.stringify(expected)),
    label
  );
  checks++;
  console.log("PASS:", label);
}

function createRuntime(storage = new Map()) {
  let preferences = {
    enabled: false,
    genres: [37],
    countries: ["IT"],
    decades: []
  };

  let failure = false;
  let gate = null;

  const requests = [];
  const warnings = [];
  const listeners = new Map();
  const watchedMovies = new Set();
  const watchedSeries = new Set();
  const rendered = {movie:0,tv:0};
  let tvCheckerCalls = 0;

  function dispatch(event) {
    for (const listener of listeners.get(event.type)||[]) {
      listener(event);
    }
  }
  const shown = {movie: [], tv: []};

  const addEventListener = (name, handler) => {
    if (!listeners.has(name)) listeners.set(name, []);
    listeners.get(name).push(handler);
  };

  const fixture = (id, country, type) => ({
    id,
    title: `Film ${id}`,
    name: `Series ${id}`,
    media_type: type,
    original_language: "it",
    genre_ids: [37],
    origin_country: [country],
    production_countries: [{iso_3166_1: country}],
    release_date: "1966-01-01",
    first_air_date: "1966-01-01",
    vote_average: 8,
    vote_count: 500,
    popularity: 50,
    adult: false
  });

  const context = vm.createContext({
    AbortController,
    DOMException,
    structuredClone,
    setTimeout,
    clearTimeout,

    console: {
      info() {},
      log() {},
      warn(...args) {
        warnings.push(args.map(String).join(" "));
      }
    },

    apiKey: "isolated-test-key",
    filmLocale: "ru-RU",

    addEventListener,
    dispatchEvent: dispatch,

    CustomEvent: class {
      constructor(type,options) {
        this.type=type;
        this.detail=options?.detail;
      }
    },

    document: {
      hidden: false,
      addEventListener,
      getElementById(id) {
        if (id === "view-series") {
          return {hidden: false};
        }
        return null;
      }
    },

    localStorage: {
      getItem(key) {
        return storage.has(key)
          ? storage.get(key)
          : null;
      },
      setItem(key, value) {
        storage.set(key, String(value));
      }
    },

    KGPersonalPreferences: {
      get() {
        return structuredClone(preferences);
      },
      getOptions() {
        return {
          genres: [18, 35, 37],
          countries: ["IT", "US", "FR"],
          decades: [1960, 1970, 1980, 2020]
        };
      }
    },

    KGSeries: {
      active: true,
      isSeriesId: id => id >= OFFSET,
      createWatchedChecker() {
        tvCheckerCalls++;
        const snapshot = new Set(watchedSeries);
        return id => snapshot.has(Number(id));
      },
      normalize(item) {
        return {
          ...item,
          id: item.id >= OFFSET
            ? item.id
            : item.id + OFFSET,
          media_type: "tv"
        };
      }
    },

    KGHomeRecommendations: {
      showMovie(items) {
        rendered.movie++;
        shown.movie = structuredClone(items);
      },
      showSeries(items) {
        rendered.tv++;
        shown.tv = structuredClone(items);
      },
      hideMovie() {
        rendered.movie++;
        shown.movie = [];
      },
      hideSeries() {
        rendered.tv++;
        shown.tv = [];
      }
    },

    KGHomeMetadata: {
      loadCountries: async () => ["IT"],
      getFranchise: () => null
    },

    movieCatalog: {
      allows: () => true
    },

    KGIsFilmWatched: id =>
      Number(id)>=OFFSET
        ? watchedSeries.has(Number(id))
        : watchedMovies.has(Number(id)),
    localizeFilmListItem: item => item,

    async requestTmdb(endpoint, params, options) {
      const type = endpoint.endsWith("/tv")
        ? "tv"
        : "movie";

      requests.push({
        endpoint,
        params: structuredClone(params)
      });

      if (gate) await gate;

      if (options?.signal?.aborted) {
        throw new DOMException(
          "Aborted", "AbortError"
        );
      }

      if (failure) {
        throw new Error("Injected network failure");
      }

      const page = Number(params.page || 1);

      const exact = Boolean(
        params.with_genres &&
        params.with_origin_country
      );

      return {
        page,
        total_pages: exact ? 2 : 1,
        results: exact
          ? page === 1
            ? [
                fixture(101, "IT", type),
                fixture(102, "US", type)
              ]
            : [
                fixture(101, "IT", type),
                fixture(106, "IT", type)
              ]
          : [
              fixture(101, "IT", type),
              fixture(102, "US", type)
            ]
      };
    }
  });

  context.window = context;

  vm.runInContext(
    fs.readFileSync(
      require("node:path").join(
        __dirname,"..","viewing-preferences.js"
      ),
      "utf8"
    ),
    context
  );

  vm.runInContext(engineSource, context);
  vm.runInContext(controllerSource, context);

  return {
    api: context.KGHomeRecommendationsController,
    requests,
    warnings,
    shown,
    storage,
    rendered,
    viewing:context.KGViewingPreferences,
    watchedMovies,
    watchedSeries,

    tvCheckerCalls:()=>tvCheckerCalls,

    changeWatched(type,id,value=true) {
      const set=type==="tv"
        ? watchedSeries
        : watchedMovies;

      if(value) set.add(id);
      else set.delete(id);

      dispatch({
        type:"kg:watched-change",
        detail:{mediaType:type,id}
      });
    },

    enable() {
      preferences.enabled = true;
    },

    disable() {
      preferences.enabled = false;
    },

    fail(value) {
      failure = value;
    },

    hold() {
      let release;
      gate = new Promise(resolve => {
        release = resolve;
      });
      return () => {
        gate = null;
        release();
      };
    }
  };
}


const ids=items=>Array.from(items,item=>item.id);

const settle=async()=>{
  await new Promise(resolve=>setImmediate(resolve));
  await new Promise(resolve=>setImmediate(resolve));
};

const movieKey="kgHomePersonalMovieCache";
const tvKey="kgHomePersonalTvCache";

async function ready(type="movie",partial=true){
  const r=createRuntime();

  r.enable();

  const api=type==="tv"?r.api.series:r.api;

  await api.refresh(true);
  await api.continueSearch("exact");

  if(partial){
    await api.continueSearch("partial");
  }

  const offset=type==="tv"?OFFSET:0;

  assert.deepEqual(
    ids(r.shown[type]),
    [101+offset,106+offset,...(partial?[102+offset]:[])]
  );

  return {r,api,offset};
}

for(const type of ["movie","tv"]){

  test(type+": watched exact card excluded by setting",async()=>{
    const {r,offset}=await ready(type);

    const key=type==="tv"?tvKey:movieKey;
    const raw=r.storage.get(key);
    const count=r.requests.length;

    r.changeWatched(type,101+offset);

    await settle();

    equal(
      "Disabled filter preserves watched card",
      ids(r.shown[type]),
      [101+offset,106+offset,102+offset]
    );

    r.viewing.set("recommendations",true);

    await settle();

    equal(
      "Enabled filter hides exact watched card",
      ids(r.shown[type]),
      [106+offset,102+offset]
    );

    equal("Cache preserved",r.storage.get(key),raw);
    equal("No network requests",r.requests.length,count);
    equal("No warnings",r.warnings,[]);
  });

  test(type+": watched partial card excluded",async()=>{
    const {r,offset}=await ready(type);

    r.viewing.set("recommendations",true);

    await settle();

    const count=r.requests.length;
    const key=type==="tv"?tvKey:movieKey;
    const raw=r.storage.get(key);

    r.changeWatched(type,102+offset);

    await settle();

    equal(
      "Watched partial card hidden",
      ids(r.shown[type]),
      [101+offset,106+offset]
    );

    equal("Partial cache preserved",r.storage.get(key),raw);
    equal("No network requests",r.requests.length,count);
  });

  test(type+": watched change immediately updates display",async()=>{
    const {r,offset}=await ready(type);

    r.viewing.set("recommendations",true);

    await settle();

    const count=r.requests.length;

    r.changeWatched(type,106+offset);

    await settle();

    equal(
      "Watched event refreshes cards",
      ids(r.shown[type]),
      [101+offset,102+offset]
    );

    r.changeWatched(type,106+offset,false);

    await settle();

    equal(
      "Removing watched status restores card",
      ids(r.shown[type]),
      [101+offset,106+offset,102+offset]
    );

    equal("No network requests",r.requests.length,count);
  });

  test(type+": disabling restores cached exact and partial",async()=>{
    const {r,offset}=await ready(type);

    const key=type==="tv"?tvKey:movieKey;
    const raw=r.storage.get(key);
    const count=r.requests.length;

    r.changeWatched(type,101+offset);
    r.changeWatched(type,102+offset);

    r.viewing.set("recommendations",true);

    await settle();

    equal(
      "Both watched cards hidden",
      ids(r.shown[type]),
      [106+offset]
    );

    r.viewing.set("recommendations",false);

    await settle();

    equal(
      "Both cached cards restored",
      ids(r.shown[type]),
      [101+offset,106+offset,102+offset]
    );

    equal("Cache bytes unchanged",r.storage.get(key),raw);
    equal("No network requests",r.requests.length,count);
  });

  test(type+": all watched hides completed recommendation pool",async()=>{
    const {r,offset}=await ready(type);

    const key=type==="tv"?tvKey:movieKey;
    const raw=r.storage.get(key);
    const count=r.requests.length;

    for(const id of [101,106,102]){
      r.changeWatched(type,id+offset);
    }

    r.viewing.set("recommendations",true);

    await settle();

    equal("No watched cards displayed",ids(r.shown[type]),[]);
    equal("Completed cache preserved",r.storage.get(key),raw);
    equal("No network requests",r.requests.length,count);

    r.viewing.set("recommendations",false);

    await settle();

    equal(
      "Completed pool restored",
      ids(r.shown[type]),
      [101+offset,106+offset,102+offset]
    );
  });

  test(type+": watched filtering applies to later pages",async()=>{
    const r=createRuntime();
    const offset=type==="tv"?OFFSET:0;
    const api=type==="tv"?r.api.series:r.api;

    r.changeWatched(type,106+offset);
    r.changeWatched(type,102+offset);

    r.viewing.set("recommendations",true);
    r.enable();

    await api.refresh(true);
    await api.continueSearch("exact");
    await api.continueSearch("partial");

    equal(
      "Watched later-page and partial cards hidden",
      ids(r.shown[type]),
      [101+offset]
    );

    const cache=JSON.parse(
      r.storage.get(type==="tv"?tvKey:movieKey)
    );

    equal(
      "Exact cache retains watched candidate",
      ids(cache.items),
      [101+offset,106+offset]
    );

    equal(
      "Partial cache retains watched candidate",
      ids(cache.partialItems),
      [102+offset]
    );
  });

  test(type+": restart respects persisted viewing preference",async()=>{
    const {r,offset}=await ready(type);

    r.viewing.set("recommendations",true);
    r.changeWatched(type,101+offset);

    await settle();

    const restarted=createRuntime(r.storage);

    restarted.changeWatched(type,101+offset);
    restarted.enable();

    const api=type==="tv"
      ?restarted.api.series
      :restarted.api;

    const result=await api.refresh();

    check("Restored from cache",result?.source==="cache");

    equal(
      "Watched card remains hidden after restart",
      ids(restarted.shown[type]),
      [106+offset,102+offset]
    );

    equal("Restart network requests",restarted.requests.length,0);
  });

  test(type+": unrelated viewing settings do not hide cards",async()=>{
    const {r,offset}=await ready(type);

    r.changeWatched(type,101+offset);

    r.viewing.set("collections",true);
    r.viewing.set("roulette",true);

    await settle();

    equal(
      "Recommendation filter remains disabled",
      r.viewing.get("recommendations"),false
    );

    equal(
      "All recommendation cards preserved",
      ids(r.shown[type]),
      [101+offset,106+offset,102+offset]
    );
  });
}

test("Movie and TV watched events remain independent",async()=>{
  const {r}=await ready("movie");

  await r.api.series.refresh(true);
  await r.api.series.continueSearch("exact");
  await r.api.series.continueSearch("partial");

  r.viewing.set("recommendations",true);

  await settle();

  const count=r.requests.length;
  const rawMovie=r.storage.get(movieKey);
  const rawTV=r.storage.get(tvKey);

  const beforeTV=r.rendered.tv;

  r.changeWatched("movie",101);

  await settle();

  equal("Movie watched card hidden",ids(r.shown.movie),[106,102]);

  equal(
    "Series sharing raw ID remains visible",
    ids(r.shown.tv),
    [OFFSET+101,OFFSET+106,OFFSET+102]
  );

  equal("Movie event does not render TV",r.rendered.tv,beforeTV);

  const beforeMovie=r.rendered.movie;

  r.changeWatched("tv",OFFSET+106);

  await settle();

  equal(
    "Watched series hidden",
    ids(r.shown.tv),
    [OFFSET+101,OFFSET+102]
  );

  equal(
    "Movie sharing raw ID remains visible",
    ids(r.shown.movie),
    [106,102]
  );

  equal("TV event does not render movie",r.rendered.movie,beforeMovie);

  check("TV watched checker used",r.tvCheckerCalls()>0);

  equal("Movie cache preserved",r.storage.get(movieKey),rawMovie);
  equal("TV cache preserved",r.storage.get(tvKey),rawTV);
  equal("No network requests",r.requests.length,count);
  equal("No runtime warnings",r.warnings,[]);
});

test("Watched change during pending request remains effective",async()=>{
  const r=createRuntime();

  r.viewing.set("recommendations",true);
  r.enable();

  const release=r.hold();

  let pending;

  try{
    pending=r.api.refresh(true);

    r.changeWatched("movie",101);
  }finally{
    release();
  }

  await pending;
  await settle();

  equal("Watched card not displayed",ids(r.shown.movie),[]);

  const cache=JSON.parse(r.storage.get(movieKey));

  equal("Watched item retained in cache",ids(cache.items),[101]);

  const count=r.requests.length;

  r.viewing.set("recommendations",false);

  await settle();

  equal("Cached card restored",ids(r.shown.movie),[101]);
  equal("No additional network requests",r.requests.length,count);
});
