"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const published = require("../daily-editorial.js");
const {getPublishedCalendar, previewCalendarEdits} = require("../scripts/daily-editorial-admin.cjs");

const firstDate = published.info.startDate;
const firstDay = published.getDay(firstDate);
const newId = 900000001;

function candidate(id, type, overrides={}) {
  return {
    id,
    media_type: type,
    adult: false,
    vote_average: 8,
    vote_count: 500,
    release_date: "2020-01-01",
    first_air_date: "2020-01-01",
    backdrop_path: "/fixture.jpg",
    ...overrides
  };
}

function edit(type, id, overrides={}) {
  return {date: firstDate, type, candidate: candidate(id, type, overrides)};
}

test("Admin reads all published UTC slots and source metadata",()=>{
  const {base, entries} = getPublishedCalendar();
  assert.deepEqual(base, published.info);
  assert.equal(entries.length, 367);
  assert.equal(entries[0].date, base.startDate);
  assert.equal(entries.at(-1).date, base.endDate);
  for (const {date, movieId, tvId} of entries) {
    const {movie, tv} = published.getDay(date);
    assert.equal(movieId, movie.id);
    assert.equal(tvId, tv.id);
  }
});

test("A preview of two selections leaves the original calendar intact",()=>{
  const original = getPublishedCalendar();
  const draft = previewCalendarEdits([edit("movie", newId), edit("tv", newId)]);
  assert.deepEqual(draft.changes, [
    {date: firstDate, type: "movie", previousId: firstDay.movie.id, selectedId: newId},
    {date: firstDate, type: "tv", previousId: firstDay.tv.id, selectedId: newId}
  ]);
  assert.deepEqual(draft.entries[0], {date: firstDate, movieId: newId, tvId: newId});
  assert.deepEqual(draft.entries.slice(1), original.entries.slice(1));
  assert.deepEqual(getPublishedCalendar(), original);
});

test("Preview rejects invalid slots, repeated edits and ineligible candidates",()=>{
  for (const date of ["2026-02-29", "2027-12-12", firstDate + "T00:00:00Z"]) {
    assert.throws(()=>previewCalendarEdits([{...edit("movie", newId), date}]), /Invalid calendar slot/);
  }
  assert.throws(()=>previewCalendarEdits([{...edit("movie", newId), type: "other"}]), /Invalid calendar slot/);
  assert.throws(()=>previewCalendarEdits([edit("movie", newId), edit("movie", newId + 1)]), /Multiple edits/);

  for (const overrides of [
    {adult: true},
    {media_type: "tv"},
    {vote_average: 6.99},
    {vote_count: 299},
    {release_date: "2027-01-01"},
    {backdrop_path: null}
  ]) {
    assert.throws(()=>previewCalendarEdits([edit("movie", newId, overrides)]), /violates editorial policy/);
  }
  assert.throws(()=>previewCalendarEdits([edit("tv", newId, {vote_count: 99})]), /violates editorial policy/);
  assert.equal(getPublishedCalendar().entries[0].movieId, firstDay.movie.id);
});

test("Preview rejects duplicates in either catalog but allows a swap in one batch",()=>{
  const second = getPublishedCalendar().entries[1];
  assert.throws(()=>previewCalendarEdits([edit("movie", second.movieId)]), /Duplicate movie/);
  assert.throws(()=>previewCalendarEdits([edit("tv", second.tvId)]), /Duplicate tv/);

  const draft = previewCalendarEdits([
    edit("movie", second.movieId),
    {...edit("movie", firstDay.movie.id), date: second.date}
  ]);
  assert.equal(draft.entries[0].movieId, second.movieId);
  assert.equal(draft.entries[1].movieId, firstDay.movie.id);
  assert.equal(draft.entries[0].tvId, firstDay.tv.id);
  assert.equal(draft.entries[1].tvId, second.tvId);
});
