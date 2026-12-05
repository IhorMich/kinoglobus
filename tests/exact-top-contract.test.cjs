const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(
    path.join(__dirname, "../exact-top.js"), "utf8"
);

function engine() {
    let now = 1800000000000;
    class Clock extends Date {
        constructor(...args) {
            super(...(args.length ? args : [now]));
        }
        static now() { return now; }
    }

    const window = {};

    vm.runInNewContext(source, {
        window, Date: Clock, Map, Set,
        Number, Math, Error
    });

    return {
        api: window.KGExactTop,
        advance: ms => { now += ms; }
    };
}

const film = (id, r = 8, v = 1000) => ({
    id, vote_average: r,
    vote_count: v, adult: false
});

function metadata(rows) {
    const r = rows.map(f => f.vote_average);
    const v = rows.map(f => f.vote_count);

    return {
        count: rows.length,
        valid: true,
        rMin: Math.min(...r),
        rMax: Math.max(...r),
        vMax: Math.max(...v),
        ratingDescending: r.every(
            (x,i) => !i || x <= r[i-1]
        ),
        votesDescending: v.every(
            (x,i) => !i || x <= v[i-1]
        )
    };
}

function catalogue(initial) {
    let rows = initial;
    const calls = [];

    return {
        calls,
        replace(next) { rows = next; },

        async fetchPage(q, options) {
            calls.push({...q});

            assert.equal(options.fresh, true);
            assert.equal(q.include_adult, "false");
            assert.ok(q.page >= 1 && q.page <= 500);

            const filtered = rows.filter(f =>
                f.vote_count >= Number(
                    q["vote_count.gte"] || 1
                ) &&
                f.vote_count <= Number(
                    q["vote_count.lte"] ?? Infinity
                ) &&
                f.vote_average >= Number(
                    q["vote_average.gte"] || 0
                ) &&
                f.vote_average <= Number(
                    q["vote_average.lte"] ?? 10
                )
            );

            const key = q.sort_by === "vote_count.desc"
                ? "vote_count" : "vote_average";

            filtered.sort((a,b) => b[key] - a[key]);

            const raw = filtered.slice(
                (q.page-1)*20, q.page*20
            );

            return {
                page: q.page,
                total_pages: Math.ceil(filtered.length/20),
                total_results: filtered.length,
                results: raw.map(f => ({...f})),
                _kgRankingPage: metadata(raw)
            };
        }
    };
}

function options(c, extra = {}) {
    return {
        params: {},
        fetchPage: c.fetchPage,
        allows: f => f.adult === false,
        ...extra
    };
}

test("01 independent weighted score constants", () => {
    const {api} = engine();

    assert.ok(Math.abs(
        api.score(film(1,10,800)) - 8.3
    ) < 1e-12);

    assert.ok(Math.abs(
        api.score(film(2,8,800)) - 7.3
    ) < 1e-12);

    assert.equal(api.score(film(3,6.6,100)), 6.6);
});

test("02 weighted score defeats raw rating", () => {
    const {api} = engine();

    assert.ok(
        api.score(film(1,8.5,10000)) >
        api.score(film(2,10,100))
    );
});

test("03 upper bound handles both sides of prior mean", () => {
    const {api} = engine();

    assert.equal(
        api.bound(9,100,1000),
        api.score(film(1,9,1000))
    );

    assert.equal(
        api.bound(4,100,1000),
        api.score(film(2,4,100))
    );
});

test("04 proof vote threshold", () => {
    const {api} = engine();

    assert.equal(api.proofVotes(8,10),560);
    assert.equal(api.proofVotes(6,10),1);
});

test("05 cache remains valid before five minutes", async () => {
    const h = engine();
    const c = catalogue([film(1)]);
    const o = options(c,{cacheKey:"ttl"});

    await h.api.search(o);
    const count = c.calls.length;

    h.advance(299999);

    assert.equal((await h.api.search(o)).winner.id,1);
    assert.equal(c.calls.length,count);
});

test("06 cache expires at exactly five minutes", async () => {
    const h = engine();
    const c = catalogue([film(1)]);
    const o = options(c,{cacheKey:"ttl"});

    await h.api.search(o);
    const count = c.calls.length;

    c.replace([film(2,9,2000)]);
    h.advance(300000);

    assert.equal((await h.api.search(o)).winner.id,2);
    assert.ok(c.calls.length > count);
});

test("07 empty cache expires and permits new result", async () => {
    const h = engine();
    const c = catalogue([]);
    const o = options(c,{cacheKey:"empty"});

    assert.equal(await h.api.search(o),null);

    c.replace([film(1)]);
    h.advance(299999);

    assert.equal(await h.api.search(o),null);

    h.advance(1);

    assert.equal((await h.api.search(o)).winner.id,1);
});

test("08 cached result array is isolated from caller", async () => {
    const {api} = engine();
    const c = catalogue([film(1)]);
    const o = options(c,{cacheKey:"array"});

    const first = await api.search(o);
    first.films.length = 0;

    const second = await api.search(o);

    assert.equal(second.films.length,1);
    assert.equal(second.winner.id,1);
});

test("09 cache rechecks catalogue permission", async () => {
    const {api} = engine();
    const c = catalogue([film(1)]);
    let allowed = true;

    const o = options(c,{
        cacheKey:"permission",
        allows: () => allowed
    });

    assert.equal((await api.search(o)).winner.id,1);
    const count = c.calls.length;

    allowed = false;

    assert.equal(await api.search(o),null);
    assert.ok(c.calls.length > count);
});

test("10 cache capacity evicts oldest entry", async () => {
    const {api} = engine();
    const c = catalogue([film(1)]);

    for (let i=0;i<129;i++) {
        await api.search(options(c,{
            cacheKey:"key-"+i
        }));
    }

    let count = c.calls.length;

    await api.search(options(c,{cacheKey:"key-128"}));
    assert.equal(c.calls.length,count);

    await api.search(options(c,{cacheKey:"key-0"}));
    assert.ok(c.calls.length > count);
});

test("11 failed search does not poison cache", async () => {
    const {api} = engine();
    const c = catalogue([film(1)]);

    await assert.rejects(api.search(options(c,{
        cacheKey:"retry",
        fetchPage: async () => {
            throw new Error("HTTP 503");
        }
    })),/HTTP 503/);

    const r = await api.search(options(c,{
        cacheKey:"retry"
    }));

    assert.equal(r.winner.id,1);
    assert.equal(r.exact,true);
});

test("12 timeout rejects unverified ranking", async () => {
    const h = engine();
    const c = catalogue([film(1)]);

    await assert.rejects(h.api.search(options(c,{
        timeoutMs:100,
        fetchPage:async (q,o) => {
            h.advance(101);
            return c.fetchPage(q,o);
        }
    })),e => e.code === "TOP_UNVERIFIED");
});

test("13 missing ranking metadata is rejected", async () => {
    const {api} = engine();
    const c = catalogue([film(1)]);

    await assert.rejects(api.search(options(c,{
        fetchPage:async(q,o) => {
            const d = await c.fetchPage(q,o);
            delete d._kgRankingPage;
            return d;
        }
    })),e => e.code === "TOP_UNVERIFIED");
});

test("14 mismatched response page is rejected", async () => {
    const {api} = engine();
    const c = catalogue([film(1)]);

    await assert.rejects(api.search(options(c,{
        fetchPage:async(q,o) => ({
            ...await c.fetchPage(q,o),
            page:q.page+1
        })
    })),e => e.code === "TOP_UNVERIFIED");
});

test("15 changed rating for known ID is rejected", async () => {
    const {api} = engine();
    const c = catalogue([film(1,8,1000)]);

    await assert.rejects(api.search(options(c,{
        fetchPage:async(q,o) => {
            if(q.sort_by === "vote_average.desc") {
                c.replace([film(1,9,1000)]);
            }
            return c.fetchPage(q,o);
        }
    })),e => e.code === "TOP_CATALOG_CHANGED");
});

test("16 local eligibility predicate excludes winner", async () => {
    const {api} = engine();
    const c = catalogue([
        film(1,10,10000),
        film(2,8,1000)
    ]);

    const r = await api.search(options(c,{
        matches:f => f.id !== 1
    }));

    assert.equal(r.winner.id,2);
    assert.ok(r.films.every(f => f.id !== 1));
});

test("17 no eligible candidates returns null", async () => {
    const {api} = engine();
    const c = catalogue([film(1)]);

    assert.equal(await api.search(options(c,{
        matches:() => false
    })),null);
});

test("18 result exposes verified score and request count", async () => {
    const {api} = engine();
    const c = catalogue([film(1,10,800)]);

    const r = await api.search(options(c));

    assert.equal(r.exact,true);
    assert.equal(r.checked,1);
    assert.equal(r.requests,c.calls.length);
    assert.equal(r.winner.id,1);
    assert.ok(Math.abs(r.weightedScore-8.3)<1e-12);
    assert.ok(Number.isFinite(Date.parse(r.calculatedAt)));
});
