"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const project = path.join(__dirname, "..");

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

function load(name) {
  const window = {
    KGPersonalPreferences: {
      getOptions: () =>
        structuredClone(availableOptions)
    }
  };

  vm.runInNewContext(
    fs.readFileSync(
      name === "original"
        ? path.join(
            __dirname,
            "fixtures",
            "recommendations",
            "engine-before-queue.js"
          )
        : path.join(
            project,
            "personal-recommendations.js"
          ),
      "utf8"
    ),
    {
      window,
      console,
      structuredClone,
      AbortController,
      DOMException
    }
  );

  return window.KGPersonalRecommendations.enrichCountries;
}

const original = load("original");
const candidate = load("candidate");

const preferences = {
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
  const item = {
    id,
    title: `Western ${id}`,
    genre_ids: [37],
    release_date: "1965-01-01",
    vote_average: 8,
    vote_count: 1000,
    popularity: 50,
    adult: false
  };

  if (country) {
    item.production_countries = [
      {iso_3166_1: country}
    ];
  }

  return item;
}

let passed = 0;

function check(label, fn) {
  fn();
  passed++;
  console.log("PASS:", label);
}

function run(items, loader, extra = {}) {
  return candidate(
    items,
    preferences,
    "movie",
    {
      availableOptions,
      trackPending: true,
      loadCountries: loader,
      ...extra
    }
  );
}

async function main() {
  console.log("=== LEGACY COMPATIBILITY ===");

  const input = [
    movie(101,"IT"),
    movie(102),
    movie(103,"US")
  ];

  const baseline = JSON.stringify(input);

  const legacyOptions = {
    availableOptions,
    loadCountries: async () => ["IT"]
  };

  const old = await original(
    input, preferences, "movie", legacyOptions
  );

  const unchanged = await candidate(
    input, preferences, "movie", legacyOptions
  );

  check("Legacy success result unchanged", () => {
    assert.deepEqual(
      plain(unchanged),
      plain(old)
    );
  });

  const failureOptions = {
    availableOptions,
    loadCountries: async () => {
      throw new Error("Controlled failure");
    }
  };

  const oldFailure = await original(
    input, preferences, "movie", failureOptions
  );

  const newFailure = await candidate(
    input, preferences, "movie", failureOptions
  );

  check("Legacy failure result unchanged", () => {
    assert.deepEqual(
      plain(newFailure),
      plain(oldFailure)
    );
  });

  console.log("=== FAILED METADATA QUEUE ===");

  let calls = 0;

  const first = await run(input, async id => {
    calls++;
    assert.equal(Number(id), 102);
    throw new Error("Temporary failure");
  });

  check("Known candidates preserved", () => {
    assert.deepEqual(ids(first.items), [101,103]);
  });

  check("Failed candidate retained separately", () => {
    assert.deepEqual(ids(first.pendingItems), [102]);
  });

  check("Failed candidate not in processed items", () => {
    assert.equal(ids(first.items).includes(102), false);
  });

  check("Failure statistics preserved", () => {
    assert.equal(first.failed, 1);
    assert.equal(first.errors.length, 1);
    assert.equal(Number(first.errors[0].id), 102);
  });

  check("Only unknown country requested", () => {
    assert.equal(calls, 1);
  });

  check("Original candidates unchanged", () => {
    assert.equal(JSON.stringify(input), baseline);
  });

  const restored = plain(first.pendingItems);

  check("Queue survives serialization", () => {
    assert.deepEqual(ids(restored), [102]);
  });

  const retry = await run(restored, async id => {
    assert.equal(Number(id), 102);
    return ["IT"];
  });

  check("Failed candidate recovered", () => {
    assert.deepEqual(ids(retry.items), [102]);
  });

  check("Recovered country normalized", () => {
    assert.deepEqual(
      plain(retry.items[0]._homeProductionCountries),
      ["IT"]
    );
  });

  check("Successful retry clears queue", () => {
    assert.equal(retry.pendingItems.length, 0);
  });

  check("Successful retry clears failure", () => {
    assert.equal(retry.failed, 0);
    assert.equal(retry.succeeded, 1);
  });

  console.log("=== REQUEST BUDGET AND CONCURRENCY ===");

  let requested = 0;
  let active = 0;
  let peak = 0;

  async function countryLoader() {
    requested++;
    active++;
    peak = Math.max(peak, active);

    await new Promise(resolve =>
      setImmediate(resolve)
    );

    active--;

    return ["it","IT"];
  }

  const large = Array.from(
    {length: 45},
    (_,i) => movie(1000+i)
  );

  const batch = await run(large, countryLoader);

  check("Request budget exactly 40", () => {
    assert.equal(requested, 40);
    assert.equal(batch.requested, 40);
  });

  check("Concurrency limited to four", () => {
    assert.equal(peak, 4);
  });

  check("Forty processed candidates", () => {
    assert.equal(batch.items.length, 40);
  });

  check("Five deferred candidates retained", () => {
    assert.equal(batch.pendingItems.length, 5);
    assert.equal(batch.remaining, 5);
  });

  check("No candidate lost or duplicated", () => {
    const combined = [
      ...batch.items,
      ...batch.pendingItems
    ];

    assert.deepEqual(ids(combined), ids(large));
    assert.equal(
      new Set(ids(combined)).size, 45
    );
  });

  const next = await run(
    plain(batch.pendingItems),
    countryLoader
  );

  check("Only five deferred candidates requested", () => {
    assert.equal(requested, 45);
    assert.equal(next.requested, 5);
  });

  check("All 45 candidates eventually processed", () => {
    assert.deepEqual(
      ids([...batch.items, ...next.items]),
      ids(large)
    );
  });

  check("Deferred queue fully cleared", () => {
    assert.equal(next.pendingItems.length, 0);
  });

  check("Country codes normalized and deduplicated", () => {
    assert.deepEqual(
      plain(next.items[0]._homeProductionCountries),
      ["IT"]
    );
  });

  console.log("=== MIXED FAILURE AND DEFERRED QUEUE ===");

  const mixed = await run(large, async id => {
    if (Number(id) === 1000) {
      throw new Error("Controlled failure");
    }
    return ["IT"];
  });

  check("Mixed failure recorded", () => {
    assert.equal(mixed.failed, 1);
    assert.equal(mixed.remaining, 5);
  });

  check("Failed and deferred candidates retained", () => {
    assert.equal(mixed.pendingItems.length, 6);
    assert.equal(
      ids(mixed.pendingItems).includes(1000),
      true
    );
  });

  check("Mixed batch retains all identities", () => {
    assert.deepEqual(
      ids([...mixed.items, ...mixed.pendingItems]),
      ids(large)
    );
  });

  const mixedRetry = await run(
    mixed.pendingItems,
    async () => ["IT"]
  );

  check("Mixed queue fully recovered", () => {
    assert.equal(mixedRetry.items.length, 6);
    assert.equal(mixedRetry.pendingItems.length, 0);
  });

  console.log("=== EMPTY AND INVALID METADATA ===");

  const empty = await run(
    [movie(301)],
    async () => []
  );

  check("Successful empty metadata is processed", () => {
    assert.equal(empty.succeeded, 1);
    assert.equal(empty.items.length, 1);
    assert.deepEqual(
      plain(empty.items[0]._homeProductionCountries),
      []
    );
  });

  check("Empty metadata does not remain pending", () => {
    assert.equal(empty.pendingItems.length, 0);
  });

  const invalid = await run(
    [movie(302)],
    async () => null
  );

  check("Invalid metadata is retryable", () => {
    assert.equal(invalid.failed, 1);
    assert.deepEqual(ids(invalid.pendingItems), [302]);
    assert.equal(invalid.items.length, 0);
  });

  console.log("=== INACTIVE AND TV CONTROLS ===");

  let unexpectedCalls = 0;

  const unexpected = async () => {
    unexpectedCalls++;
    throw new Error("Unexpected metadata request");
  };

  const tv = await candidate(
    [{id: 401, origin_country: ["IT"]}],
    preferences,
    "tv",
    {
      availableOptions,
      trackPending: true,
      loadCountries: unexpected
    }
  );

  check("TV does not use movie enrichment", () => {
    assert.deepEqual(ids(tv.items), [401]);
    assert.equal(tv.pendingItems.length, 0);
  });

  const inactive = await candidate(
    [movie(501)],
    {...preferences, enabled: false},
    "movie",
    {
      availableOptions,
      trackPending: true,
      loadCountries: unexpected
    }
  );

  check("Disabled personalization unchanged", () => {
    assert.deepEqual(ids(inactive.items), [501]);
    assert.equal(inactive.pendingItems.length, 0);
  });

  const noCountries = await candidate(
    [movie(502)],
    {...preferences, countries: []},
    "movie",
    {
      availableOptions,
      trackPending: true,
      loadCountries: unexpected
    }
  );

  check("No selected countries requires no enrichment", () => {
    assert.deepEqual(ids(noCountries.items), [502]);
    assert.equal(noCountries.pendingItems.length, 0);
    assert.equal(unexpectedCalls, 0);
  });

  const nothing = await run([], unexpected);

  check("Empty input returns empty queue", () => {
    assert.equal(nothing.items.length, 0);
    assert.equal(nothing.pendingItems.length, 0);
  });

  console.log("=== CANCELLATION ===");

  const controller = new AbortController();
  controller.abort();

  let cancelledCalls = 0;

  await assert.rejects(
    () => run(
      [movie(601)],
      async () => {
        cancelledCalls++;
        return ["IT"];
      },
      {signal: controller.signal}
    ),
    error => error.name === "AbortError"
  );

  check("Cancelled request performs no metadata call", () => {
    assert.equal(cancelledCalls, 0);
  });

  const running = new AbortController();

  await assert.rejects(
    () => run(
      [movie(602)],
      async () => {
        running.abort();
        return ["IT"];
      },
      {signal: running.signal}
    ),
    error => error.name === "AbortError"
  );

  check("Cancellation during enrichment rejects batch", () => {
    assert.equal(running.signal.aborted, true);
  });

  assert.equal(passed, 35);

  console.log("CHECKS_PASSED:", passed);
  console.log("CHECKS_FAILED: 0");
  console.log("RESULT: ENRICHMENT_QUEUE_FOUNDATION_PASS");
}

main().catch(error => {
  console.error("FAIL:", error);
  process.exitCode = 1;
});
