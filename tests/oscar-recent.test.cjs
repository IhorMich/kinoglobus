"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {loadLocale} = require("./helpers/interface-locale-contract.cjs");
const {test} = require("node:test");

const html = fs.readFileSync("index.html","utf8");

const start = html.indexOf(
    'const OSCAR_LIST="101353";'
);

const end = html.indexOf(
    "async function spin(countryCode",start
);

assert.ok(start >= 0 && end > start);

const errorStart = html.indexOf("function tmdbRequestErrorText(");
const errorEnd = html.indexOf("async function spinTop(){", errorStart);
assert.ok(errorStart >= 0 && errorEnd > errorStart);

const source = html.slice(errorStart, errorEnd) + html.slice(start, end);
const russianCopy = loadLocale().render;

const KEY = "kgMovie.oscar.recent.v1";
const EMMY = "kgSeries.emmy.recent.v1";

const winners = [
    581734,776503,545611,
    872585,1064213,1054867
];

const film = (id,extra={}) => ({
    id,
    title:`Movie ${id}`,
    original_title:`Movie ${id}`,
    release_date:"2020-01-01",
    poster_path:`/${id}.jpg`,
    origin_country:["US"],
    genre_ids:[18],
    vote_average:8,
    vote_count:1000,
    adult:false,
    media_type:"movie",
    ...extra
});

const ids = rows => Array.from(rows,f=>f.id);

const response = (data,status=200) => ({
    status,
    ok:status>=200 && status<300,
    json:async()=>data
});

function setup(options={}) {
    const storage = options.storage || new Map();
    const seen = new Set(options.seen || []);
    const events = [];
    const presented = [];
    const calls = [];

    const elements = {
        go:{disabled:false},
        err:{textContent:""}
    };

    const rows = options.rows ||
        winners.map(id=>film(id));

    let listFailure = !!options.listFailure;
    let presentationFailure =
        !!options.presentationFailure;

    const context = {
        window:{
            KGSeries:{active:!!options.tv},
            KGSeriesDiscovery:{
                spinEmmy:async()=>{
                    events.push("emmy");
                }
            }
        },

        localStorage:{
            getItem:key=>{
                if(options.readFailure)
                    throw new Error("Read denied");

                return storage.get(key) ?? null;
            },

            setItem:(key,value)=>{
                if(options.writeFailure)
                    throw new Error("Write denied");

                storage.set(key,String(value));
            }
        },

        seen,
        apiKey:"test-key",
        filmLocale:"ru-RU",
        URLSearchParams,

        movieCatalog:{
            request:async url=>{
                const u = new URL(url);

                calls.push(u.pathname);

                if(u.pathname==="/3/list/101353"){
                    return listFailure
                        ? response({},503)
                        : response({
                            total_pages:1,
                            items:rows
                        });
                }

                const id = Number(
                    u.pathname.split("/").at(-1)
                );

                return response(
                    film(id,{genres:[{id:18}]})
                );
            }
        },

        localizeFilmListItem:f=>({...f}),
        filmSynopsis:s=>s,
        rouletteAllows:f=>f.adult!==true,

        pick:items=>items[0],
        shuffle:items=>[...items],

        $:id=>elements[id],
        uiText:russianCopy,
        audio:()=>{},
        showKeyUi:()=>{},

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
            if(presentationFailure)
                throw new Error("Presentation failed");

            if(options.onPresent)
                options.onPresent(storage);

            presented.push(args);
        }
    };

    vm.createContext(context);

    vm.runInContext(
        source + `
        this.api={
            OSCAR_RECENT_KEY,
            oscarRecentIds,
            rememberOscar,
            oscarCandidates,
            spinOscar
        };
        `,
        context
    );

    return {
        api:context.api,
        storage,
        seen,
        events,
        presented,
        calls,
        elements,

        history:()=>Array.from(
            context.api.oscarRecentIds()
        ),

        selected:()=>presented.map(
            args=>args[2].id
        ),

        recover:()=>{
            listFailure=false;
            presentationFailure=false;
        }
    };
}

function check(name,fn){
    test(name,fn);
}

    // HISTORY: 9 checks

    check("01 Independent Oscar storage key",()=>{
        const s=setup();

        assert.equal(
            s.api.OSCAR_RECENT_KEY,KEY
        );

        assert.notEqual(KEY,EMMY);
    });

    check("02 Missing history returns empty",()=>{
        assert.deepEqual(setup().history(),[]);
    });

    check("03 Invalid JSON returns empty",()=>{
        const s=setup();

        s.storage.set(KEY,"broken-json");

        assert.deepEqual(s.history(),[]);
    });

    check("04 Non-array history returns empty",()=>{
        const s=setup();

        s.storage.set(KEY,'{"id":1}');

        assert.deepEqual(s.history(),[]);
    });

    check("05 Invalid history IDs excluded",()=>{
        const s=setup();

        s.storage.set(KEY,JSON.stringify([
            1,"2",null,3.5,{},true,4,
            Number.MAX_SAFE_INTEGER+1
        ]));

        assert.deepEqual(s.history(),[1,4]);
    });

    check("06 Reading history capped at 30",()=>{
        const s=setup();

        s.storage.set(KEY,JSON.stringify(
            Array.from({length:40},(_,i)=>i+1)
        ));

        assert.deepEqual(
            s.history(),
            Array.from({length:30},(_,i)=>i+11)
        );
    });

    check("07 Remember stores valid ID",()=>{
        const s=setup();

        s.api.rememberOscar(101);

        assert.deepEqual(s.history(),[101]);

        assert.equal(
            s.storage.get(KEY),"[101]"
        );
    });

    check("08 Remember moves existing ID to end",()=>{
        const s=setup();

        s.storage.set(KEY,"[1,2,1,3]");

        s.api.rememberOscar(1);

        assert.deepEqual(s.history(),[2,3,1]);
    });

    check("09 Writing history capped at 30",()=>{
        const s=setup();

        for(let i=1;i<=40;i++)
            s.api.rememberOscar(i);

        assert.deepEqual(
            s.history(),
            Array.from({length:30},(_,i)=>i+11)
        );

        assert.equal(
            JSON.parse(s.storage.get(KEY)).length,30
        );
    });

    // CANDIDATES: 6 checks

    check("10 Watched movies excluded",()=>{
        const s=setup({seen:[1]});

        assert.deepEqual(
            ids(s.api.oscarCandidates([
                film(1),film(2),film(3)
            ])),
            [2,3]
        );
    });

    check("11 Existing selection guard preserved",()=>{
        const s=setup();

        assert.deepEqual(
            ids(s.api.oscarCandidates([
                film(1,{adult:true}),film(2)
            ])),
            [2]
        );
    });

    check("12 Recent recommendations excluded",()=>{
        const s=setup();

        s.storage.set(KEY,"[1,2]");

        assert.deepEqual(
            ids(s.api.oscarCandidates([
                film(1),film(2),film(3)
            ])),
            [3]
        );
    });

    check("13 Unused candidates retain priority",()=>{
        const s=setup();

        s.storage.set(KEY,"[2]");

        assert.deepEqual(
            ids(s.api.oscarCandidates([
                film(1),film(2),film(3)
            ])),
            [1,3]
        );
    });

    check("14 Exhausted recent pool allows reuse",()=>{
        const s=setup({seen:[1]});

        s.storage.set(KEY,"[1,2,3]");

        assert.deepEqual(
            ids(s.api.oscarCandidates([
                film(1),film(2),film(3),
                film(4,{adult:true})
            ])),
            [2,3]
        );
    });

    check("15 Fully watched pool remains empty",()=>{
        const s=setup({seen:[1,2]});

        s.storage.set(KEY,"[1,2]");

        assert.deepEqual(
            ids(s.api.oscarCandidates([
                film(1),film(2)
            ])),
            []
        );
    });

    // INTEGRATION: 8 checks

    check("16 Invalid IDs do not modify storage",()=>{
        const s=setup();

        s.storage.set(KEY,"[1]");

        for(const id of [
            undefined,null,"2",2.5,NaN,
            Number.MAX_SAFE_INTEGER+1
        ]){
            s.api.rememberOscar(id);
        }

        assert.equal(s.storage.get(KEY),"[1]");
    });

    check("17 Storage failures remain safe",()=>{
        const reader=setup({readFailure:true});
        const writer=setup({writeFailure:true});

        assert.deepEqual(reader.history(),[]);

        assert.doesNotThrow(
            ()=>writer.api.rememberOscar(1)
        );

        assert.deepEqual(
            ids(reader.api.oscarCandidates([film(1)])),
            [1]
        );
    });

    check("18 History survives new application context",()=>{
        const first=setup();

        first.api.rememberOscar(101);

        const second=setup({
            storage:first.storage
        });

        assert.deepEqual(second.history(),[101]);

        assert.deepEqual(
            ids(second.api.oscarCandidates([
                film(101),film(102)
            ])),
            [102]
        );
    });

    check("19 Emmy history and delegation remain independent",async()=>{
        const storage=new Map([
            [EMMY,"[1000000004259]"],
            [KEY,"[101]"]
        ]);

        const movie=setup({storage});

        movie.api.rememberOscar(102);

        assert.equal(
            storage.get(EMMY),"[1000000004259]"
        );

        const tv=setup({storage,tv:true});

        await tv.api.spinOscar();

        assert.deepEqual(tv.events,["emmy"]);

        assert.equal(tv.calls.length,0);

        assert.equal(
            storage.get(KEY),"[101,102]"
        );
    });

    check("20 Success remembered only after presentation",async()=>{
        const s=setup({
            onPresent:storage=>{
                assert.equal(
                    storage.has(KEY),false
                );
            }
        });

        await s.api.spinOscar();

        assert.deepEqual(
            s.selected(),[winners[0]]
        );

        assert.deepEqual(
            s.history(),[winners[0]]
        );

        assert.equal(s.seen.size,0);

        assert.equal(
            s.elements.err.textContent,""
        );

        assert.equal(
            s.elements.go.disabled,false
        );
    });

    check("21 Repeated launches avoid recent winners",async()=>{
        const s=setup({
            seen:[winners[0]]
        });

        for(let i=0;i<5;i++)
            await s.api.spinOscar();

        assert.deepEqual(
            s.selected(),winners.slice(1)
        );

        assert.deepEqual(
            s.history(),winners.slice(1)
        );

        await s.api.spinOscar();

        assert.equal(
            s.selected().at(-1),winners[1]
        );

        assert.deepEqual(
            s.history(),[
                ...winners.slice(2),winners[1]
            ]
        );

        assert.deepEqual(
            Array.from(s.seen),[winners[0]]
        );
    });

    check("22 Failed presentation preserves history and allows retry",async()=>{
        const s=setup({
            presentationFailure:true
        });

        s.storage.set(KEY,JSON.stringify([
            winners[0]
        ]));

        await s.api.spinOscar();

        assert.deepEqual(
            s.history(),[winners[0]]
        );

        assert.equal(s.presented.length,0);

        assert.equal(
            s.elements.err.textContent,
            "Список лауреатов недоступен, попробуйте ещё раз."
        );

        assert.equal(
            s.elements.go.disabled,false
        );

        assert.deepEqual(
            s.events.slice(-2),
            ["abort","unlock"]
        );

        s.recover();

        await s.api.spinOscar();

        assert.deepEqual(
            s.selected(),[winners[1]]
        );

        assert.deepEqual(
            s.history(),winners.slice(0,2)
        );

        assert.equal(
            s.elements.err.textContent,""
        );
    });

    check("23 Network failure and watched exhaustion preserve history",async()=>{
        const s=setup({listFailure:true});

        s.storage.set(KEY,"[101]");

        await s.api.spinOscar();

        assert.deepEqual(s.history(),[101]);

        assert.equal(s.presented.length,0);

        assert.match(
            s.elements.err.textContent,
            /недоступен/
        );

        assert.equal(
            s.elements.go.disabled,false
        );

        s.recover();

        await s.api.spinOscar();

        assert.deepEqual(
            s.history(),[101,winners[0]]
        );

        const exhausted=setup({
            seen:winners
        });

        exhausted.storage.set(KEY,"[101]");

        await exhausted.api.spinOscar();

        assert.deepEqual(
            exhausted.history(),[101]
        );

        assert.equal(
            exhausted.presented.length,0
        );

        assert.match(
            exhausted.elements.err.textContent,
            /уже в истории/
        );

        assert.equal(
            exhausted.elements.go.disabled,false
        );

        assert.deepEqual(
            exhausted.events.slice(-2),
            ["abort","unlock"]
        );
    });


