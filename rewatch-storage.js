/* Independent repeat-viewing session storage. */
(() => {
  "use strict";

  const key = "kgFilmRewatches.v1";

  const validId = id =>
    Number.isSafeInteger(id) &&
    id > 0 &&
    !window.KGSeries?.isSeriesId(id);

  const isObject = value =>
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value);

  const clone = value =>
    JSON.parse(JSON.stringify(value));

  function read() {
    const raw = localStorage.getItem(key);

    if (raw === null) return {};

    const data = JSON.parse(raw);

    if (!isObject(data)) {
      throw new Error("Invalid rewatch storage");
    }

    return data;
  }

  function list(filmId) {
    const id = Number(filmId);

    if (!validId(id)) return [];

    const rows = read()[String(id)] || [];

    if (!Array.isArray(rows)) {
      throw new Error("Invalid rewatch sessions");
    }

    return clone(rows);
  }

  function append(filmId, sessionId, note) {
    const id = Number(filmId);

    if (!validId(id)) return false;

    if (
      typeof sessionId !== "string" ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId) ||
      !isObject(note)
    ) return false;

    const data = read();
    const rows = data[String(id)] || [];

    if (!Array.isArray(rows)) {
      throw new Error("Invalid rewatch sessions");
    }

    if (rows.some(row => row.sessionId === sessionId)) {
      return false;
    }

    const record = {
      sessionId,
      filmId: id,
      note: {
        ...clone(note),
        rewatch: true
      }
    };

    const next = {
      ...data,
      [String(id)]: [...rows, record]
    };

    localStorage.setItem(key, JSON.stringify(next));

    return true;
  }

  const draftKey = "kgFilmRewatchDrafts.v1";

  function readDrafts() {
    const raw = localStorage.getItem(draftKey);
    if (raw === null) return {};

    const data = JSON.parse(raw);

    if (!isObject(data) ||
        !Object.entries(data).every(([id, note]) =>
          validId(Number(id)) &&
          String(Number(id)) === id &&
          isObject(note))) {
      throw new Error("Invalid rewatch drafts");
    }

    return data;
  }

  function getDraft(filmId) {
    const id = Number(filmId);
    if (!validId(id)) return null;

    const data = readDrafts();

    return Object.hasOwn(data, String(id))
      ? clone(data[String(id)])
      : null;
  }

  function saveDraft(filmId, note) {
    const id = Number(filmId);

    if (!validId(id) || !isObject(note)) {
      return false;
    }

    const data = readDrafts();

    data[String(id)] = {
      ...clone(note),
      rewatch: true
    };

    localStorage.setItem(
      draftKey, JSON.stringify(data)
    );

    return true;
  }

  function removeDraft(filmId) {
    const id = Number(filmId);
    if (!validId(id)) return false;

    const data = readDrafts();

    if (!Object.hasOwn(data, String(id))) {
      return false;
    }

    delete data[String(id)];

    localStorage.setItem(
      draftKey, JSON.stringify(data)
    );

    return true;
  }

  window.KGRewatchStorage = Object.freeze({
    key,
    list,
    append,
    draftKey,
    getDraft,
    saveDraft,
    removeDraft
  });
})();
