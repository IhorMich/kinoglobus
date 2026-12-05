const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(
    "series-discovery.js","utf8"
);

const KEY = "kgSeries.emmy.recent.v1";

function film(id,year=2020,genre=18) {
    return {
        id,
        title:`Series ${id}`,
        title_en:`English ${id}`,
        original_title:`Original ${id}`,
        release_date:`${year}-01-01`,
        genre_ids:[genre],
        adult:false,
        vote_average:8,
        vote_count:1000
    };
}

function setup(options={}) {
    const storage = new Map();
    const watched = new Set(options.watched || []);
    const entries = options.entries || [];

    if (options.recent !== undefined) {
        storage.set(
            KEY,
            JSON.stringify(options.recent)
        );
    }

    const context = {
        window:{
            KGEmmyWinners:{entries},
            KGSeries:{
                normalize:f=>({...f}),
                isWatched:id=>watched.has(id),
                rawId:id=>id
            }
        },
        filmLocale:options.locale || "ru-RU",
        movieCatalog:{
            allows:f=>f.adult !== true
        },
        localStorage:{
            getItem:key=>storage.get(key) ?? null,
            setItem:(key,value)=>storage.set(key,value)
        },
        pick:items=>items[0],
        shuffle:items=>[...items],
        uiText:(text,params={})=>
            text.replace(
                /\{(\w+)\}/g,
                (_,key)=>String(params[key] ?? "")
            )
    };

    vm.createContext(context);

    vm.runInContext(source,context,{
        filename:"series-discovery.js"
    });

    return {
        api:context.window.KGSeriesDiscovery,
        storage,
        watched
    };
}

const ids = rows=>Array.from(rows,f=>f.id);

test("01 Loads listed Emmy winners",async()=>{
    const awards = [{category:"drama",year:2024}];

    const {api} = setup({
        entries:[
            {id:1,film:film(1),awards},
            {id:2,film:film(2),awards}
        ]
    });

    const rows = await api.emmySeries();

    assert.deepEqual(ids(rows),[1,2]);
    assert.equal(rows[0]._emmyAwards[0].year,2024);
});

test("02 Skips missing snapshots",async()=>{
    const {api} = setup({
        entries:[
            {id:1,film:null},
            {id:2,film:film(2)}
        ]
    });

    assert.deepEqual(
        ids(await api.emmySeries()),[2]
    );
});

test("03 Applies catalog guard",async()=>{
    const {api} = setup({
        entries:[
            {id:1,film:{...film(1),adult:true}},
            {id:2,film:film(2)}
        ]
    });

    assert.deepEqual(
        ids(await api.emmySeries()),[2]
    );
});

test("04 Preserves Russian title",async()=>{
    const {api} = setup({
        entries:[
            {id:1,film:{...film(1),title:"Сериал"}}
        ]
    });

    assert.equal(
        (await api.emmySeries())[0].title,
        "Сериал"
    );
});

test("05 Uses English title",async()=>{
    const {api} = setup({
        locale:"en-US",
        entries:[{id:1,film:film(1)}]
    });

    assert.equal(
        (await api.emmySeries())[0].title,
        "English 1"
    );
});

test("06 Falls back to original title",async()=>{
    const {api} = setup({
        locale:"en-US",
        entries:[
            {
                id:1,
                film:{...film(1),title_en:""}
            }
        ]
    });

    assert.equal(
        (await api.emmySeries())[0].title,
        "Original 1"
    );
});

test("07 Excludes watched series",()=>{
    const {api} = setup({watched:[1,3]});

    assert.deepEqual(
        ids(api.candidates([
            film(1),film(2),film(3)
        ])),
        [2]
    );
});

test("08 All watched produces empty pool",()=>{
    const {api} = setup({watched:[1,2]});

    assert.equal(
        api.candidates([film(1),film(2)]).length,
        0
    );
});

test("09 Empty input produces empty pool",()=>{
    const {api} = setup();
    assert.equal(api.candidates([]).length,0);
});

test("10 Avoids recent recommendations",()=>{
    const {api} = setup({recent:[1,2]});

    assert.deepEqual(
        ids(api.candidates([
            film(1),film(2),film(3)
        ])),
        [3]
    );
});

test("11 Recent pool exhaustion permits reuse",()=>{
    const {api} = setup({recent:[1,2]});

    assert.deepEqual(
        ids(api.candidates([
            film(1),film(2)
        ])).sort(),
        [1,2]
    );
});

test("12 Reuse still excludes watched series",()=>{
    const {api} = setup({
        recent:[1,2],
        watched:[1]
    });

    assert.deepEqual(
        ids(api.candidates([
            film(1),film(2)
        ])),
        [2]
    );
});

test("13 Prefers a different decade",()=>{
    const {api} = setup({recent:[1]});

    const rows = api.candidates([
        film(1,2020),
        film(2,2021),
        film(3,1995)
    ]);

    assert.equal(rows[0].id,3);
});

test("14 Prefers a different primary genre",()=>{
    const {api} = setup({recent:[1]});

    const rows = api.candidates([
        film(1,2020,18),
        film(2,2021,18),
        film(3,2022,35)
    ]);

    assert.equal(rows[0].id,3);
});

test("15 Candidate pool has no duplicate winner",()=>{
    const {api} = setup();

    const result = ids(api.candidates([
        film(1),film(2),film(3)
    ]));

    assert.equal(result.length,3);
    assert.equal(new Set(result).size,3);
});

test("16 Remembers successful recommendation",()=>{
    const {api,storage} = setup();

    api.remember(42);

    assert.deepEqual(
        JSON.parse(storage.get(KEY)),
        [42]
    );
});

test("17 Remember moves existing ID to end",()=>{
    const {api,storage} = setup({
        recent:[1,2,3]
    });

    api.remember(2);

    assert.deepEqual(
        JSON.parse(storage.get(KEY)),
        [1,3,2]
    );
});

test("18 Recent history limited to 30 IDs",()=>{
    const {api,storage} = setup({
        recent:Array.from(
            {length:30},(_,i)=>i+1
        )
    });

    api.remember(31);

    assert.deepEqual(
        JSON.parse(storage.get(KEY)),
        Array.from({length:30},(_,i)=>i+2)
    );
});

test("19 Corrupted history does not crash",()=>{
    const {api,storage} = setup();

    storage.set(KEY,"{invalid json");

    assert.deepEqual(
        ids(api.candidates([film(1)])),
        [1]
    );

    api.remember(1);

    assert.deepEqual(
        JSON.parse(storage.get(KEY)),
        [1]
    );
});

test("20 Invalid history IDs are ignored",()=>{
    const {api,storage} = setup({
        recent:[1,"2",null,2.5,3]
    });

    api.remember(4);

    assert.deepEqual(
        JSON.parse(storage.get(KEY)),
        [1,3,4]
    );
});

test("21 Main award preferred over acting award",()=>{
    const {api} = setup();

    const text = api.awardText({
        ...film(1),
        _emmyAwards:[
            {category:"drama",year:2020},
            {category:"acting",year:2021}
        ]
    });

    assert.equal(
        text,
        "Эмми · Лучший драматический сериал · 2020"
    );
});

test("22 Award season is included",()=>{
    const {api} = setup();

    assert.equal(
        api.awardText({
            ...film(1),
            _emmyAwards:[
                {
                    category:"comedy",
                    year:2024,
                    season:3
                }
            ]
        }),
        "Эмми · Лучший комедийный сериал · 2024 · Сезон 3"
    );
});

test("23 Award metadata falls back to registry",()=>{
    const {api} = setup({
        entries:[
            {
                id:1,
                film:film(1),
                awards:[
                    {category:"writing",year:2022}
                ]
            }
        ]
    });

    assert.equal(
        api.awardText(film(1)),
        "Эмми · Награда за сценарий · 2022"
    );
});

test("24 Missing award uses generic label",()=>{
    const {api} = setup();

    assert.equal(
        api.awardText(film(1)),
        "Лауреат «Эмми»"
    );
});
