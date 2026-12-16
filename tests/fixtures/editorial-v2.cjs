"use strict";

const assert = require("node:assert/strict");
const daily = require("../../daily-editorial.js");
const reserve = require("./editorial-v2-reserve.json");

// The V2 pool comprises 730 scheduled works and 346 reserve works.
// Keep only the ranking fields of the reserve in the fixture.
module.exports = function editorialFixture(media) {
    const calendar = [];
    const candidates = [];
    const start = Date.parse("2026-12-12T00:00:00Z");
    for (let i = 0; i < 365; i++) {
        const date = new Date(start + i * 86400000).toISOString().slice(0, 10);
        const work = daily.getDay(date)[media];
        const candidate = {
            media,
            id: work.id,
            category: work.editorialCategory,
            release: media === "movie" ? work.release_date : work.first_air_date,
            rating: work.vote_average,
            votes: work.vote_count,
            countries: work.verifiedCountries,
            genres: work.genre_ids
        };
        candidates.push(candidate);
        calendar.push({...candidate, date});
    }
    candidates.push(...structuredClone(reserve.filter(row => row.media === media)));
    assert.equal(candidates.length, media === "movie" ? 619 : 457);
    return {calendar, candidates};
};
