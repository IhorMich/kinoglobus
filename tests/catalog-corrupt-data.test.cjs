"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../catalog-safety.js"), "utf8");
const film = {id: 42, adult: false, title: "Test feature", vote_average: 8, vote_count: 600};

function policyWith(response) {
    const policy = vm.runInNewContext(source + "\nmovieCatalog;", {
        URL, window: {},
        fetch: async () => ({ok: true, status: 200, json: async () => response()})
    });
    const read = async endpoint => (await policy.request("https://api.themoviedb.org/3/" + endpoint)).json();
    return {policy, read};
}

test("FT-10.05 Invalid detail keywords can be retried without blacklisting the title", async () => {
    let details = {...film, keywords: {keywords: [null]}};
    const {policy, read} = policyWith(() => details);
    assert.equal(policy.savedFilm(details), null);
    await assert.rejects(() => read("movie/42"), {name: "TypeError", message: "Invalid catalog keyword metadata"});
    details = {...film, keywords: {keywords: [{name: "drama"}]}};
    assert.equal((await read("movie/42")).id, film.id);
    assert.equal(policy.savedFilm(details), details);
});

test("FT-10.05 Invalid ranking rows leave eligible results but invalidate the ranking evidence", async () => {
    const {read} = policyWith(() => ({results: [null, film]}));
    const data = await read("discover/movie?sort_by=vote_average.desc");
    assert.deepEqual(Array.from(data.results, row => row.id), [film.id]);
    assert.equal(data._kgRankingPage.count, 2);
    assert.equal(data._kgRankingPage.valid, false);
});
