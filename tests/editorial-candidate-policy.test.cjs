"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const policy = import("../supabase/functions/_shared/editorial-candidate-policy.mjs");
const today = "2026-12-13";
const languages = {ru: "RU", en: "US", uk: "UA", pl: "PL", de: "DE", fr: "FR", es: "ES", it: "IT"};
const fixture = (media = "movie") => ({
    media_type: media,
    tmdb_id: 7,
    release_date: "2020-06-01",
    rating: 8,
    votes: media === "movie" ? 3000 : 1500,
    payload: {
        id: 7, adult: false, type: "Scripted", genres: [{id: 18}],
        original_language: "en", original_title: "Original Movie", original_name: "Original TV",
        backdrop_path: "/candidate.jpg",
        translations: {translations: Object.entries(languages).map(([iso_639_1, iso_3166_1]) => ({
            iso_639_1, iso_3166_1,
            data: {title: "Movie " + iso_639_1, name: "TV " + iso_639_1, overview: "Overview " + iso_639_1}
        }))},
        images: {backdrops: [{file_path: "/candidate.jpg", width: 1280, height: 720}]}
    }
});

test("Uses inclusive independent E/D thresholds for films and series", async () => {
    const {checkEditorialEvidence} = await policy;
    for (const [media, minimumD] of [["movie", 2000], ["tv", 1000]]) {
        const title = fixture(media);
        assert.equal(checkEditorialEvidence(title, today).category, "E");
        title.votes--;
        assert.equal(checkEditorialEvidence(title, today).category, "D");
        title.rating = 7.5;
        title.votes = minimumD;
        assert.equal(checkEditorialEvidence(title, today).category, "D");
        title.votes--;
        assert.equal(checkEditorialEvidence(title, today).reason, "BELOW_ED_THRESHOLD");
    }
});

test("Requires eight localized overviews and preserves original title when translations are absent", async () => {
    const {checkEditorialEvidence} = await policy;
    const series = fixture("tv");
    const english = series.payload.translations.translations.find(item => item.iso_639_1 === "en");
    delete english.data.name;
    assert.equal(checkEditorialEvidence(series, today).localized.en.title, "Original TV");
    const ukrainian = series.payload.translations.translations.find(item => item.iso_639_1 === "uk");
    delete ukrainian.data.name;
    const eligible = checkEditorialEvidence(series, today);
    assert.equal(eligible.status, "eligible");
    assert.equal(eligible.localized.uk.title, "");
    assert.equal(eligible.originalTitle, "Original TV");
    ukrainian.data.overview = " ";
    const result = checkEditorialEvidence(series, today);
    assert.equal(result.status, "review");
    assert.deepEqual(result.missingLanguages, ["uk"]);
});

test("Verifies HD against the exact backdrop, not a different HD file", async () => {
    const {checkEditorialEvidence} = await policy;
    const title = fixture();
    assert.equal(checkEditorialEvidence(title, today).status, "eligible");
    title.payload.images.backdrops.push({file_path: "/another.jpg", width: 1920, height: 1080});
    title.payload.images.backdrops[0].height = 719;
    assert.equal(checkEditorialEvidence(title, today).reason, "BELOW_HD");
    title.payload.images.backdrops.shift();
    assert.equal(checkEditorialEvidence(title, today).reason, "HD_DIMENSIONS_UNVERIFIED");
});

test("Reuses the approved TV classification and keeps review cases out of automatic eligibility", async () => {
    const {checkEditorialEvidence} = await policy;
    const title = fixture("tv");
    for (const type of ["Reality", "Talk Show", "News", "Video"]) {
        title.payload.type = type;
        assert.equal(checkEditorialEvidence(title, today).reason, "TV_PROGRAMME");
    }
    for (const type of ["Documentary", "Unknown"]) {
        title.payload.type = type;
        assert.equal(checkEditorialEvidence(title, today).status, "review");
    }
    title.payload.type = "Miniseries";
    assert.equal(checkEditorialEvidence(title, today).status, "eligible");
    title.release_date = "2026-12-14";
    assert.equal(checkEditorialEvidence(title, today).reason, "UNRELEASED_OR_ADULT");
});

test("Fetches evidence once and checkpoints compact validation instead of full image or translation arrays", async () => {
    const {createTmdbClient} = await import("../supabase/functions/_shared/editorial-tmdb-client.mjs");
    const source = fixture();
    const cache = new Map();
    const client = createTmdbClient({
        token: "synthetic-token",
        fetchImpl: async url => {
            assert.equal(new URL(url).searchParams.get("append_to_response"), "translations,images");
            return Response.json({...source.payload, vote_average: source.rating,
                vote_count: source.votes, release_date: source.release_date});
        }
    });
    client.attachCheckpoint({responses: cache, shouldPause: () => false, save: async (key, entry) => cache.set(key, entry)});
    const result = await client.getEditorialEvidence("movie", 7, today);
    assert.equal(result.decision.status, "eligible");
    assert.equal(result.decision.image.width, 1280);
    assert.deepEqual(await client.getEditorialEvidence("movie", 7, today), result);
    assert.equal(client.getRequestCount(), 1);
    const saved = [...cache.values()][0].payload;
    assert.equal(saved.images, undefined);
    assert.equal(saved.translations, undefined);
});
