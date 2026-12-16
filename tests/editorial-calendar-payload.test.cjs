"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import(
    "../supabase/functions/_shared/editorial-calendar-payload.mjs"
);

function fixture(media = "movie") {
    const release = "2020-01-01";

    return {
        media,
        id: 123,
        category: "E",
        adult: false,
        title: "Test",
        originalTitle: "Original",
        originalLanguage: "en",
        release,
        backdrop: "/backdrop.jpg",
        countries: ["US"],
        genres: [{id:18,name:"Drama"}],
        localized: Object.fromEntries(
            ["de","en","es","fr","it","pl","ru","uk"]
                .map(language => [
                    language,
                    {
                        title: "",
                        overview: "Description " + language,
                        overviewRegion: "US"
                    }
                ])
        ),
        detailSnapshot: {
            id: 123,
            adult: false,
            type: "Scripted",
            poster_path: "/poster.jpg",
            vote_average: 8.5,
            vote_count: 3500,
            release_date: release,
            first_air_date: release,
            runtime: 120,
            number_of_episodes: 20,
            number_of_seasons: 2,
            origin_country: ["US"],
            production_countries: [],
            overview: "Description",
            status: "Released"
        }
    };
}

for (const media of ["movie","tv"]) {
    test(`${media}: complete payload`, async () => {
        const {buildCalendarPayload} = await load();
        const work = fixture(media);
        const before = JSON.stringify(work);
        const payload = buildCalendarPayload(work);

        assert.equal(payload.media_type,media);
        assert.equal(payload.original_title,"Original");
        assert.equal(payload.editorialCategory,"E");
        assert.equal(payload.vote_average,8.5);
        assert.equal(payload.translations.translations.length,8);
        assert.equal(JSON.stringify(work),before);

        if (media === "movie") {
            assert.equal(payload.runtime,120);
        } else {
            assert.equal(payload.number_of_episodes,20);
        }

        payload.genres[0].id = 999;
        assert.equal(work.genres[0].id,18);
    });
}

const invalid = [
    ["Missing metadata", w => delete w.detailSnapshot,
        /DETAIL_SNAPSHOT_REQUIRED/],
    ["Changed category", w => w.detailSnapshot.vote_count = 2500,
        /CATEGORY_CHANGED_REPLAN_REQUIRED/],
    ["Missing description", w => delete w.localized.uk,
        /LOCALIZATION_MISSING/],
    ["Adult content", w => w.detailSnapshot.adult = true,
        /ADULT_CONTENT_FORBIDDEN/],
    ["Missing poster", w => w.detailSnapshot.poster_path = null,
        /IMAGE_PATH_INVALID/],
    ["Changed release", w => w.detailSnapshot.release_date = "2021-01-01",
        /RELEASE_DATE_CHANGED/]
];

for (const [name, mutate, error] of invalid) {
    test(name, async () => {
        const {buildCalendarPayload} = await load();
        const work = fixture();
        mutate(work);

        assert.throws(
            () => buildCalendarPayload(work),
            error
        );
    });
}
