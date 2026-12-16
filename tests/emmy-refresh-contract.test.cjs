const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.join(__dirname, "../series-discovery.js"),
    "utf8"
);

function harness({posters = true, failures = 0} = {}) {
    const base = 1000000000000;
    const ids = [4259, 1048, 10151, 15562];
    const storage = new Map();
    const requests = [];
    const presented = [];
    const events = [];

    const nodes = {
        go: {disabled:false},
        err: {textContent:""}
    };

    const entries = ids.map(id => ({
        id,
        film:{
            id,
            adult:false,
            media_type:"tv",
            title:"Snapshot " + id,
            original_title:"Snapshot original " + id,
            release_date:"1950-01-01",
            poster_path:posters ? "/snapshot.jpg" : null,
            vote_average:7,
            vote_count:100,
            origin_country:["US"],
            genre_ids:[18]
        },
        awards:[{
            year:1955,
            category:"drama",
            isWinner:true
        }]
    }));

    const window = {
        KGEmmyWinners:{entries},
        KGSeries:{
            normalize:film=>({
                ...film,
                id:base + film.id
            }),
            rawId:id=>id >= base ? id-base : id,
            isWatched:()=>false
        }
    };

    const context = {
        window,
        filmLocale:"ru-RU",
        apiKey:"moven-test-key",
        localStorage:{
            getItem:key=>storage.get(key) ?? null,
            setItem:(key,value)=>storage.set(key,value)
        },
        movieCatalog:{
            allows:film=>film.adult === false
        },
        $:id=>nodes[id],
        uiText:(text,params={})=>
            text.replace(
                /\{(\w+)\}/g,
                (_,key)=>String(params[key] ?? "")
            ),
        pick:items=>items[0],
        shuffle:items=>Array.from(items),
        audio:()=>{},
        lockSpin:()=>{
            nodes.go.disabled=true;
            events.push("lock");
        },
        unlockSpin:()=>{
            nodes.go.disabled=false;
            events.push("unlock");
        },
        reelStart:()=>events.push("start"),
        reelAbort:()=>events.push("abort"),
        filmDetails:async id=>{
            requests.push(id);

            if(requests.length <= failures) {
                throw new Error("Controlled failure");
            }

            return {
                adult:false,
                title:"Fresh title",
                originalTitle:"Fresh original",
                release:"2020-06-15",
                posterPath:posters ? "/fresh.jpg" : null,
                votes:321,
                average:8.6
            };
        },
        presentFilmSearchResult:async(
            country,pool,film,preserve
        )=>{
            presented.push({
                country,pool,film,preserve
            });
        }
    };

    const html = fs.readFileSync(
        path.join(__dirname, "../index.html"), "utf8"
    );
    const start = html.indexOf("function tmdbRequestErrorText(");
    const end = html.indexOf("async function spinTop(){", start);
    assert.ok(start >= 0 && end > start);
    vm.runInNewContext(html.slice(start, end) + source, context);

    return {
        api:window.KGSeriesDiscovery,
        entries,
        requests,
        presented,
        events,
        nodes,
        history:()=>JSON.parse(
            storage.get("kgSeries.emmy.recent.v1") || "[]"
        )
    };
}

test("FT-04.06 fresh metadata preserves Emmy awards",async()=>{
    const h=harness();

    await h.api.spinEmmy();

    assert.equal(h.requests.length,1);
    assert.equal(h.presented.length,1);

    const {film,pool}=h.presented[0];

    assert.equal(film.title,"Fresh title");
    assert.equal(film.original_title,"Fresh original");
    assert.equal(film.release_date,"2020-06-15");
    assert.equal(film.poster_path,"/fresh.jpg");
    assert.equal(film.vote_count,321);
    assert.equal(film.vote_average,8.6);
    assert.equal(film._emmyAwards[0].year,1955);
    assert.equal(film._emmyAwards[0].category,"drama");
    assert.equal(pool.emmy,true);
    assert.equal(h.history()[0],film.id);
    assert.equal(h.nodes.go.disabled,false);
    assert.equal(h.entries[0].film.title,"Snapshot 4259");
});

test("FT-04.06 missing poster does not prevent presentation",async()=>{
    const h=harness({posters:false});

    await h.api.spinEmmy();

    assert.equal(h.requests.length,1);
    assert.equal(h.presented.length,1);
    assert.equal(h.presented[0].film.poster_path,null);
    assert.equal(h.presented[0].film.title,"Fresh title");
    assert.equal(h.presented[0].film._emmyAwards[0].year,1955);
    assert.equal(h.nodes.err.textContent,"");
    assert.equal(h.nodes.go.disabled,false);
});

test("FT-04.06 third candidate succeeds without fourth request",async()=>{
    const h=harness({failures:2});

    await h.api.spinEmmy();

    assert.equal(h.requests.length,3);
    assert.equal(new Set(h.requests).size,3);
    assert.equal(h.presented.length,1);
    assert.equal(h.presented[0].film.id,h.requests[2]);
    assert.deepEqual(h.history(),[h.requests[2]]);
    assert.equal(h.nodes.err.textContent,"");
    assert.equal(h.nodes.go.disabled,false);
});

test("FT-04.06 exhausted request budget preserves history",async()=>{
    const h=harness({failures:4});

    await h.api.spinEmmy();

    assert.equal(h.requests.length,3);
    assert.equal(h.presented.length,0);
    assert.deepEqual(h.history(),[]);
    assert.equal(h.nodes.err.textContent,"Не удалось загрузить лауреатов «Эмми». Повторите поиск.");
    assert.equal(h.nodes.go.disabled,false);
    assert.deepEqual(
        h.events,
        ["lock","start","abort","unlock"]
    );
});
