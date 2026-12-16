"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../catalog-safety.js"), "utf8");
const policy = vm.runInNewContext(source + "\nmovieCatalog;");
const film = {id: 42, title: "Test feature", poster_path: "/fixture.jpg", cc: "PL"};

test("FT-10.02 Catalog admits only explicitly classified entries", () => {
    assert.equal(policy.allows({...film, adult: false}), true);
    for (const adult of [true, undefined, null, "false", 0]) {
        assert.equal(policy.allows({...film, adult}), false);
    }
    assert.equal(policy.allows({...film, adult: false, keywords: {results: [{name: "adult film"}]}}), false);
});

test("FT-10.02 Legacy records retain references without exposing unverified titles or artwork", () => {
    const saved = {...film, adult: false};
    assert.equal(policy.savedFilm(saved), saved);
    assert.deepEqual(Object.fromEntries(Object.entries(policy.savedFilm(film)).filter(([, value]) => value !== undefined)),
        {id: film.id, cc: film.cc});
    assert.equal(policy.savedFilm({...film, adult: true}), null);
    assert.equal(policy.savedFilm({...film, original: "adult film", keywords: {keywords: [{name: "adult film"}]}}), null);
});

test("FT-10.02 Video age markers are normalized without interpreting a year as a rating", () => {
    for (const name of ["Red-band trailer", "Age restricted clip", "Adults only", "１８＋", "18+", "Без цензуры"]) {
        assert.equal(policy.allowsTrailer({name}), false, name);
    }
    for (const name of ["Official trailer", "Кинофестиваль 2018", "Collection 2018+ editions"]) {
        assert.equal(policy.allowsTrailer({name}), true, name);
    }
});

test("FT-10.02 Video classification takes precedence over a neutral title", () => {
    assert.equal(policy.allowsTrailer({name: "Official trailer", adult: true}), false);
    assert.equal(policy.allowsTrailer({name: "Official trailer", adult: false}), true);
});

test("FT-10.02 Video warnings survive typographic dashes and repeated whitespace", () => {
    for (const name of ["Red‑band trailer", "Age–restricted", "Adults  only", "Без   цензуры"]) {
        assert.equal(policy.allowsTrailer({name, adult: false}), false, name);
    }
});
