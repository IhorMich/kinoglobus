const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {loadLocale} = require("./helpers/interface-locale-contract.cjs");

const html = fs.readFileSync("index.html","utf8");
const start = html.indexOf('const OSCAR_LIST="101353";');
const end = html.indexOf("async function spin(countryCode",start);

assert.ok(start >= 0 && end > start);

const errorStart = html.indexOf("function tmdbRequestErrorText(");
const errorEnd = html.indexOf("async function spinTop(){", errorStart);
assert.ok(errorStart >= 0 && errorEnd > errorStart);

const source = html.slice(errorStart, errorEnd) + html.slice(start, end);
const russianCopy = loadLocale().render;
const englishCopy = loadLocale(JSON.stringify("en")).render;
const RECENT = [
    581734,776503,545611,
    872585,1064213,1054867
];

function film(id,extra={}) {
    return {
        id,
        title:`Movie ${id}`,
        original_title:`Original ${id}`,
        release_date:"2020-01-01",
        poster_path:`/${id}.jpg`,
        media_type:"movie",
        adult:false,
        vote_average:8,
        vote_count:1000,
        origin_country:["US"],
        ...extra
    };
}

function response(data,status=200) {
    return {
        status,
        ok:status>=200 && status<300,
        json:async()=>data
    };
}

function setup(options={}) {
    const calls = [];
    const presented = [];
    const events = [];
    const seen = new Set(options.seen || []);
    const elements = {
        go:{disabled:!!options.busy},
        err:{textContent:""}
    };

    let activePages=0;
    let peakPages=0;

    const defaultPage = {
        total_pages:1,
        items:RECENT.map(id=>film(id))
    };

    const context = {
        window:{
            KGSeries:{active:!!options.tv},
            KGSeriesDiscovery:{
                spinEmmy:async()=>events.push("emmy")
            }
        },
        apiKey:options.noKey?"":"test-key",
        filmLocale:options.locale || "ru-RU",
        URLSearchParams,
        movieCatalog:{
            request:async url=>{
                const u=new URL(url);
                const page=Number(u.searchParams.get("page")||1);

                calls.push({
                    path:u.pathname,
                    page,
                    language:u.searchParams.get("language")
                });

                if(u.pathname==="/3/list/101353"){
                    activePages++;
                    peakPages=Math.max(peakPages,activePages);
                    try {
                        await new Promise(r=>setImmediate(r));
                        return options.list
                            ? await options.list(page)
                            : response(defaultPage);
                    } finally {
                        activePages--;
                    }
                }

                const id=Number(u.pathname.split("/").at(-1));

                return options.detail
                    ? await options.detail(id)
                    : response(film(id,{
                        genres:[{id:18}]
                    }));
            }
        },
        localizeFilmListItem:f=>({...f}),
        filmSynopsis:s=>s,
        seen,
        rouletteAllows:f=>f.adult!==true,
        pick:items=>items[0],
        shuffle:items=>[...items],
        $:id=>elements[id],
        uiText:options.interfaceLocale === "en" ? englishCopy : russianCopy,
        audio:()=>events.push("audio"),
        showKeyUi:()=>events.push("key"),
        lockSpin:()=>{
            elements.go.disabled=true;
            events.push("lock");
        },
        unlockSpin:()=>{
            elements.go.disabled=false;
            events.push("unlock");
        },
        reelStart:()=>events.push("start"),
        reelAbort:()=>events.push("abort"),
        presentFilmSearchResult:async(...args)=>{
            if(options.presentError)
                throw new Error("Presentation failed");
            presented.push(args);
        }
    };

    vm.createContext(context);

    vm.runInContext(
        source+"\nthis.api={oscarFilms,spinOscar};",
        context
    );

    return {
        api:context.api,
        calls,
        presented,
        events,
        elements,
        peak:()=>peakPages
    };
}

const ids=rows=>Array.from(rows,f=>Number(f.id));
const base=()=>RECENT.map(id=>film(id));
const listCalls=s=>s.calls.filter(
    c=>c.path==="/3/list/101353"
);
const detailCalls=s=>s.calls.filter(
    c=>c.path.startsWith("/3/movie/")
);

test("01 Loads configured Oscar list",async()=>{
    const s=setup();
    assert.deepEqual(ids(await s.api.oscarFilms()),RECENT);
    assert.equal(listCalls(s).length,1);
});

test("02 Sends selected language",async()=>{
    const s=setup({locale:"en-US"});
    await s.api.oscarFilms();
    assert.equal(s.calls[0].language,"en-US");
});

test("03 Loads all declared pages",async()=>{
    const s=setup({
        list:p=>response({
            total_pages:3,
            items:[...base(),film(100+p)]
        })
    });
    const rows=await s.api.oscarFilms();
    assert.equal(rows.length,9);
    assert.deepEqual(
        listCalls(s).map(c=>c.page),[1,2,3]
    );
});

test("04 Caps pagination at eight pages",async()=>{
    const s=setup({
        list:p=>response({
            total_pages:20,
            items:[...base(),film(100+p)]
        })
    });
    await s.api.oscarFilms();
    assert.deepEqual(
        listCalls(s).map(c=>c.page),
        [1,2,3,4,5,6,7,8]
    );
});

test("05 Limits concurrent page requests",async()=>{
    const s=setup({
        list:p=>response({
            total_pages:8,
            items:[...base(),film(100+p)]
        })
    });
    await s.api.oscarFilms();
    assert.equal(s.peak(),4);
});

test("06 Deduplicates numeric and string IDs",async()=>{
    const s=setup({
        list:()=>response({
            items:[
                ...base(),
                film(100),
                film("100")
            ]
        })
    });
    const rows=await s.api.oscarFilms();
    assert.equal(rows.length,7);
    assert.equal(new Set(ids(rows)).size,7);
});

test("07 Excludes TV entries",async()=>{
    const s=setup({
        list:()=>response({
            items:[
                ...base(),
                film(100,{media_type:"tv"})
            ]
        })
    });
    assert.deepEqual(ids(await s.api.oscarFilms()),RECENT);
});

test("08 Ignores null and missing IDs",async()=>{
    const s=setup({
        list:()=>response({
            items:[...base(),null,{},film(0)]
        })
    });
    assert.deepEqual(ids(await s.api.oscarFilms()),RECENT);
});

test("09 Supplements six missing winners",async()=>{
    const s=setup({
        list:()=>response({items:[]})
    });
    assert.deepEqual(ids(await s.api.oscarFilms()),RECENT);
    assert.equal(detailCalls(s).length,6);
});

test("10 Does not reload existing winners",async()=>{
    const s=setup();
    await s.api.oscarFilms();
    assert.equal(detailCalls(s).length,0);
});

test("11 Repairs missing release date",async()=>{
    const s=setup({
        list:()=>response({
            items:[
                film(RECENT[0],{release_date:""}),
                ...base().slice(1)
            ]
        })
    });
    const rows=await s.api.oscarFilms();
    assert.equal(detailCalls(s).length,1);
    assert.equal(rows[0].release_date,"2020-01-01");
});

test("12 Converts supplemental genres",async()=>{
    const s=setup({
        list:()=>response({items:[]})
    });
    const rows=await s.api.oscarFilms();
    assert.deepEqual(Array.from(rows[0].genre_ids),[18]);
});

test("13 Caches complete successful list",async()=>{
    const s=setup();
    await s.api.oscarFilms();
    await s.api.oscarFilms();
    assert.equal(listCalls(s).length,1);
});

test("14 Partial failure remains usable",async()=>{
    const s=setup({
        list:()=>response({items:[film(100)]}),
        detail:id=>response(film(id),503)
    });
    assert.deepEqual(ids(await s.api.oscarFilms()),[100]);
});

test("15 Partial failure is not cached",async()=>{
    const s=setup({
        list:()=>response({items:[film(100)]}),
        detail:id=>response(film(id),503)
    });
    await s.api.oscarFilms();
    await s.api.oscarFilms();
    assert.equal(listCalls(s).length,2);
    assert.equal(detailCalls(s).length,12);
});

test("16 Rejects wrong supplemental identity",async()=>{
    const s=setup({
        list:()=>response({items:[film(100)]}),
        detail:id=>response(film(id+1))
    });
    assert.deepEqual(ids(await s.api.oscarFilms()),[100]);
});

test("17 Rejects supplemental missing date",async()=>{
    const s=setup({
        list:()=>response({items:[film(100)]}),
        detail:id=>response(film(id,{release_date:""}))
    });
    assert.deepEqual(ids(await s.api.oscarFilms()),[100]);
});

test("18 Completely empty list reports error",async()=>{
    const s=setup({
        list:()=>response({items:[]}),
        detail:()=>response({},503)
    });
    await assert.rejects(
        s.api.oscarFilms(),/Список лауреатов пуст/
    );
});

test("19 Unauthorized list reports key error",async()=>{
    const s=setup({
        list:()=>response({},401)
    });
    await assert.rejects(
        s.api.oscarFilms(),/Ключ не подошёл/
    );
});

test("20 Unavailable list reports network error",async()=>{
    const s=setup({
        list:()=>response({},503)
    });
    await assert.rejects(
        s.api.oscarFilms(),/Список лауреатов недоступен/
    );
});

test("21 Failed list can be retried",async()=>{
    let attempt=0;
    const s=setup({
        list:()=>++attempt===1
            ?response({},503)
            :response({items:base()})
    });
    await assert.rejects(s.api.oscarFilms());
    assert.deepEqual(ids(await s.api.oscarFilms()),RECENT);
    assert.equal(listCalls(s).length,2);
});

test("22 TV mode delegates to Emmy",async()=>{
    const s=setup({tv:true});
    await s.api.spinOscar();
    assert.deepEqual(s.events,["emmy"]);
    assert.equal(s.calls.length,0);
});

test("23 Busy interface prevents duplicate launch",async()=>{
    const s=setup({busy:true});
    await s.api.spinOscar();
    assert.equal(s.calls.length,0);
    assert.equal(s.presented.length,0);
});

test("24 Missing API key prevents request",async()=>{
    const s=setup({noKey:true});
    await s.api.spinOscar();
    assert.deepEqual(s.events,["key"]);
    assert.equal(s.calls.length,0);
    assert.match(s.elements.err.textContent,/ключ TMDB/);
});

test("25 Excludes watched winner",async()=>{
    const s=setup({seen:[RECENT[0]]});
    await s.api.spinOscar();
    assert.equal(s.presented[0][2].id,RECENT[1]);
});

test("26 Applies selection guard",async()=>{
    const s=setup({
        list:()=>response({
            items:[
                film(RECENT[0],{adult:true}),
                ...base().slice(1)
            ]
        })
    });
    await s.api.spinOscar();
    assert.equal(s.presented[0][2].id,RECENT[1]);
});

test("27 Exhausted history unlocks interface",async()=>{
    const s=setup({seen:RECENT});
    await s.api.spinOscar();
    assert.equal(s.presented.length,0);
    assert.match(s.elements.err.textContent,/уже в истории/);
    assert.equal(s.elements.go.disabled,false);
    assert.deepEqual(s.events.slice(-2),["abort","unlock"]);
});

test("28 Successful result carries Oscar metadata",async()=>{
    const s=setup();
    await s.api.spinOscar();
    const [cc,pool,winner,frameOnly]=s.presented[0];
    assert.equal(cc,"US");
    assert.equal(pool.oscar,true);
    assert.equal(pool.total,6);
    assert.equal(winner.id,RECENT[0]);
    assert.equal(pool.films.at(-1).id,winner.id);
    assert.equal(frameOnly,undefined);
    assert.equal(s.elements.go.disabled,false);
    assert.equal(s.elements.err.textContent,"");
});

test("29 Details update country and title",async()=>{
    const s=setup({
        detail:id=>response(film(id,{
            origin_country:[],
            production_countries:[{iso_3166_1:"GB"}],
            title:"Updated title",
            genres:[{id:35}]
        }))
    });
    await s.api.spinOscar();
    assert.equal(s.presented[0][0],"GB");
    assert.equal(s.presented[0][2].title,"Updated title");
    assert.deepEqual(
        Array.from(s.presented[0][2].genre_ids),[35]
    );
});

test("30 Optional detail failure uses snapshot",async()=>{
    const s=setup({
        detail:()=>response({},503)
    });
    await s.api.spinOscar();
    assert.equal(s.presented[0][2].id,RECENT[0]);
    assert.equal(s.elements.go.disabled,false);
});

test("31 List failure unlocks interface",async()=>{
    const s=setup({
        list:()=>response({},503)
    });
    await s.api.spinOscar();
    assert.equal(s.presented.length,0);
    assert.match(s.elements.err.textContent,/недоступен/);
    assert.equal(s.elements.go.disabled,false);
    assert.deepEqual(s.events.slice(-2),["abort","unlock"]);
});

test("32 Presentation failure unlocks interface",async()=>{
    for (const [interfaceLocale, expected] of [
        ["ru", "Список лауреатов недоступен, попробуйте ещё раз."],
        ["en", "Could not load the list of award winners. Try again."]
    ]) {
        const s=setup({presentError:true,interfaceLocale});
        await s.api.spinOscar();
        assert.equal(s.elements.err.textContent,expected);
        assert.equal(s.elements.go.disabled,false);
        assert.deepEqual(s.events.slice(-2),["abort","unlock"]);
    }
});

test("33 Reel has at most 40 fillers and one winner",async()=>{
    const s=setup({
        list:()=>response({
            items:[
                ...base(),
                ...Array.from({length:60},(_,i)=>film(200+i))
            ]
        })
    });
    await s.api.spinOscar();
    const [,pool,winner]=s.presented[0];
    assert.equal(pool.films.length,41);
    assert.equal(pool.films.filter(f=>f.id===winner.id).length,1);
    assert.equal(pool.films.at(-1).id,winner.id);
});

test("34 Successful retry clears previous error",async()=>{
    let attempt=0;
    const s=setup({
        list:()=>++attempt===1
            ?response({},503)
            :response({items:base()})
    });
    await s.api.spinOscar();
    assert.notEqual(s.elements.err.textContent,"");
    await s.api.spinOscar();
    assert.equal(s.elements.err.textContent,"");
    assert.equal(s.presented.length,1);
    assert.equal(s.elements.go.disabled,false);
});
