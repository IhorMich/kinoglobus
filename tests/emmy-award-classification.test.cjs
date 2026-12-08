const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = {
    window:{
        KGSeries:{
            rawId:id=>id >= 1e12 ? id-1e12 : id
        }
    },
    uiText:(text,params={})=>
        text.replace(
            /\{(\w+)\}/g,
            (_,key)=>String(params[key] ?? "")
        )
};

for(const file of [
    "emmy-winners.js",
    "series-discovery.js"
]){
    vm.runInNewContext(
        fs.readFileSync(
            path.join(__dirname,"..",file),
            "utf8"
        ),
        context
    );
}

const entries =
    context.window.KGEmmyWinners.entries;

const awardText =
    context.window.KGSeriesDiscovery.awardText;

for(const [title,year,sourceCategory,category] of [
    [
        "The George Gobel Show",1955,
        "Best Written Comedy Material","writing"
    ],
    [
        "Studio One",1955,
        "Best Written Dramatic Material","writing"
    ],
    [
        "Our Miss Brooks",1954,
        "Best Female Star Of Regular Series","acting"
    ],
    [
        "The Colgate Comedy Hour",1954,
        "Best Male Star Of Regular Series","acting"
    ]
]){
    test(`FT-04.06 classification: ${title}`,()=>{
        const series=entries.filter(
            entry=>entry.title===title
        );

        assert.equal(series.length,1);

        const awards=series[0].awards.filter(
            award=>award.year===year &&
            award.sourceCategory===sourceCategory
        );

        assert.equal(awards.length,1);
        assert.equal(awards[0].category,category);
        assert.equal(awards[0].isWinner,true);
    });
}

test("FT-04.06 Studio One uses genuine main award",()=>{
    assert.equal(
        awardText({id:1e12+4259}),
        "Эмми · Лучший драматический сериал · 1952"
    );
});

test("FT-04.06 Colgate shows individual award",()=>{
    assert.equal(
        awardText({id:1e12+1048}),
        "Эмми · Награда за актёрскую игру · 1954"
    );
});
