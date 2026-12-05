"use strict";

const assert = require("node:assert/strict");
const cache = require("./helpers/recommendation-cache-loader.cjs");

const now = 1800000000000;
const key = "italian-western";

let passed = 0;

function check(label, fn) {
  fn();
  passed++;
  console.log("PASS:", label);
}

function storage() {
  const values = new Map();

  return {
    writes: 0,
    getItem: key => values.get(key) ?? null,
    setItem(key, value) {
      this.writes++;
      values.set(key, String(value));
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

function fixture(type = "movie") {
  return {
    version: 2,
    type,
    key,
    savedAt: now,
    items: [{id: 101}],
    partialItems: [],
    exactPendingItems: [],
    partialPendingItems: [],
    exactPagination: pagination(type, true),
    partialPagination: null
  };
}

const store = storage();
const slot = cache.cacheKey("movie");

const valid = value =>
  cache.validate(value, "movie", key, now);

const write = value =>
  cache.write(store, "movie", key, value, now);

const read = () =>
  cache.read(store, "movie", key, now);

const base = fixture();

base.exactPendingItems = [
  {
    id: 102,
    title: "Unresolved western",
    genre_ids: [37],
    release_date: "1965-01-01",
    vote_average: 8,
    vote_count: 1000,
    adult: false
  }
];

function reject(label, mutate, source = base) {
  check(label, () => {
    const value = structuredClone(source);
    mutate(value);

    const before = store.getItem(slot);
    const writes = store.writes;

    assert.equal(valid(value), false);
    assert.equal(write(value), false);
    assert.equal(store.getItem(slot), before);
    assert.equal(store.writes, writes);
  });
}

console.log("=== EXACT QUEUE PERSISTENCE ===");

check("Exhausted network with pending queue is valid", () => {
  assert.equal(valid(base), true);
});

check("Cards cursor and queue saved in one write", () => {
  const before = store.writes;

  assert.equal(write(base), true);
  assert.equal(store.writes, before + 1);
});

check("Complete pending candidate restored", () => {
  assert.deepEqual(read(), base);
});

check("Restored queue is independent copy", () => {
  const restored = read();

  restored.exactPendingItems[0].title = "Changed";

  assert.deepEqual(read(), base);
});

check("Reload preserves exhausted cursor and queue", () => {
  const restored = read();

  assert.equal(restored.exactPagination.exhausted, true);
  assert.equal(restored.exactPendingItems.length, 1);
});

check("Preference change rejects queued state", () => {
  assert.equal(
    cache.read(store, "movie", "new-context", now),
    null
  );
});

check("Expired queued state rejected", () => {
  assert.equal(
    cache.read(store, "movie", key, now + cache.TTL),
    null
  );
});

console.log("=== INVALID QUEUE PROTECTION ===");

reject("Missing exact queue rejected", v => {
  delete v.exactPendingItems;
});

reject("Missing partial queue rejected", v => {
  delete v.partialPendingItems;
});

reject("Null queue rejected", v => {
  v.exactPendingItems = null;
});

reject("Invalid queue array rejected", v => {
  v.exactPendingItems = {};
});

reject("Invalid pending identity rejected", v => {
  v.exactPendingItems.push({id: -1});
});

reject("Duplicate pending identity rejected", v => {
  v.exactPendingItems.push({id: "102"});
});

reject("Pending and visible exact overlap rejected", v => {
  v.exactPendingItems.push({id: "101"});
});

reject("Queue without exact cursor rejected", v => {
  v.items = [];
  v.exactPagination = null;
});

reject("Partial queue without cursor rejected", v => {
  v.exactPendingItems = [];
  v.partialPendingItems = [{id: 301}];
});

reject("Partial search blocked by unresolved exact queue", v => {
  v.partialPagination = pagination("movie");
});

reject("Partial search blocked by failed exact request", v => {
  v.exactPendingItems = [];
  v.exactPagination = pagination("movie");
  v.exactPagination.state[0].error = "Network failure";
  v.exactPagination.failed = 1;
  v.partialPagination = pagination("movie");
});

reject("Partial search blocked by unfinished exact pages", v => {
  v.exactPendingItems = [];
  v.exactPagination = pagination("movie");
  v.partialPagination = pagination("movie");
});

console.log("=== QUEUE RECOVERY ===");

const recovered = structuredClone(base);

recovered.items.push({
  ...recovered.exactPendingItems[0],
  _homeProductionCountries: ["IT"]
});

recovered.exactPendingItems = [];

check("Recovered card and cleared queue committed together", () => {
  assert.equal(write(recovered), true);
  assert.deepEqual(read(), recovered);
});

const partial = structuredClone(recovered);

partial.partialPagination = pagination("movie");
partial.partialItems = [{id: 301}];
partial.partialPendingItems = [{id: 302}];

check("Partial search allowed after exact completion", () => {
  assert.equal(write(partial), true);
  assert.deepEqual(read(), partial);
});

check("Exact and partial queues independent", () => {
  const restored = read();

  restored.partialPendingItems.push({id: 303});

  assert.equal(restored.exactPendingItems.length, 0);
  assert.deepEqual(read(), partial);
});

reject("Partial queue duplicates rejected", v => {
  v.partialPendingItems.push({id: "302"});
}, partial);

reject("Partial queue and exact card overlap rejected", v => {
  v.partialPendingItems.push({id: 101});
}, partial);

reject("Partial queue and partial card overlap rejected", v => {
  v.partialPendingItems.push({id: 301});
}, partial);

reject("Exact queue cannot reopen after partial starts", v => {
  v.exactPendingItems.push({id: 999});
}, partial);

const partialRecovered = structuredClone(partial);

partialRecovered.partialItems.push({id: 302});
partialRecovered.partialPendingItems = [];
partialRecovered.partialPagination =
  pagination("movie", true);

check("Partial queue recovery persists correctly", () => {
  assert.equal(write(partialRecovered), true);
  assert.deepEqual(read(), partialRecovered);
});

console.log("=== STORAGE AND MEDIA CONTROLS ===");

check("Failed storage write preserves prior snapshot", () => {
  const before = store.getItem(slot);

  const broken = {
    getItem: name => store.getItem(name),
    setItem() {
      throw new Error("Quota exceeded");
    }
  };

  assert.equal(
    cache.write(broken, "movie", key, base, now),
    false
  );

  assert.equal(store.getItem(slot), before);
});

check("TV cache supports empty queues", () => {
  const tv = fixture("tv");

  assert.equal(
    cache.write(store, "tv", key, tv, now),
    true
  );

  assert.deepEqual(
    cache.read(store, "tv", key, now),
    tv
  );
});

check("TV exact metadata queue rejected", () => {
  const tv = fixture("tv");
  tv.exactPendingItems = [{id: 501}];

  assert.equal(
    cache.validate(tv, "tv", key, now),
    false
  );
});

check("TV partial metadata queue rejected", () => {
  const tv = fixture("tv");
  tv.partialPagination = pagination("tv");
  tv.partialPendingItems = [{id: 502}];

  assert.equal(
    cache.validate(tv, "tv", key, now),
    false
  );
});

check("Movie cache remains independent of TV", () => {
  assert.deepEqual(read(), partialRecovered);
});

check("Old incomplete version 2 cache rejected", () => {
  const old = fixture();

  delete old.exactPendingItems;
  delete old.partialPendingItems;

  assert.equal(valid(old), false);
});

assert.equal(passed, 33);

console.log("CHECKS_PASSED:", passed);
console.log("CHECKS_FAILED: 0");
console.log("RESULT: CACHE_PENDING_QUEUE_PASS");
