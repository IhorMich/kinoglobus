const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../rewatch-storage.js"),
  "utf8"
);

const data = new Map();

let failWrite = false;
let checks = 0;

const localStorage = {
  getItem(key) {
    return data.has(key) ? data.get(key) : null;
  },
  setItem(key, value) {
    if (failWrite) throw new Error("Storage unavailable");
    data.set(key, String(value));
  }
};

const window = {
  KGSeries: {
    isSeriesId: id => id >= 1000000000000
  }
};

vm.runInNewContext(source, {
  window,
  localStorage
});

const api = window.KGRewatchStorage;
const plain = value => JSON.parse(JSON.stringify(value));

function check(message, fn) {
  fn();
  checks++;
  console.log("PASS:", message);
}

const first = {
  date: "2025-01-12",
  rating: 4.5,
  text: "First repeat viewing"
};

const second = {
  date: "2026-06-18",
  rating: 5,
  text: "Second repeat viewing"
};

const originalNote = JSON.stringify({
  101: {
    date: "2024-01-01",
    rating: 4,
    text: "Original viewing"
  }
});

data.set("kgCinemaDiaryNotes", originalNote);
data.set("watched", JSON.stringify([{id: 101}]));
data.set("seen", JSON.stringify([101]));
data.set("visited", JSON.stringify({US: 1}));
data.set("kgBookmarks", JSON.stringify([101]));

const originalState = new Map(data);

check("Empty storage returns no sessions", () => {
  assert.deepEqual(plain(api.list(101)), []);
});

check("First repeat session saved", () => {
  assert.equal(api.append(101, "session-1", first), true);
  assert.equal(api.list(101).length, 1);
});

check("Repeat session automatically marked", () => {
  assert.equal(api.list(101)[0].note.rewatch, true);
});

check("Original date rating and note preserved", () => {
  assert.deepEqual(
    plain(api.list(101)[0].note),
    {...first, rewatch: true}
  );
});

check("Second repeat session appended", () => {
  assert.equal(api.append(101, "session-2", second), true);
  assert.equal(api.list(101).length, 2);
});

check("Previous repeat session remains unchanged", () => {
  assert.deepEqual(
    plain(api.list(101)[0].note),
    {...first, rewatch: true}
  );
});

check("Duplicate session rejected", () => {
  assert.equal(api.append(101, "session-2", first), false);
  assert.equal(api.list(101).length, 2);
});

check("Different films remain independent", () => {
  assert.equal(api.append(102, "session-1", second), true);
  assert.equal(api.list(102).length, 1);
  assert.equal(api.list(101).length, 2);
});

check("Multiple sessions on same date allowed", () => {
  assert.equal(api.append(101, "session-3", second), true);
  assert.equal(api.list(101).length, 3);
});

check("Unknown viewing date preserved", () => {
  assert.equal(api.append(101, "session-4", {
    date: "",
    dateUnknown: true,
    timeKnown: false
  }), true);

  const note = api.list(101).at(-1).note;

  assert.equal(note.date, "");
  assert.equal(note.dateUnknown, true);
  assert.equal(note.timeKnown, false);
});

check("Invalid film identifiers rejected", () => {
  for (const id of [0, -1, 1.5, NaN, Infinity, "invalid"]) {
    assert.equal(api.append(id, "invalid", first), false);
  }
});

check("Series identifiers rejected", () => {
  assert.equal(
    api.append(1000000000994, "series", first),
    false
  );
});

check("Invalid session identifiers rejected", () => {
  for (const id of ["", null, {}, "__ invalid"]) {
    assert.equal(api.append(101, id, first), false);
  }
});

check("Invalid note records rejected", () => {
  for (const note of [null, [], "invalid", 123]) {
    assert.equal(api.append(101, "invalid-note", note), false);
  }
});

check("Returned records cannot mutate storage", () => {
  const rows = api.list(101);
  rows[0].note.rating = 1;

  assert.equal(api.list(101)[0].note.rating, 4.5);
});

check("Failed write preserves previous sessions", () => {
  const before = data.get(api.key);

  failWrite = true;

  try {
    assert.throws(() =>
      api.append(101, "failed-session", second)
    );
  } finally {
    failWrite = false;
  }

  assert.equal(data.get(api.key), before);
});

check("Corrupted storage is not silently overwritten", () => {
  const before = data.get(api.key);

  data.set(api.key, "{invalid");

  try {
    assert.throws(() =>
      api.append(101, "corrupted-session", second)
    );

    assert.equal(data.get(api.key), "{invalid");
  } finally {
    data.set(api.key, before);
  }
});

check("Sessions survive module reload", () => {
  const before = plain(api.list(101));

  vm.runInNewContext(source, {
    window,
    localStorage
  });

  assert.deepEqual(
    plain(window.KGRewatchStorage.list(101)),
    before
  );
});

check("Existing diary and watch state remain unchanged", () => {
  for (const [key, value] of originalState) {
    assert.equal(data.get(key), value, key);
  }
});

console.log("REWATCH_STORAGE_CHECKS:", checks);

assert.equal(checks, 19);

console.log("FT01105414: PASS");
