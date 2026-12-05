const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(
  "rewatch-storage.js", "utf8"
);

const data = new Map([
  ["kgCinemaDiaryDrafts", '{"101":{"text":"original draft"}}'],
  ["kgCinemaDiaryNotes", '{"101":{"text":"original note"}}'],
  ["watched", '[{"id":101}]'],
  ["seen", "[101]"],
  ["visited", '{"FR":1}'],
  ["kgBookmarks", "[101,202]"]
]);

const baseline = [...data.entries()];
let failWrite = false;
let checks = 0;

const localStorage = {
  getItem(key) {
    return data.has(key) ? data.get(key) : null;
  },
  setItem(key, value) {
    if (failWrite) {
      throw new Error("Storage unavailable");
    }
    data.set(key, String(value));
  }
};

const window = {
  KGSeries: {
    isSeriesId(id) {
      return id > 1000000000000 &&
        id < 1002147483648;
    }
  }
};

const context = vm.createContext({
  window,
  localStorage
});

vm.runInContext(source, context);

let api = window.KGRewatchStorage;

function check(label, fn) {
  fn();
  checks++;
  console.log("PASS:", label);
}

check("Empty draft storage", () => {
  assert.equal(api.getDraft(101), null);
});

check("Draft saved independently", () => {
  assert.equal(api.saveDraft(101, {
    date: "2026-11-30",
    rating: 4.5,
    text: "Repeat viewing draft"
  }), true);
});

check("Draft fields preserved", () => {
  const draft = api.getDraft(101);
  assert.equal(draft.date, "2026-11-30");
  assert.equal(draft.rating, 4.5);
  assert.equal(draft.text, "Repeat viewing draft");
});

check("Repeat flag enforced", () => {
  assert.equal(api.getDraft(101).rewatch, true);
});

check("Another film has independent draft", () => {
  api.saveDraft(202, {text: "Other film"});
  assert.equal(api.getDraft(202).text, "Other film");
  assert.equal(api.getDraft(101).text, "Repeat viewing draft");
});

check("Draft update does not create session", () => {
  api.saveDraft(101, {text: "Updated draft"});
  assert.equal(api.getDraft(101).text, "Updated draft");
  assert.equal(api.list(101).length, 0);
});

check("Unknown date preserved", () => {
  api.saveDraft(101, {
    date: "",
    dateUnknown: true
  });
  assert.equal(api.getDraft(101).dateUnknown, true);
  assert.equal(api.getDraft(101).date, "");
});

check("Returned draft cannot mutate storage", () => {
  const draft = api.getDraft(101);
  draft.date = "2000-01-01";
  assert.equal(api.getDraft(101).date, "");
});

check("Invalid identifiers rejected", () => {
  for (const id of [0, -1, 1.5, NaN, "invalid"]) {
    assert.equal(api.saveDraft(id, {}), false);
    assert.equal(api.getDraft(id), null);
    assert.equal(api.removeDraft(id), false);
  }
});

check("Series excluded", () => {
  assert.equal(
    api.saveDraft(1000000000001, {}), false
  );
});

check("Invalid draft records rejected", () => {
  for (const value of [null, [], 42, "invalid"]) {
    assert.equal(api.saveDraft(101, value), false);
  }
});

check("Failed draft write preserves data", () => {
  const before = data.get(api.draftKey);
  failWrite = true;

  try {
    assert.throws(() =>
      api.saveDraft(101, {text: "Failed"})
    );
    assert.equal(data.get(api.draftKey), before);
  } finally {
    failWrite = false;
  }
});

check("Failed draft removal preserves data", () => {
  const before = data.get(api.draftKey);
  failWrite = true;

  try {
    assert.throws(() => api.removeDraft(101));
    assert.equal(data.get(api.draftKey), before);
  } finally {
    failWrite = false;
  }
});

check("Corrupted drafts not overwritten", () => {
  const before = data.get(api.draftKey);

  for (const raw of [
    "{invalid",
    "null",
    "[]",
    '{"101":null}',
    '{"101":[]}'
  ]) {
    data.set(api.draftKey, raw);

    assert.throws(() => api.getDraft(101));
    assert.throws(() => api.saveDraft(101, {}));
    assert.throws(() => api.removeDraft(101));

    assert.equal(data.get(api.draftKey), raw);
  }

  data.set(api.draftKey, before);
});

check("Draft survives module reload", () => {
  vm.runInContext(source, context);
  api = window.KGRewatchStorage;
  assert.equal(api.getDraft(101).dateUnknown, true);
});

check("Draft removal preserves unrelated draft", () => {
  assert.equal(api.removeDraft(101), true);
  assert.equal(api.getDraft(101), null);
  assert.equal(api.getDraft(202).text, "Other film");
});

check("Repeated removal is harmless", () => {
  assert.equal(api.removeDraft(101), false);
});

check("Draft removal preserves completed session", () => {
  api.append(101, "session-1", {text: "Completed"});
  api.saveDraft(101, {text: "New draft"});
  api.removeDraft(101);

  assert.equal(api.list(101).length, 1);
  assert.equal(api.list(101)[0].note.text, "Completed");
});

check("Original application storage unchanged", () => {
  for (const [key, value] of baseline) {
    assert.equal(data.get(key), value, key);
  }
});

console.log("REWATCH_DRAFT_CHECKS:", checks);
console.log("FT011054182: PASS");
