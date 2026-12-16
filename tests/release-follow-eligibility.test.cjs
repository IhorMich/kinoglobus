"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");

const context = vm.createContext({
    console,
    Date,
    setTimeout,
    clearTimeout,
    uiText: value => value,
    interfaceLanguage: "ru",
    localStorage: {
        getItem: () => null,
        setItem: () => {
            throw new Error("Availability must not write storage");
        }
    },
    document: {
        addEventListener() {},
        querySelectorAll: () => []
    },
    window: {
        addEventListener() {},
        KGReleaseAlerts: {}
    }
});

for (const name of [
    "reminder-time.js",
    "reminder-options.js",
    "release-follow.js"
]) {
    vm.runInContext(
        fs.readFileSync(path.join(root, name), "utf8"),
        context,
        {filename: name}
    );
}

const canFollow = context.window.KGReleaseFollow.canFollow;
const now = new Date(2026, 11, 9, 12, 0, 0).getTime();

const cases = [
    ["Future movie", {
        kind:"movie", date:"2026-12-17"
    }, true],

    ["Released movie", {
        kind:"movie", date:"1968-05-10"
    }, false],

    ["Same-day date-only premiere", {
        kind:"movie", date:"2026-12-09"
    }, true],

    ["Same-day confirmed released movie", {
        kind:"movie", date:"2026-12-09",
        releaseStatus:"Released"
    }, false],

    ["Announced undated movie", {
        kind:"movie", date:"",
        releaseStatus:"Planned"
    }, true],

    ["Released undated movie", {
        kind:"movie", date:"",
        releaseStatus:"Released"
    }, false],

    ["Returning series with future episodes", {
        kind:"series", ended:false,
        dates:[{date:"2026-12-17"}]
    }, true],

    ["Returning series between seasons", {
        kind:"series", ended:false, dates:[]
    }, true],

    ["Completed series", {
        kind:"series", ended:true, dates:[]
    }, false],

    ["Completed series with only past episodes", {
        kind:"series", ended:true,
        dates:[{date:"2026-12-01"}]
    }, false],

    ["Completed series with unaired final episode", {
        kind:"series", ended:true,
        dates:[{date:"2026-12-17"}]
    }, true],

    ["Future individual episode", {
        kind:"episode", date:"2026-12-17"
    }, true],

    ["Released individual episode", {
        kind:"episode", date:"2026-12-01"
    }, false],

    ["Invalid episode date", {
        kind:"episode", date:"2026-02-30"
    }, false],

    ["Unknown item type", {
        kind:"person", date:"2026-12-17"
    }, false]
];

for (const [name,item,expected] of cases) {
    test(name, () => {
        const before = JSON.stringify(item);

        assert.equal(canFollow(item,now),expected);
        assert.equal(JSON.stringify(item),before);
    });
}

context.window.KGSeries = {
    isSeriesId: id => id >= 1000000000000,
    rawId: id => id - 1000000000000
};

const follow = context.window.KGReleaseFollow;

const movie = {
    id:910015,
    title:"Future movie",
    release_date:"2099-01-01"
};

const series = {
    id:1000000993041,
    title:"Series",
    status:"Returning Series"
};

test("BUTTON 01 future movie renders compact follow button",()=>{
    const html=follow.compactButton(movie);
    assert.match(html,/data-kg-follow="movie:910015"/);
    assert.match(html,/aria-pressed="false"/);
    assert.match(html,/data-follow-compact/);
});

test("BUTTON 02 released movie has no follow button",()=>{
    assert.equal(follow.compactButton({
        ...movie,
        release_date:"1968-05-10",
        status:"Released"
    }),"");
});

test("BUTTON 03 released movie without date is excluded",()=>{
    assert.equal(follow.compactButton({
        ...movie,
        release_date:"",
        status:"Released"
    }),"");
});

test("BUTTON 04 announced movie without date remains eligible",()=>{
    assert.match(follow.compactButton({
        ...movie,
        release_date:"",
        status:"Planned"
    }),/data-kg-follow/);
});

test("BUTTON 05 returning series remains eligible",()=>{
    assert.match(follow.compactButton(series),
        /data-kg-follow="series:993041"/);
});

test("BUTTON 06 completed series is excluded",()=>{
    assert.equal(follow.compactButton({
        ...series,status:"Ended"
    }),"");
});

test("BUTTON 07 canceled series is excluded",()=>{
    assert.equal(follow.compactButton({
        ...series,status:"Canceled"
    }),"");
});

test("BUTTON 08 future finale remains eligible",()=>{
    const html=follow.compactButton({
        ...series,status:"Ended",
        next_episode_to_air:{
            season_number:1,
            episode_number:5,
            air_date:"2099-01-01"
        }
    });
    assert.match(html,/data-kg-follow="series:993041"/);
});

test("BUTTON 09 past individual episode is excluded",()=>{
    assert.equal(follow.button(series,{
        episode_number:1,
        air_date:"1968-05-10"
    },1,true),"");
});

test("BUTTON 10 future individual episode remains eligible",()=>{
    assert.match(follow.button(series,{
        episode_number:2,
        air_date:"2099-01-01"
    },1,true),/data-kg-follow="episode:993041:1:2"/);
});

test("BUTTON 11 hydration changes eligibility",()=>{
    assert.match(follow.compactButton(series),/data-kg-follow/);
    const hydrated={...series,status:"Ended"};
    assert.equal(follow.compactButton(hydrated),"");
});

test("BUTTON 12 verified elapsed premiere is excluded",()=>{
    const at=now-60000;
    assert.equal(canFollow({
        kind:"movie",
        date:"2026-12-09",
        releaseMetadata:{
            date:"2026-12-09",
            precision:"exact",
            verified:true,
            source:"controlled-test",
            at
        }
    },now),false);
});


function exactRelease(at, verified=true) {
    return {
        date:"2026-12-09",
        precision:"exact",
        verified,
        source:"controlled-test-fixture",
        at
    };
}

test("BUTTON 13 verified future premiere remains eligible",()=>{
    const metadata=exactRelease(now+60000);

    assert.equal(
        context.window.KGReminderOptions.hasExactTime(metadata),
        true
    );

    assert.equal(canFollow({
        kind:"movie",
        date:metadata.date,
        releaseMetadata:metadata
    },now),true);
});

test("BUTTON 14 exact premiere at current instant is excluded",()=>{
    assert.equal(canFollow({
        kind:"movie",
        date:"2026-12-09",
        releaseMetadata:exactRelease(now)
    },now),false);
});

test("BUTTON 15 verified elapsed episode is excluded",()=>{
    assert.equal(canFollow({
        kind:"episode",
        date:"2026-12-09",
        releaseMetadata:exactRelease(now-60000)
    },now),false);
});

test("BUTTON 16 verified future episode remains eligible",()=>{
    assert.equal(canFollow({
        kind:"episode",
        date:"2026-12-09",
        releaseMetadata:exactRelease(now+60000)
    },now),true);
});

test("BUTTON 17 unverified elapsed timestamp cannot hide date-only premiere",()=>{
    assert.equal(canFollow({
        kind:"movie",
        date:"2026-12-09",
        releaseMetadata:exactRelease(now-60000,false)
    },now),true);
});

test("BUTTON 18 completed series with elapsed finale is excluded",()=>{
    assert.equal(canFollow({
        kind:"series",
        ended:true,
        dates:[{
            date:"2026-12-09",
            releaseMetadata:exactRelease(now-60000)
        }]
    },now),false);
});

test("BUTTON 19 completed series with future finale remains eligible",()=>{
    assert.equal(canFollow({
        kind:"series",
        ended:true,
        dates:[{
            date:"2026-12-09",
            releaseMetadata:exactRelease(now+60000)
        }]
    },now),true);
});

test("BUTTON 20 obsolete timestamp field is not verified metadata",()=>{
    const metadata=exactRelease(now-60000);

    metadata.timestamp=metadata.at;
    delete metadata.at;

    assert.equal(
        context.window.KGReminderOptions.hasExactTime(metadata),
        false
    );

    assert.equal(canFollow({
        kind:"movie",
        date:metadata.date,
        releaseMetadata:metadata
    },now),true);
});


// FT-12.06: local midnight versus verified release instant.
{
    const boundaryNow = new Date(
        2026,11,10,0,0,0
    ).getTime();

    const yesterday = "2026-12-09";
    const today = "2026-12-10";

    const metadata = (at,verified=true,date=yesterday)=>({
        date,
        precision:"exact",
        verified,
        source:"controlled-midnight-fixture",
        at
    });

    const future = metadata(boundaryNow+60000);
    const elapsed = metadata(boundaryNow-60000);
    const equal = metadata(boundaryNow);

    const row = releaseMetadata=>({
        date:yesterday,
        releaseMetadata
    });

    const series = releaseMetadata=>({
        kind:"series",
        ended:true,
        dates:[row(releaseMetadata)]
    });

    const boundaryCases = [
        ["01 future movie after local midnight",
            {kind:"movie",...row(future)},true],

        ["02 future episode after local midnight",
            {kind:"episode",...row(future)},true],

        ["03 future finale after local midnight",
            series(future),true],

        ["04 exact premiere at current instant",
            {kind:"movie",...row(equal)},false],

        ["05 elapsed exact episode",
            {kind:"episode",...row(elapsed)},false],

        ["06 elapsed exact finale",
            series(elapsed),false],

        ["07 yesterday date-only premiere",
            {kind:"movie",date:yesterday},false],

        ["08 today date-only premiere",
            {kind:"movie",date:today},true],

        ["09 unverified future timestamp yesterday",
            {kind:"movie",...row(
                metadata(boundaryNow+60000,false)
            )},false],

        ["10 mismatched metadata date",
            {kind:"movie",...row(
                metadata(boundaryNow+60000,true,today)
            )},false]
    ];

    for (const [name,item,expected] of boundaryCases) {
        test("MIDNIGHT "+name,()=>{
            const original=JSON.stringify(item);

            assert.equal(
                canFollow(item,boundaryNow),
                expected
            );

            assert.equal(
                JSON.stringify(item),
                original
            );
        });
    }
}
