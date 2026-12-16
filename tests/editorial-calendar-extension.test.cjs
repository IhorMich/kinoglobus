"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const load = () => import("../supabase/functions/_shared/editorial-calendar-extension.mjs");

function fixture() {
    const calendar = [], candidates = [];
    const today = "2026-12-13";
    for (const media of ["movie", "tv"]) {
        for (let i = 0; i < 365; i++) {
            const date = new Date(Date.parse(today) + i * 86400000).toISOString().slice(0,10);
            calendar.push({date, media, id: i + 10,
                category: i <= (media === "movie" ? 146 : 201) ? "E" : "D"});
        }
        const release = "2020-01-01";
        candidates.push({
            media, id: 1, category: "D", adult: false, release, rating: 7.8, votes: 2500,
            title: "Test", originalTitle: "Original", originalLanguage: "en",
            genres: [{id: 18, name: "Drama"}], countries: ["US"], backdrop: "/b.jpg",
            localized: Object.fromEntries("de en es fr it pl ru uk".split(" ").map(lang =>
                [lang, {overview: "Text " + lang, overviewRegion: "US", title: ""}])),
            detailSnapshot: {
                id: 1, adult: false, poster_path: "/p.jpg", vote_average: 7.8, vote_count: 2500,
                overview: "Text", status: "Released", production_countries: [],
                ...(media === "movie" ? {release_date: release} :
                    {first_air_date: release, type: "Scripted", origin_country: ["US"]})
            }
        });
    }
    return {today, scanStart: "2026-12-06", scanEnd: "2026-12-12", calendar, candidates, history: []};
}

test("cached data, same numeric ID across media, original genres, independent result", async () => {
    const {prepareCalendarExtension: run} = await load();
    const input = fixture(), before = structuredClone(input);
    const result = await run(input);
    assert.deepEqual(result.entries.map(e => [e.media,e.id,e.date]),
        [["movie",1,"2027-12-13"],["tv",1,"2027-12-13"]]);
    assert.deepEqual([result.fetched,result.reused], [0,2]);
    for (const e of result.entries) {
        assert.deepEqual(e.payload.genre_ids,[18]);
        e.payload.genres[0].id = 42;
    }
    assert.deepEqual(input,before);
    input.calendar.push(...result.entries);
    assert.equal((await run(input)).entries.length,0);
});

for (const [label, change, error] of [
    ["protected gap", x => x.calendar.splice(1,1), /PROTECTED_CALENDAR_GAP/],
    ["invalid genres", x => x.candidates[0].genres = [18], /INVALID_CATALOG_GENRES/],
    ["changed category", x => x.candidates[1].detailSnapshot.vote_average = 8.5, /CATEGORY_CHANGED/],
    ["missing description", x => delete x.candidates[1].localized.uk, /LOCALIZATION_MISSING/],
    ["wrong cached media", x => x.candidates[1].detailSnapshot.media_type = "movie", /TMDB_IDENTITY/],
    ["missing client", x => delete x.candidates[1].detailSnapshot, /TMDB_CLIENT_REQUIRED/],
    ["duplicate", x => x.candidates.push(x.candidates[0]), /DUPLICATE_CANDIDATE/]
]) {
    test(label, async () => {
        const {prepareCalendarExtension: run} = await load();
        const input = fixture();
        change(input);
        await assert.rejects(run(input),error);
    });
}

for (const fail of [true,false]) {
    test(fail ? "late network failure" : "wrong response identity", async () => {
        const {prepareCalendarExtension: run} = await load();
        const input = fixture();
        delete input.candidates[1].detailSnapshot;
        input.client = {async getDetails() {
            if (fail) throw new Error("NETWORK_FAILURE");
            return {media_type:"movie",tmdb_id:1,payload:{id:1}};
        }};
        const before = JSON.stringify(input);
        await assert.rejects(run(input),fail ? /NETWORK_FAILURE/ : /TMDB_IDENTITY/);
        assert.equal(JSON.stringify(input),before);
    });
}

if (process.env.MOVEN_EXTENSION_REPORT) {
    test("real snapshot, real TMDB client with offline transport, exact plan and payloads", async () => {
        const {prepareCalendarExtension: run} = await load();
        const {createTmdbClient} = await import("../supabase/functions/_shared/editorial-tmdb-client.mjs");
        const read = name => JSON.parse(fs.readFileSync(
            path.join(process.env.MOVEN_EXTENSION_REPORT, name + ".json"),"utf8"));
        const data = read("database-snapshot");
        const enriched = read("extension-enriched-works");
        const expected = read("verification").plans;
        const calls = [];
        const client = createTmdbClient({token:"offline",fetchImpl: async url => {
            const item = enriched.find(w => new URL(url).pathname === '/3/'+w.media+'/'+w.id);
            assert.ok(item);
            calls.push(item.media+":"+item.id);
            return Response.json(item.detailSnapshot);
        }});
        const before = JSON.stringify(data);
        const result = await run({...data, client, scanStart:"2026-12-06",scanEnd:"2026-12-12"});
        assert.equal(JSON.stringify(data),before);
        const pick = ({media,date,id,category}) => ({media,date,id,category});
        assert.deepEqual(result.entries.map(pick),expected.flatMap(p=>p.additions.map(pick)));
        assert.deepEqual(result.entries.map(e=>e.payload),read("production-payload-preview"));
        assert.deepEqual(result.counts,Object.fromEntries(expected.map(p=>[p.media,p.counts])));
        assert.equal(result.targetEnd,"2027-12-13");
        assert.deepEqual(calls.sort(),["movie:4977","movie:531428","tv:1396"]);
        assert.deepEqual([result.fetched,result.reused],[3,1]);
        data.calendar.push(...result.entries);
        const again = await run({...data,client,scanStart:"2026-12-06",scanEnd:"2026-12-12"});
        assert.deepEqual(again.entries,[]);
        assert.equal(client.getRequestCount(),3);
    });
}
