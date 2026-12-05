"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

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
  let metadataFailure = true;
  const metadataRequests = [];

  const requests = [];
  const warnings = [];
  const listeners = new Map();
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

    KGViewingPreferences: {
      get: () => false
    },

    KGSeries: {
      active: true,
      isSeriesId: id => id >= OFFSET,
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
        shown.movie = structuredClone(items);
      },
      showSeries(items) {
        shown.tv = structuredClone(items);
      },
      hideMovie() {
        shown.movie = [];
      },
      hideSeries() {
        shown.tv = [];
      }
    },

    KGHomeMetadata: {
      loadCountries: async id => {
        metadataRequests.push(Number(id));

        if (metadataFailure) {
          throw new Error("Injected metadata failure");
        }

        return ["IT"];
      },
      getFranchise: () => null
    },

    movieCatalog: {
      allows: () => true
    },

    KGIsFilmWatched: () => false,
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

      if (type === "movie") {
        const exact = Boolean(
          params.with_genres &&
          params.with_origin_country
        );

        const unknown = fixture(106, "IT", type);

        delete unknown.production_countries;
        delete unknown.origin_country;

        return {
          page: Number(params.page || 1),
          total_pages: 1,
          results: exact
            ? [
                fixture(101, "IT", type),
                unknown,
                fixture(102, "US", type)
              ]
            : [
                fixture(101, "IT", type),
                fixture(102, "US", type)
              ]
        };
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

  vm.runInContext(engineSource, context);
  vm.runInContext(controllerSource, context);

  return {
    api: context.KGHomeRecommendationsController,
    requests,
    warnings,
    shown,
    storage,
    metadataRequests,

    failMetadata(value) {
      metadataFailure = value;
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


async function main() {
  const key = "kgHomePersonalMovieCache";
  const ids = items => items.map(item => item.id);

  const first = createRuntime();
  first.enable();

  console.log("=== INITIAL EXACT SEARCH ===");

  await first.api.refresh(true);

  let saved = JSON.parse(first.storage.get(key));

  equal(
    "Known Italian western displayed",
    ids(first.shown.movie), [101]
  );

  equal(
    "Unresolved film stored in exact queue",
    ids(saved.exactPendingItems), [106]
  );

  check(
    "Discovery cursor exhausted",
    saved.exactPagination.exhausted === true
  );

  equal(
    "Metadata requested exactly once",
    first.metadataRequests, [106]
  );

  equal(
    "Incomplete result marked partial",
    saved.status, "partial"
  );

  const before = first.requests.length;

  await first.api.continueSearch("partial");

  equal(
    "Pending metadata blocks partial search",
    first.requests.length, before
  );

  equal(
    "No partial cursor created",
    JSON.parse(first.storage.get(key))
      .partialPagination,
    null
  );

  console.log("=== APPLICATION RESTART ===");

  const restarted = createRuntime(
    new Map(first.storage)
  );

  restarted.enable();

  const restored = await restarted.api.refresh();

  check(
    "Restart restores cached state",
    restored?.source === "cache"
  );

  equal(
    "Restart restores exact cards",
    ids(restarted.shown.movie), [101]
  );

  equal(
    "Restart does not repeat discovery",
    restarted.requests.length, 0
  );

  equal(
    "Restart preserves pending metadata",
    ids(JSON.parse(restarted.storage.get(key))
      .exactPendingItems),
    [106]
  );

  console.log("=== FAILED METADATA RETRY ===");

  await restarted.api.continueSearch("exact");

  saved = JSON.parse(restarted.storage.get(key));

  equal(
    "Repeated failure retains unresolved candidate",
    ids(saved.exactPendingItems), [106]
  );

  equal(
    "Repeated failure preserves existing cards",
    ids(saved.items), [101]
  );

  equal(
    "Metadata retry does not repeat discovery",
    restarted.requests.length, 0
  );

  equal(
    "Only unresolved film retried",
    restarted.metadataRequests, [106]
  );

  console.log("=== SUCCESSFUL METADATA RECOVERY ===");

  restarted.failMetadata(false);

  await restarted.api.continueSearch("exact");

  saved = JSON.parse(restarted.storage.get(key));

  equal(
    "Lost Italian western recovered",
    ids(saved.items), [101,106]
  );

  equal(
    "Recovered film visible",
    ids(restarted.shown.movie), [101,106]
  );

  equal(
    "Exact metadata queue cleared",
    saved.exactPendingItems, []
  );

  equal(
    "Successful recovery avoids discovery replay",
    restarted.requests.length, 0
  );

  equal(
    "Metadata retry sequence correct",
    restarted.metadataRequests, [106,106]
  );

  check(
    "Exact cursor remains exhausted",
    saved.exactPagination.exhausted &&
    saved.exactPagination.failed === 0
  );

  equal(
    "Recovered search marked ready",
    saved.status, "ready"
  );

  equal(
    "Partial search still not started automatically",
    saved.partialPagination, null
  );

  console.log("=== EXPLICIT PARTIAL SEARCH ===");

  await restarted.api.continueSearch("partial");

  saved = JSON.parse(restarted.storage.get(key));

  check(
    "Explicit partial search starts discovery",
    restarted.requests.length > 0
  );

  equal(
    "American western stored only as partial",
    ids(saved.partialItems), [102]
  );

  equal(
    "Exact recommendations preserved",
    ids(saved.items), [101,106]
  );

  equal(
    "Exact cards precede partial cards",
    ids(restarted.shown.movie), [101,106,102]
  );

  equal(
    "Combined cards contain no duplicates",
    new Set(ids(restarted.shown.movie)).size,
    3
  );

  console.log("=== SECOND RESTART ===");

  const finalRuntime = createRuntime(
    new Map(restarted.storage)
  );

  finalRuntime.enable();

  await finalRuntime.api.refresh();

  equal(
    "Both groups restored after second restart",
    ids(finalRuntime.shown.movie), [101,106,102]
  );

  equal(
    "Completed search restores without discovery",
    finalRuntime.requests.length, 0
  );

  await finalRuntime.api.continueSearch("exact");
  await finalRuntime.api.continueSearch("partial");

  equal(
    "Completed searches cannot restart accidentally",
    finalRuntime.requests.length, 0
  );

  equal(
    "Completed queue requires no metadata requests",
    finalRuntime.metadataRequests, []
  );

  console.log("CHECKS_PASSED:", checks);
  console.log("CHECKS_FAILED: 0");
  console.log("RESULT: FULL_CONTROLLER_QUEUE_PASS");
}

main().catch(error => {
  console.error("CHECKS_PASSED:", checks);
  console.error("CHECKS_FAILED: 1");
  console.error(error);
  process.exitCode = 1;
});
