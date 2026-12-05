const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../watch-entry.js"),
  "utf8"
);

let checks = 0;
let sequence = 0;
let form = null;
let failWrite = false;
let existingDialog = false;

const sessions = [];
const events = [];
const bookmarks = new Set([101, 102]);

const originalDiary = {
  101: {
    date: "2024-01-01",
    rating: 4,
    text: "Original viewing"
  }
};

const watched = new Set([101, 102]);

const originalState = JSON.stringify({
  diary: originalDiary,
  watched: [...watched]
});

const originalToggle = async () => {
  throw new Error("Watched toggle must not be called");
};

const window = {
  KGToggleWatched: originalToggle,

  KGIsFilmWatched: id => watched.has(Number(id)),

  KGSeries: {
    isSeriesId: id => id >= 1000000000000
  },

  KGViewingNote: {
    open(options) {
      form = options;
    }
  },

  KGRewatchStorage: {
    append(id, sessionId, note) {
      if (failWrite) {
        throw new Error("Storage unavailable");
      }

      sessions.push(
        JSON.parse(JSON.stringify({
          id, sessionId, note
        }))
      );

      return true;
    }
  }
};

const document = {
  querySelector() {
    return existingDialog ? {} : null;
  },

  dispatchEvent(event) {
    events.push(event);
  }
};

vm.runInNewContext(source, {
  window,
  document,

  crypto: {
    randomUUID: () => `session-${++sequence}`
  },

  CustomEvent: class {
    constructor(type, options) {
      this.type = type;
      this.detail = options.detail;
    }
  },

  kgRemoveCompletedBookmark(id) {
    return bookmarks.delete(id);
  }
});

const open = window.KGConfirmFilmRewatch;

const film = {
  id: 101,
  title: "Test film",
  year: 2020,
  cc: "US"
};

const note = {
  date: "2026-12-01",
  rating: 5,
  text: "Repeat viewing",
  diary: true
};

async function check(message, fn) {
  await fn();
  checks++;
  console.log("PASS:", message);
}

(async () => {
  await check("Invalid film rejected", () => {
    assert.equal(open(null), false);
    assert.equal(open({id: -1}), false);
  });

  await check("Unwatched film rejected", () => {
    assert.equal(open({id: 999}), false);
  });

  await check("Series excluded", () => {
    assert.equal(
      open({id: 1000000000994}),
      false
    );
  });

  await check("Existing viewing dialog protected", () => {
    existingDialog = true;
    assert.equal(open(film), false);
    existingDialog = false;
  });

  await check("Repeat confirmation opened", () => {
    assert.equal(open(film), true);
    assert.equal(form.watchAction, true);
    assert.equal(form.initial.rewatch, true);
  });

  await check("No premature session or bookmark removal", () => {
    assert.equal(sessions.length, 0);
    assert.equal(bookmarks.has(101), true);
  });

  await check("Duplicate dialog prevented", () => {
    assert.equal(open(film), false);
  });

  await check("Cancellation preserves bookmark", () => {
    form.onClose();
    assert.equal(sessions.length, 0);
    assert.equal(bookmarks.has(101), true);
  });

  await check("Failed save preserves bookmark", async () => {
    assert.equal(open(film), true);

    failWrite = true;

    try {
      await assert.rejects(
        () => form.onSave(note),
        /Storage unavailable/
      );
    } finally {
      failWrite = false;
    }

    assert.equal(sessions.length, 0);
    assert.equal(bookmarks.has(101), true);
    assert.equal(events.length, 0);
  });

  await check("Successful retry saves repeat session", async () => {
    await form.onSave(note);

    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].id, 101);
    assert.equal(sessions[0].note.rewatch, true);
    assert.equal(sessions[0].note.date, note.date);
    assert.equal(sessions[0].note.rating, note.rating);
    assert.equal(sessions[0].note.text, note.text);
  });

  await check("Confirmed repeat removes bookmark", () => {
    assert.equal(bookmarks.has(101), false);
  });

  await check("Unrelated bookmark preserved", () => {
    assert.equal(bookmarks.has(102), true);
  });

  await check("Duplicate confirmation does not create session", async () => {
    await form.onSave(note);
    assert.equal(sessions.length, 1);
    assert.equal(events.length, 1);
    form.onClose();
  });

  await check("Another repeat creates independent session", async () => {
    bookmarks.add(101);

    assert.equal(open(film), true);

    await form.onSave({
      ...note,
      date: "2026-12-02",
      rating: 4
    });

    form.onClose();

    assert.equal(sessions.length, 2);

    assert.notEqual(
      sessions[0].sessionId,
      sessions[1].sessionId
    );

    assert.equal(sessions[0].note.rating, 5);
    assert.equal(sessions[1].note.rating, 4);
    assert.equal(bookmarks.has(101), false);
  });

  await check("Original diary and watched state preserved", () => {
    assert.equal(
      JSON.stringify({
        diary: originalDiary,
        watched: [...watched]
      }),
      originalState
    );
  });

  await check("Change events emitted after successful saves", () => {
    assert.equal(events.length, 2);

    for (const event of events) {
      assert.equal(event.type, "kg:rewatch-change");
      assert.equal(event.detail.id, 101);
    }
  });

  console.log("REWATCH_CONFIRMATION_CHECKS:", checks);

  assert.equal(checks, 16);

  console.log("FT01105416: PASS");

})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
