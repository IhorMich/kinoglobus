"use strict";

const assert = require("node:assert/strict");
const cache = require("./helpers/recommendation-cache-loader.cjs");

const now = 1800000000000;
let passed = 0;

function check(label, fn) {
  fn();
  passed++;
  console.log("PASS:", label);
}

function memoryStorage() {
  const data = new Map();

  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, String(value));
    }
  };
}

function pagination(type, exhausted = false) {
  const endpoint = `discover/${type}`;
  const params = {
    with_genres: "37",
    page: 1
  };

  return {
    state: [{
      key: JSON.stringify([
        endpoint,
        [["with_genres", "37"]]
      ]),
      endpoint,
      params,
      nextPage: exhausted ? 3 : 2,
      totalPages: 3,
      exhausted,
      error: null
    }],
    hasMore: !exhausted,
    exhausted,
    failed: 0
  };
}

function fixture(type) {
  return {
    version: 2,
    key: "italian-western",
    type,
    savedAt: now,
    items: [{id: 101}, {id: 106}],
    partialItems: [],
    exactPendingItems: [],
    partialPendingItems: [],
    exactPagination: pagination(type),
    partialPagination: null
  };
}

for (const type of ["movie", "tv"]) {
  console.log("=== MEDIA:", type, "===");

  const storage = memoryStorage();
  const key = "italian-western";
  const base = fixture(type);
  const slot = cache.cacheKey(type);

  const valid = value =>
    cache.validate(value, type, key, now);

  const read = () =>
    cache.read(storage, type, key, now);

  const write = value =>
    cache.write(storage, type, key, value, now);

  function reject(label, mutate) {
    check(label, () => {
      const candidate = structuredClone(base);
      mutate(candidate);

      const before = storage.getItem(slot);

      assert.equal(valid(candidate), false);
      assert.equal(write(candidate), false);
      assert.equal(storage.getItem(slot), before);
    });
  }

  check("Empty storage", () => {
    assert.equal(read(), null);
  });

  check("Valid exact cache", () => {
    assert.equal(valid(base), true);
  });

  check("Save exact cache", () => {
    assert.equal(write(base), true);
  });

  check("Complete round trip", () => {
    assert.deepEqual(read(), base);
  });

  check("Partial search not started", () => {
    assert.equal(read().partialPagination, null);
  });

  check("Read returns independent copy", () => {
    const copy = read();
    copy.items.push({id: 999});
    assert.deepEqual(read(), base);
  });

  check("Preference change rejects old cache", () => {
    assert.equal(
      cache.read(storage, type, "new-key", now),
      null
    );
  });

  check("Cache valid before TTL boundary", () => {
    assert.deepEqual(
      cache.read(
        storage, type, key,
        now + cache.TTL - 1
      ),
      base
    );
  });

  check("Cache expires at TTL boundary", () => {
    assert.equal(
      cache.read(
        storage, type, key,
        now + cache.TTL
      ),
      null
    );
  });

  reject("Reject version 1", v => {
    v.version = 1;
  });

  reject("Reject unknown version", v => {
    v.version = 3;
  });

  reject("Reject wrong media", v => {
    v.type = type === "movie" ? "tv" : "movie";
  });

  reject("Reject wrong preferences", v => {
    v.key = "other";
  });

  reject("Reject future timestamp", v => {
    v.savedAt = now + 1;
  });

  reject("Reject invalid timestamp", v => {
    v.savedAt = "invalid";
  });

  reject("Reject duplicate exact identities", v => {
    v.items.push({id: "101"});
  });

  reject("Reject invalid identity", v => {
    v.items.push({id: -1});
  });

  reject("Reject invalid items array", v => {
    v.items = {};
  });

  reject("Reject missing pagination", v => {
    delete v.exactPagination;
  });

  reject("Reject missing exact search state", v => {
    v.exactPagination = null;
  });

  reject("Reject contradictory exhaustion", v => {
    v.exactPagination.exhausted = true;
  });

  reject("Reject contradictory hasMore", v => {
    v.exactPagination.hasMore = false;
  });

  reject("Reject contradictory failure count", v => {
    v.exactPagination.failed = 1;
  });

  reject("Reject page zero", v => {
    v.exactPagination.state[0].nextPage = 0;
  });

  reject("Reject page beyond limit", v => {
    v.exactPagination.state[0].nextPage = 501;
  });

  reject("Reject invalid total pages", v => {
    v.exactPagination.state[0].totalPages = -1;
  });

  reject("Reject wrong query identity", v => {
    v.exactPagination.state[0].key = "invalid";
  });

  reject("Reject duplicate query state", v => {
    v.exactPagination.state.push(
      structuredClone(v.exactPagination.state[0])
    );
  });

  reject("Reject premature partial search", v => {
    v.partialPagination = pagination(type);
  });

  reject("Reject partial items without search", v => {
    v.partialItems = [{id: 102}];
  });

  const complete = structuredClone(base);

  complete.exactPagination = pagination(type, true);
  complete.partialPagination = pagination(type);
  complete.partialItems = [{id: 102}, {id: 104}];

  check("Exact and partial groups saved separately", () => {
    assert.equal(write(complete), true);
    assert.deepEqual(read(), complete);
  });

  check("Reject overlap between groups", () => {
    const candidate = structuredClone(complete);
    candidate.partialItems.push({id: "101"});

    assert.equal(write(candidate), false);
    assert.deepEqual(read(), complete);
  });

  check("Reject duplicates inside partial group", () => {
    const candidate = structuredClone(complete);
    candidate.partialItems.push({id: "102"});

    assert.equal(write(candidate), false);
    assert.deepEqual(read(), complete);
  });

  check("Partial cursor independent of exact cursor", () => {
    const candidate = read();

    candidate.partialPagination.state[0].nextPage = 3;

    assert.equal(
      candidate.exactPagination.state[0].nextPage,
      3
    );

    assert.equal(
      read().partialPagination.state[0].nextPage,
      2
    );
  });

  check("Failed query remains retryable", () => {
    const candidate = structuredClone(base);

    candidate.exactPagination.state[0].error =
      "Network failure";

    candidate.exactPagination.failed = 1;

    assert.equal(write(candidate), true);

    const restored = read();

    assert.equal(restored.exactPagination.hasMore, true);
    assert.equal(restored.exactPagination.exhausted, false);
    assert.equal(
      restored.exactPagination.state[0].nextPage,
      2
    );
  });

  check("Empty exhausted exact search is cacheable", () => {
    const candidate = structuredClone(base);

    candidate.items = [];
    candidate.exactPagination = pagination(type, true);

    assert.equal(write(candidate), true);
    assert.deepEqual(read(), candidate);
  });

  check("No queries is valid exhausted state", () => {
    const candidate = structuredClone(base);

    candidate.items = [];
    candidate.exactPagination = {
      state: [],
      hasMore: false,
      exhausted: true,
      failed: 0
    };

    assert.equal(write(candidate), true);
    assert.deepEqual(read(), candidate);
  });

  check("Corrupted JSON safely ignored", () => {
    storage.setItem(slot, "{broken");

    assert.equal(read(), null);
    assert.equal(storage.getItem(slot), "{broken");
  });

  check("Storage read failure handled", () => {
    const broken = {
      getItem() {
        throw new Error("Storage denied");
      }
    };

    assert.equal(
      cache.read(broken, type, key, now),
      null
    );
  });

  check("Storage write failure handled", () => {
    const broken = {
      setItem() {
        throw new Error("Quota exceeded");
      }
    };

    assert.equal(
      cache.write(broken, type, key, base, now),
      false
    );
  });

  check("Valid network result restores cache", () => {
    assert.equal(write(base), true);
    assert.deepEqual(read(), base);
  });
}

check("Movie and TV storage independence", () => {
  const storage = memoryStorage();

  const movie = fixture("movie");
  const tv = fixture("tv");

  tv.items = [{id: 201}];

  assert.equal(
    cache.write(storage, "movie", movie.key, movie, now),
    true
  );

  assert.equal(
    cache.write(storage, "tv", tv.key, tv, now),
    true
  );

  assert.deepEqual(
    cache.read(storage, "movie", movie.key, now),
    movie
  );

  assert.deepEqual(
    cache.read(storage, "tv", tv.key, now),
    tv
  );
});

console.log("PASS_COUNT:", passed);
console.log("FAIL_COUNT: 0");
console.log("RESULT: CACHE_V2_FOUNDATION_PASS");
