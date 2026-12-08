const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");

const read = file =>
    fs.readFileSync(path.join(root,file),"utf8");

const plain = value =>
    JSON.parse(JSON.stringify(value));

const context = {
    window:{
        addEventListener(){}
    },
    document:{
        addEventListener(){}
    }
};

for(const file of [
    "mood-vibe-additions.js",
    "mood-page.js"
]){
    vm.runInNewContext(
        read(file),
        context,
        {filename:file}
    );
}

const api = context.window.KGMoodVibeAdditions;

const runtimeOptions =
    context.window.KGMoodPage.runtimeOptions;

const baseMovies = [
    "wine",
    "mindfuck",
    "adrenaline",
    "melancholy",
    "sunshine",
    "slow-evening",
    "mystery",
    "fantasy",
    "laughs",
    "animation"
];

const movieContracts = [
    [
        "catharsis","US GB FR JP","18",
        "grief|mourning"
    ],
    [
        "chemistry","US FR KR GB","10749",""
    ],
    [
        "goosebumps","US GB JP ES","27",
        "haunted house|ghost|psychological horror"
    ],
    [
        "roadtrip","US FR DE AU","18|35|12",
        "road trip"
    ],
    [
        "awkward-comedy","GB US FR SE","35",
        "dark comedy|black humor|satire"
    ],
    [
        "deep-space","US GB CA JP","878",
        "space travel|astronaut|space station|first contact"
    ],
    [
        "last-second","US GB KR FR","53",
        "race against time|hostage|countdown"
    ]
];

const seriesContracts = [
    [
        "season-case","GB SE DK KR US","9648|80",""
    ],
    [
        "familiar-faces","US GB CA AU KR","35|10751",""
    ],
    [
        "rewind-time","US GB DE KR JP","10765",
        "time travel|time loop|parallel universe"
    ],
    [
        "night-shift","US GB KR CA","18",
        "hospital|medical drama|emergency room"
    ],
    [
        "palace-walls","GB KR CN TR US","18|10768",
        "palace|royalty|royal family|power struggle"
    ],
    [
        "long-romance","KR TR JP US","18|35|10766",
        "romance|love triangle|forbidden love"
    ],
    [
        "locker-room","JP US GB KR","16|18|35",
        "sports|soccer|basketball"
    ],
    [
        "after-midnight","US FR KR ES GB","80|9648",
        "organized crime|drug cartel|mafia|gangster"
    ],
    [
        "alien-signal","US GB CA JP","10765",
        "alien|first contact|space travel|space exploration"
    ],
    [
        "growing-pains","GB US FR JP KR","18|35|16",
        "coming of age|high school"
    ],
    [
        "trust-no-one","US GB KR DE","9648|18|80",
        "psychological thriller|paranoia|conspiracy"
    ],
    [
        "after-apocalypse","US GB CA KR JP","10765|18|10759",
        "post-apocalyptic|apocalypse|survival"
    ],
    [
        "billion-dollar-game","US GB KR JP","18",
        "business|corporation|wealthy family"
    ],
    [
        "strange-town","US GB DE FR DK","9648|10765|18",
        "small town|mysterious disappearance|supernatural"
    ],
    [
        "another-era","GB US FR KR JP","18",
        "period drama|historical drama|aristocracy"
    ],
    [
        "under-oath","US GB KR JP","18|80",
        "lawyer|courtroom|legal drama"
    ],
    [
        "shift-at-limit","US GB KR CA","18|35",
        "workplace|restaurant|office"
    ],
    [
        "back-in-the-day","US GB DE KR FR","18|35",
        "1980s|1990s|1970s"
    ],
    [
        "beyond-reality","US GB CA KR JP","10765|9648",
        "supernatural|magic|mythology"
    ],
    [
        "behind-power","US GB FR DE KR","18|10768|80",
        "political thriller|political intrigue|espionage"
    ]
];

test("FT-04.07 exact mood catalogue identities",()=>{
    assert.deepEqual(
        plain(api.cards.map(card=>card.id)),
        movieContracts.map(row=>row[0])
    );

    assert.deepEqual(
        plain(api.seriesCards.map(card=>card.id)),
        seriesContracts.map(row=>row[0])
    );

    for(const file of [
        "mood-page.js",
        "mood-vibe-page.js"
    ]){
        const records = Array.from(
            read(file).matchAll(
                /\{id:"([^"]+)",icon:"[^"]+",image:"([^"]+)"/g
            )
        );

        assert.deepEqual(
            records.map(record=>record[1]),
            baseMovies
        );

        for(const record of records){
            assert.equal(
                record[2],
                `assets/vibes/${record[1]}.jpg`
            );
        }
    }

    assert.equal(
        new Set([
            ...baseMovies,
            ...api.cards.map(card=>card.id),
            ...api.seriesCards.map(card=>card.id)
        ]).size,
        37
    );
});

test("FT-04.07 all 37 referenced covers exist",()=>{
    const cards = [
        ...baseMovies.map(id=>({
            id,
            image:`assets/vibes/${id}.jpg`
        })),
        ...api.cards,
        ...api.seriesCards
    ];

    assert.equal(cards.length,37);

    for(const card of cards){
        assert.equal(
            card.image,
            `assets/vibes/${card.id}.jpg`
        );

        const file = path.join(root,card.image);

        assert.ok(fs.statSync(file).isFile(),card.id);
        assert.ok(fs.statSync(file).size>0,card.id);
    }
});

for(const [series,contracts] of [
    [false,movieContracts],
    [true,seriesContracts]
]){
    for(const [
        id,countries,genres,keywordText
    ] of contracts){

        test(
            `FT-04.07 ${series?"TV":"MOVIE"} ${id} filter contract`,
            async()=>{
                const cards =
                    series?api.seriesCards:api.cards;

                const card = cards.find(
                    item=>item.id===id
                );

                assert.ok(card,id);
                assert.ok(card.title);
                assert.ok(card.description);

                assert.deepEqual(
                    plain(card.countries),
                    countries.split(" ")
                );

                assert.equal(
                    card.genres.join("|"),
                    genres
                );

                const keywords =
                    keywordText?keywordText.split("|"):[];

                assert.deepEqual(
                    plain(card.keywords||[]),
                    keywords
                );

                const requests = [];

                const filters = await api.discoverFilters(
                    card,
                    async query=>{
                        requests.push(query);

                        return {
                            results:[
                                {
                                    id:100,
                                    name:query.toUpperCase()
                                },
                                {
                                    id:100,
                                    name:query
                                },
                                {
                                    id:101+keywords.indexOf(query),
                                    name:query
                                },
                                {
                                    id:900,
                                    name:query+" unrelated"
                                },
                                {
                                    id:"901",
                                    name:query
                                }
                            ]
                        };
                    },
                    series
                );

                assert.deepEqual(
                    requests,
                    keywords
                );

                const expected = {
                    with_genres:genres
                };

                if(series){
                    expected.without_genres =
                        "10763,10764,10767";
                }

                if(keywords.length){
                    expected.with_keywords = [
                        100,
                        ...keywords.map((_,i)=>101+i)
                    ].join("|");
                }

                assert.deepEqual(
                    plain(filters),
                    expected
                );
            }
        );
    }
}

const runtimeContracts = [
    [
        false,"any",
        [0,1,89,90,120,121,149,150,180],
        []
    ],
    [
        false,"short",
        [1,45,89],
        [-1,0,90,120,150]
    ],
    [
        false,"classic",
        [90,100,120],
        [0,89,121,149,150]
    ],
    [
        false,"epic",
        [150,151,180],
        [0,90,120,121,149]
    ],
    [
        true,"any",
        [0,1,30,31,60,61,120],
        []
    ],
    [
        true,"short",
        [1,15,30],
        [-1,0,31,60,61]
    ],
    [
        true,"classic",
        [31,45,60],
        [0,30,61,90]
    ],
    [
        true,"epic",
        [61,90,120],
        [0,1,30,60]
    ]
];

for(const [
    series,id,allowed,excluded
] of runtimeContracts){

    test(
        `FT-04.07 ${series?"TV":"MOVIE"} runtime ${id}`,
        ()=>{
            const options = runtimeOptions(series);

            assert.equal(options.length,4);

            const option = options.find(
                item=>item.id===id
            );

            assert.ok(option);

            for(const duration of allowed){
                assert.equal(
                    option.test(duration),
                    true,
                    `Allowed duration ${duration}`
                );
            }

            for(const duration of excluded){
                assert.equal(
                    option.test(duration),
                    false,
                    `Excluded duration ${duration}`
                );
            }
        }
    );
}

test("FT-04.07 missing exact keywords must not broaden results",async()=>{
    const card = api.cards.find(
        item=>item.id==="roadtrip"
    );

    await assert.rejects(
        api.discoverFilters(
            card,
            async()=>({
                results:[
                    {id:123,name:"road trip extra"},
                    {id:"456",name:"road trip"}
                ]
            }),
            false
        ),
        /TMDB не нашёл тематические метки/
    );
});

test("FT-04.07 keyword API failure remains observable",async()=>{
    const card = api.seriesCards.find(
        item=>item.id==="rewind-time"
    );

    await assert.rejects(
        api.discoverFilters(
            card,
            async()=>{
                throw new Error("Controlled keyword API failure");
            },
            true
        ),
        /Controlled keyword API failure/
    );
});
