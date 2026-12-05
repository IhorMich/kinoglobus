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
  let storageFailure = false;
  let clock = Date.parse("2026-12-03T10:00:00Z");

  class RuntimeDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [clock]));
    }
    static now() {
      return clock;
    }
  }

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
    Date: RuntimeDate,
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
        if (storageFailure) {
          throw new Error("Injected storage failure");
        }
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
      loadCountries: async () => ["IT"],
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
        params: structuredClone(params),
        signal: options?.signal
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

  vm.runInContext(engineSource, context);
  vm.runInContext(controllerSource, context);

  return {
    api: context.KGHomeRecommendationsController,
    requests,
    warnings,
    shown,
    storage,

    enable() {
      preferences.enabled = true;
    },

    setCountries(countries) {
      preferences.countries = [...countries];
    },

    setDate(value) {
      clock = Date.parse(value);
    },

    failStorage(value) {
      storageFailure = value;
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

async function acceptedMain() {
  const r = createRuntime();

  check("Full engine and controller initialized", r.api);

  check(
    "Movie public API available",
    typeof r.api.continueSearch === "function"
  );

  check(
    "TV public API available",
    typeof r.api.series.continueSearch === "function"
  );

  check(
    "Public API remains immutable",
    Object.isFrozen(r.api) &&
    Object.isFrozen(r.api.series)
  );

  equal(
    "Inactive startup makes no requests",
    r.requests.length, 0
  );

  r.enable();

  for (const type of ["movie", "tv"]) {
    const api = type === "tv"
      ? r.api.series
      : r.api;

    const key = type === "tv"
      ? "kgHomePersonalTvCache"
      : "kgHomePersonalMovieCache";

    const offset = type === "tv" ? OFFSET : 0;
    const ids = items => items.map(item => item.id);
    const read = () => JSON.parse(r.storage.get(key));

    let result = await api.refresh(true);

    equal(
      `${type}: Initial exact cards`,
      ids(result.items), [101 + offset]
    );

    equal(
      `${type}: Exact display`,
      ids(r.shown[type]), [101 + offset]
    );

    check(
      `${type}: Initial cache saved`,
      r.storage.has(key)
    );

    check(
      `${type}: Next page available`,
      read().exactPagination.hasMore
    );

    const before = r.requests.length;

    await api.continueSearch("partial");

    equal(
      `${type}: Premature partial request blocked`,
      r.requests.length, before
    );

    const raw = r.storage.get(key);
    r.fail(true);

    result = await api.continueSearch("exact");

    check(
      `${type}: Network fallback`,
      result?.fallback === true &&
      result.source === "cache"
    );

    equal(
      `${type}: Failed request preserves cache bytes`,
      r.storage.get(key), raw
    );

    r.fail(false);

    const release = r.hold();
    const count = r.requests.length;

    const first = api.continueSearch("exact");
    const second = api.continueSearch("exact");

    release();

    await Promise.all([first, second]);

    equal(
      `${type}: Concurrent continuation deduplicated`,
      r.requests.length - count, 1
    );

    equal(
      `${type}: Exact cards accumulated`,
      ids(read().items),
      [101 + offset, 106 + offset]
    );

    check(
      `${type}: Exact search exhausted`,
      read().exactPagination.exhausted
    );

    equal(
      `${type}: No premature partial cards`,
      read().partialItems, []
    );

    await api.continueSearch("partial");

    equal(
      `${type}: Partial cards separate`,
      ids(read().partialItems),
      [102 + offset]
    );

    equal(
      `${type}: Exact cards retained`,
      ids(read().items),
      [101 + offset, 106 + offset]
    );

    equal(
      `${type}: Combined display`,
      ids(r.shown[type]),
      [101 + offset, 106 + offset, 102 + offset]
    );

    const completed = r.requests.length;

    await api.continueSearch("exact");
    await api.continueSearch("partial");

    equal(
      `${type}: Completed search stops requests`,
      r.requests.length, completed
    );
  }

  check(
    "Independent movie and TV caches",
    r.storage.has("kgHomePersonalMovieCache") &&
    r.storage.has("kgHomePersonalTvCache")
  );

  const restarted = createRuntime(r.storage);
  restarted.enable();

  for (const type of ["movie", "tv"]) {
    const api = type === "tv"
      ? restarted.api.series
      : restarted.api;

    const result = await api.refresh();

    check(
      `${type}: Restart restores cache`,
      result?.source === "cache"
    );

    equal(
      `${type}: Restart restores all cards`,
      result.items.map(item => item.id),
      r.shown[type].map(item => item.id)
    );
  }

  equal(
    "Restart requires no network requests",
    restarted.requests.length, 0
  );

  restarted.disable();

  await restarted.api.refresh();
  await restarted.api.series.refresh();

  equal(
    "Disabled personalization hides movies",
    restarted.shown.movie, []
  );

  equal(
    "Disabled personalization hides TV",
    restarted.shown.tv, []
  );

  equal(
    "No runtime warnings",
    [...r.warnings, ...restarted.warnings], []
  );

  console.log("CHECKS_PASSED:", checks);
  console.log("CHECKS_FAILED: 0");
  console.log("RESULT: FULL_CONTROLLER_RUNTIME_PASS");
}

async function lifecycleMain() {
  for (const type of ["movie", "tv"]) {
    console.log("=== LIFECYCLE:", type, "===");

    const r = createRuntime();
    const api = type === "tv"
      ? r.api.series
      : r.api;

    const key = type === "tv"
      ? "kgHomePersonalTvCache"
      : "kgHomePersonalMovieCache";

    const offset = type === "tv" ? OFFSET : 0;
    const ids = items => items.map(item => item.id);
    const read = () => JSON.parse(r.storage.get(key));

    r.enable();

    await api.refresh(true);

    equal(
      `${type}: Initial exact baseline`,
      ids(read().items), [101 + offset]
    );

    const original = r.storage.get(key);
    const release = r.hold();
    const obsolete = api.continueSearch("exact");
    const oldRequest = r.requests.at(-1);

    check(
      `${type}: Continuation request actually started`,
      oldRequest.params.page === 2 &&
      oldRequest.signal &&
      !oldRequest.signal.aborted
    );

    r.disable();
    await api.refresh();

    check(
      `${type}: Disable aborts pending request`,
      oldRequest.signal.aborted
    );

    release();
    await obsolete;

    equal(
      `${type}: Obsolete result cannot restore display`,
      r.shown[type], []
    );

    equal(
      `${type}: Obsolete result cannot overwrite cache`,
      r.storage.get(key), original
    );

    r.enable();

    await api.refresh();

    equal(
      `${type}: Re-enable restores accepted cache`,
      ids(r.shown[type]), [101 + offset]
    );

    const releaseChange = r.hold();
    const stale = api.continueSearch("exact");
    const staleRequest = r.requests.at(-1);

    r.setCountries(["US"]);

    const replacement = api.refresh(true);

    check(
      `${type}: Preference change aborts old request`,
      staleRequest.signal.aborted
    );

    releaseChange();
    await Promise.all([stale, replacement]);

    equal(
      `${type}: Changed preferences exclude Italy`,
      ids(read().items), [102 + offset]
    );

    equal(
      `${type}: Display belongs to new preferences`,
      ids(r.shown[type]), [102 + offset]
    );

    equal(
      `${type}: Cache context uses new country`,
      JSON.parse(read().key).countries, ["US"]
    );

    const beforeDate = r.requests.length;

    r.setDate("2026-12-04T10:00:00Z");

    await api.refresh();

    check(
      `${type}: New date starts a new search`,
      r.requests.length > beforeDate
    );

    equal(
      `${type}: New date starts from page one`,
      r.requests.at(-1).params.page, 1
    );

    equal(
      `${type}: Cache uses current search date`,
      JSON.parse(read().key).today, "2026-12-04"
    );

    r.setCountries(["IT"]);
    await api.refresh(true);

    const beforeStorageFailure = r.storage.get(key);

    r.failStorage(true);

    await api.continueSearch("exact");

    equal(
      `${type}: Failed storage write preserves disk cache`,
      r.storage.get(key), beforeStorageFailure
    );

    equal(
      `${type}: New cards survive in memory`,
      ids(r.shown[type]),
      [101 + offset, 106 + offset]
    );

    const beforeMemory = r.requests.length;

    await api.redisplay();

    equal(
      `${type}: Redisplay preserves memory state`,
      ids(r.shown[type]),
      [101 + offset, 106 + offset]
    );

    equal(
      `${type}: Redisplay makes no network requests`,
      r.requests.length, beforeMemory
    );

    r.failStorage(false);

    await api.continueSearch("partial");

    equal(
      `${type}: Storage recovery persists exact cards`,
      ids(read().items),
      [101 + offset, 106 + offset]
    );

    equal(
      `${type}: Storage recovery persists partial cards`,
      ids(read().partialItems),
      [102 + offset]
    );

    equal(
      `${type}: No runtime warnings`,
      r.warnings, []
    );
  }

  console.log("CHECKS_PASSED:", checks);
  console.log("CHECKS_FAILED: 0");
  console.log("RESULT: CONTROLLER_LIFECYCLE_PASS");
}

async function main() {
  await acceptedMain();

  assert.equal(checks, 44);
  console.log("PASS All 44 accepted checks preserved");

  checks = 0;
  await lifecycleMain();
}

main().catch(error => {
  console.error("CHECKS_PASSED:", checks);
  console.error("CHECKS_FAILED: 1");
  console.error(error);
  process.exitCode = 1;
});
