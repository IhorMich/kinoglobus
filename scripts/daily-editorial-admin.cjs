"use strict";

const published = require("../daily-editorial.js");
const {addDays, normalizeCandidate} = require("./daily-editorial-calendar.cjs");

function getPublishedCalendar() {
  const {startDate, days} = published.info;
  const entries = Array.from({length: days}, (_, index) => {
    const date = addDays(startDate, index);
    const {movie, tv} = published.getDay(date);
    return {date, movieId: movie.id, tvId: tv.id};
  });
  return {base: {...published.info}, entries};
}

// Each edit addresses one published date and one media type.
// The preview is a detached draft that can be reviewed as a whole.
function previewCalendarEdits(edits) {
  if (!Array.isArray(edits)) {
    throw new TypeError("Calendar edits must be an array");
  }

  const draft = getPublishedCalendar();
  const byDate = new Map(draft.entries.map(entry => [entry.date, entry]));
  const editedSlots = new Set();
  const changes = [];

  for (const {date, type, candidate} of edits) {
    const entry = byDate.get(date);
    if (!entry || (type !== "movie" && type !== "tv")) {
      throw new RangeError(`Invalid calendar slot: ${date} ${type}`);
    }

    const slot = `${date}:${type}`;
    if (editedSlots.has(slot)) {
      throw new Error(`Multiple edits for ${slot}`);
    }
    editedSlots.add(slot);

    const selection = normalizeCandidate(candidate, type, date);
    if (!selection) {
      throw new Error(`Candidate violates editorial policy for ${slot}`);
    }

    const idField = `${type}Id`;
    if (entry[idField] !== selection.id) {
      changes.push({date, type, previousId: entry[idField], selectedId: selection.id});
      entry[idField] = selection.id;
    }
  }

  for (const type of ["movie", "tv"]) {
    const byId = new Map();
    for (const entry of draft.entries) {
      const id = entry[`${type}Id`];
      if (byId.has(id) && Date.parse(entry.date + 'T00:00:00Z') - Date.parse(byId.get(id) + 'T00:00:00Z') < 365 * 86400000) {
        throw new Error(`Duplicate ${type} ${id} on ${byId.get(id)} and ${entry.date}`);
      }
      byId.set(id, entry.date);
    }
  }

  return {...draft, changes};
}

module.exports = {getPublishedCalendar, previewCalendarEdits};
