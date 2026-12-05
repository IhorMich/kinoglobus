"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(
    path.join(__dirname,"..","series-discovery.js"),
    "utf8"
);

function harness(pickIndex = 0) {
    const watched = new Set();

    const window = {
        KGSeries: {
            isWatched: id => watched.has(id)
        }
    };

    const ctx = {
        window,
        pick: rows => rows[pickIndex % rows.length],
        movieCatalog: {
            allows: f => f.adult === false
        }
    };

    vm.createContext(ctx);
    vm.runInContext(source,ctx);

    return {
        api: window.KGSeriesDiscovery,
        window,
        watched
    };
}

function film(overrides = {}) {
    return {
        id: 1000000000041,
        adult: false,
        vote_count: 200,
        vote_average: 7,
        popularity: 2,
        origin_country: ["JP"],
        genre_ids: [16],
        ...overrides
    };
}

const modes = ["light","find","wild"];

for (const mode of modes) {

    test(`${mode}: rating boundaries`, () => {
        const {api} = harness();

        for (const rating of [7,7.1,10]) {
            assert.equal(
                api.qualifies(
                    film({vote_average:rating}),mode
                ),true
            );
        }

        for (const rating of [0,6.99,10.01,NaN,Infinity]) {
            assert.equal(
                api.qualifies(
                    film({vote_average:rating}),mode
                ),false
            );
        }
    });

    test(`${mode}: minimum vote boundary`, () => {
        const {api} = harness();

        const min = {
            light:200,
            find:30,
            wild:50
        }[mode];

        assert.equal(
            api.qualifies(
                film({vote_count:min-1}),mode
            ),false
        );

        assert.equal(
            api.qualifies(
                film({vote_count:min}),mode
            ),true
        );

        assert.equal(
            api.qualifies(
                film({vote_count:min+1}),mode
            ),true
        );
    });

    test(`${mode}: invalid vote counts rejected`, () => {
        const {api} = harness();

        for (const votes of [-1,0,200.5,NaN,Infinity]) {
            assert.equal(
                api.qualifies(
                    film({vote_count:votes}),mode
                ),false
            );
        }
    });

    test(`${mode}: watched series excluded`, () => {
        const {api,watched} = harness();
        const row = film();

        assert.equal(api.qualifies(row,mode),true);

        watched.add(row.id);

        assert.equal(api.qualifies(row,mode),false);

        watched.delete(row.id);

        assert.equal(api.qualifies(row,mode),true);
    });

    test(`${mode}: catalogue protection`, () => {
        const {api} = harness();

        assert.equal(
            api.qualifies(film({adult:true}),mode),
            false
        );

        assert.equal(
            api.qualifies(film({adult:false}),mode),
            true
        );
    });

    test(`${mode}: query contract`, () => {
        const {api} = harness();
        const q = api.surpriseQuery(mode);

        assert.equal(q.seriesSurprise,mode);
        assert.equal(q.rmin,"7");
        assert.equal(q.rmax,"");
        assert.equal(q.worst,false);
        assert.equal(q.y,"");
        assert.equal(q.yto,"");
        assert.equal(q.theme,"");
        assert.equal(q.themeName,"");
        assert.match(q.g,/^\d+$/);
    });

    test(`${mode}: exact network parameters`, async () => {
        const {api,window} = harness();
        const calls = [];

        window.KGSeries.discover = async p => {
            calls.push(p);

            return {
                total_pages:1,
                total_results:1,
                results:[film()]
            };
        };

        const pool = await api.surprisePool("JP",{
            g:"16",
            seriesSurprise:mode
        });

        const min = {
            light:200,
            find:30,
            wild:50
        }[mode];

        assert.equal(calls.length,1);

        const p = calls[0];

        assert.equal(p.with_origin_country,"JP");
        assert.equal(p.with_genres,"16");
        assert.equal(p["vote_count.gte"],min);
        assert.equal(p["vote_average.gte"],7);
        assert.equal(p.sort_by,"vote_average.desc");
        assert.equal(p.page,1);

        assert.equal(
            p["vote_count.lte"],
            mode === "find" ? 1500 : undefined
        );

        assert.ok(pool);
        assert.equal(pool.films.length,1);
        assert.equal(pool.votes,min);
        assert.equal(pool.seriesSurprise,mode);
        assert.equal(pool.scoreMin,7);
        assert.equal(pool.byRating,true);
    });

    test(`${mode}: empty pool`, async () => {
        const {api,window} = harness();

        window.KGSeries.discover = async () => ({
            total_pages:0,
            total_results:0,
            results:[]
        });

        assert.equal(
            await api.surprisePool("JP",{
                g:"16",
                seriesSurprise:mode
            }),
            null
        );
    });
}

test("find: maximum vote boundary", () => {
    const {api} = harness();

    assert.equal(
        api.qualifies(film({vote_count:1499}),"find"),
        true
    );

    assert.equal(
        api.qualifies(film({vote_count:1500}),"find"),
        true
    );

    assert.equal(
        api.qualifies(film({vote_count:1501}),"find"),
        false
    );
});

test("find: popularity boundaries", () => {
    const {api} = harness();

    for (const popularity of [0,24.99,25]) {
        assert.equal(
            api.qualifies(film({popularity}),"find"),
            true
        );
    }

    for (const popularity of [-1,25.01,NaN,Infinity]) {
        assert.equal(
            api.qualifies(film({popularity}),"find"),
            false
        );
    }
});

test("light and wild: no maximum votes or popularity", () => {
    const {api} = harness();

    for (const mode of ["light","wild"]) {
        assert.equal(
            api.qualifies(film({
                vote_count:100000,
                popularity:1000
            }),mode),
            true
        );
    }
});

test("invalid scenario falls back to light", () => {
    const {api} = harness();

    assert.equal(
        api.surpriseQuery("invalid").seriesSurprise,
        "light"
    );
});

test("light and find: complete allowed genre set", () => {
    const expected = [
        "10759","16","35","80","99","18",
        "10751","9648","10765","10768","37"
    ];

    for (const mode of ["light","find"]) {
        const actual = expected.map((_,i) =>
            harness(i).api.surpriseQuery(mode).g
        );

        assert.deepEqual(actual,expected);
    }
});

test("wild: complete unusual genre set", () => {
    const expected = [
        "10765","9648","37","16","99","10768"
    ];

    const actual = expected.map((_,i) =>
        harness(i).api.surpriseQuery("wild").g
    );

    assert.deepEqual(actual,expected);
});

test("pool: rejects invalid provider rows", async () => {
    const {api,window,watched} = harness();

    const rows = [
        film(),
        film({id:1000000000042,origin_country:["US"]}),
        film({id:1000000000043,genre_ids:[35]}),
        film({id:1000000000044,vote_count:199}),
        film({id:1000000000045,vote_average:6.9}),
        film({id:1000000000046,adult:true}),
        film({id:1000000000047})
    ];

    watched.add(1000000000047);

    window.KGSeries.discover = async () => ({
        total_pages:1,
        total_results:rows.length,
        results:rows
    });

    const pool = await api.surprisePool("JP",{
        g:"16",
        seriesSurprise:"light"
    });

    assert.deepEqual(
        Array.from(pool.films,f => f.id),
        [1000000000041]
    );
});

test("pool: accepts matching multinational series", async () => {
    const {api,window} = harness();

    window.KGSeries.discover = async () => ({
        total_pages:1,
        total_results:1,
        results:[
            film({
                origin_country:["US","JP"],
                genre_ids:[35,16]
            })
        ]
    });

    const pool = await api.surprisePool("JP",{
        g:"16",
        seriesSurprise:"light"
    });

    assert.equal(pool.films.length,1);
});

test("pool: five-page limit and deduplication", async () => {
    const {api,window} = harness();
    const pages = [];

    window.KGSeries.discover = async p => {
        pages.push(p.page);

        return {
            total_pages:20,
            total_results:400,
            results:[
                film(),
                film({id:1000000000100+p.page})
            ]
        };
    };

    const pool = await api.surprisePool("JP",{
        g:"16",
        seriesSurprise:"light"
    });

    assert.deepEqual(
        pages.sort((a,b) => a-b),
        [1,2,3,4,5]
    );

    assert.equal(pool.films.length,6);

    assert.equal(
        new Set(pool.films.map(f => f.id)).size,
        6
    );
});

test("pool: all rejected rows produce null", async () => {
    const {api,window} = harness();

    window.KGSeries.discover = async () => ({
        total_pages:1,
        total_results:2,
        results:[
            film({vote_average:4}),
            film({vote_count:1})
        ]
    });

    assert.equal(
        await api.surprisePool("JP",{
            g:"16",
            seriesSurprise:"light"
        }),
        null
    );
});

test("pool: first-page network failure propagates", async () => {
    const {api,window} = harness();

    window.KGSeries.discover = async () => {
        throw new Error("HTTP 503");
    };

    await assert.rejects(
        api.surprisePool("JP",{
            g:"16",
            seriesSurprise:"light"
        }),
        /HTTP 503/
    );
});

test("pool: subsequent-page network failure propagates", async () => {
    const {api,window} = harness();

    window.KGSeries.discover = async p => {
        if (p.page === 2) {
            throw new Error("HTTP 503");
        }

        return {
            total_pages:2,
            total_results:2,
            results:[film()]
        };
    };

    await assert.rejects(
        api.surprisePool("JP",{
            g:"16",
            seriesSurprise:"find"
        }),
        /HTTP 503/
    );
});
