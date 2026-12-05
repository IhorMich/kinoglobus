const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const data = new Map([
  ["kgCinemaDiaryNotes", '{"101":{"text":"Original note"}}'],
  ["kgCinemaDiaryDrafts", '{"101":{"text":"Original draft"}}'],
  ["watched", '[{"id":101},{"id":202}]'],
  ["seen", "[101,202]"],
  ["visited", '{"FR":2}']
]);

const protectedData = [...data.entries()];
const bookmarks = new Set([101, 202]);
const events = [];

let failKey = null;
let options;
let sequence = 0;
let checks = 0;

const localStorage = {
  getItem(key) {
    return data.has(key) ? data.get(key) : null;
  },

  setItem(key, value) {
    if (key === failKey) {
      throw new Error("Injected storage failure");
    }

    data.set(key, String(value));
  }
};

const window = {
  KGToggleWatched: async () => true,
  KGIsFilmWatched: id => [101, 202].includes(id),

  KGSeries: {
    isSeriesId: id => id > 1000000000000 &&
      id < 1002147483648
  },

  KGViewingNote: {
    open(value) {
      options = value;
      return {};
    }
  }
};

const context = vm.createContext({
  window,
  localStorage,

  crypto: {
    randomUUID: () => `session-${++sequence}`
  },

  document: {
    querySelector: () => null,
    dispatchEvent: event => events.push(event)
  },

  CustomEvent: class {
    constructor(type, options) {
      this.type = type;
      this.detail = options.detail;
    }
  },

  kgRemoveCompletedBookmark: id => bookmarks.delete(id),

  movieCatalog: {
    allows: () => true
  }
});

vm.runInContext(
  fs.readFileSync("rewatch-storage.js", "utf8"),
  context
);

vm.runInContext(
  fs.readFileSync("watch-entry.js", "utf8"),
  context
);

const api = window.KGRewatchStorage;

const film = {
  id: 101,
  title: "Test film",
  adult: false,
  cc: "FR"
};

const draft = {
  date: "2026-11-30",
  rating: 4.5,
  text: "Repeat viewing draft",
  diary: true
};

async function check(label, fn) {
  await fn();
  checks++;
  console.log("PASS:", label);
}

(async () => {

  await check("Repeat form opens with draft action", () => {
    assert.equal(window.KGConfirmFilmRewatch(film), true);
    assert.equal(typeof options.onDraft, "function");
    assert.equal(options.initial.rewatch, true);
  });

  await check("Opening form creates no draft or session", () => {
    assert.equal(api.getDraft(101), null);
    assert.equal(api.list(101).length, 0);
    assert.equal(bookmarks.has(101), true);
  });

  await check("Draft saved without completing viewing", async () => {
    await options.onDraft(draft);

    assert.equal(api.getDraft(101).text, draft.text);
    assert.equal(api.list(101).length, 0);
    assert.equal(bookmarks.has(101), true);
    assert.equal(events.length, 0);
  });

  await check("Cancellation preserves saved draft", () => {
    options.onClose();
    assert.equal(api.getDraft(101).text, draft.text);
    assert.equal(bookmarks.has(101), true);
  });

  await check("Reopening restores draft fields", () => {
    assert.equal(window.KGConfirmFilmRewatch(film), true);
    assert.equal(options.initial.text, draft.text);
    assert.equal(options.initial.rating, 4.5);
    assert.equal(options.initial.date, draft.date);
    assert.equal(options.initial.rewatch, true);
  });

  await check("Unrelated film draft remains independent", () => {
    api.saveDraft(202, {text: "Other draft"});
    assert.equal(api.getDraft(202).text, "Other draft");
  });

  await check("Failed draft update preserves previous data", async () => {
    failKey = api.draftKey;

    try {
      await assert.rejects(() =>
        options.onDraft({text: "Failed draft"})
      );

      assert.equal(api.getDraft(101).text, draft.text);
    } finally {
      failKey = null;
    }
  });

  await check("Failed session save preserves draft and bookmark", async () => {
    failKey = api.key;

    try {
      await assert.rejects(() => options.onSave(draft));

      assert.equal(api.list(101).length, 0);
      assert.equal(api.getDraft(101).text, draft.text);
      assert.equal(bookmarks.has(101), true);
    } finally {
      failKey = null;
    }
  });

  await check("Successful confirmation saves session and removes draft", async () => {
    await options.onSave(draft);

    assert.equal(api.list(101).length, 1);
    assert.equal(api.getDraft(101), null);
    assert.equal(bookmarks.has(101), false);
    assert.equal(bookmarks.has(202), true);
    assert.equal(api.getDraft(202).text, "Other draft");
  });

  await check("Repeated confirmation creates no duplicate", async () => {
    await options.onSave(draft);
    assert.equal(api.list(101).length, 1);
  });

  await check("Another repeat starts without completed draft", () => {
    options.onClose();
    bookmarks.add(101);

    assert.equal(window.KGConfirmFilmRewatch(film), true);
    assert.equal(options.initial.text, undefined);
  });

  await check("Cleanup failure preserves committed session", async () => {
    await options.onDraft({text: "Second draft"});

    failKey = api.draftKey;

    try {
      await assert.rejects(() =>
        options.onSave({text: "Second viewing"})
      );

      assert.equal(api.list(101).length, 2);
      assert.equal(api.getDraft(101).text, "Second draft");
    } finally {
      failKey = null;
    }
  });

  await check("Cleanup retry does not duplicate session", async () => {
    await options.onSave({text: "Second viewing"});

    assert.equal(api.list(101).length, 2);
    assert.equal(api.getDraft(101), null);
    assert.equal(api.getDraft(202).text, "Other draft");
  });

  await check("Original application records unchanged", () => {
    for (const [key, value] of protectedData) {
      assert.equal(data.get(key), value, key);
    }
  });

  options.onClose();

  console.log("REWATCH_DRAFT_FORM_CHECKS:", checks);
  console.log("FT011054183: PASS");

})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
