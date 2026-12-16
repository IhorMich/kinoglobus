"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const editorial=require("../daily-editorial.js");

const {
  addDays
}=require("../scripts/daily-editorial-calendar.cjs");

const html=fs.readFileSync(
  path.join(__dirname,"../index.html"),
  "utf8"
);

function existingFunction(name){

  const match=html.match(new RegExp(
    "^function "+name+
    "\\([^\\n]*\\)\\s*\\{[\\s\\S]*?^\\}",
    "m"
  ));

  assert.ok(
    match,"Missing existing selector: "+name
  );

  return match[0];
}

function selector(language){

  const context=vm.createContext({
    filmLanguage:language
  });

  vm.runInContext(
    existingFunction("filmTextLanguage")+
    "\n"+
    existingFunction("selectMovieText"),
    context
  );

  return context.selectMovieText;
}

function localize(type,date,language){

  return editorial.localize(
    editorial.get(type,date),
    language,
    selector(language)
  );
}

function translated(row,language,field){

  return row.translations.translations
    .find(entry=>
      entry.iso_639_1===language&&
      entry.data?.[field]?.trim()
    )?.data[field].trim()||"";
}

const day="2026-12-10";

test("All scheduled identities contain translations",()=>{

  let count=0;

  for(let i=0;i<367;i++){

    for(const type of ["movie","tv"]){

      const row=editorial.get(
        type,addDays(day,i)
      );

      assert.ok(row.translations);
      assert.ok(
        row.translations.translations.length
      );

      assert.ok(
        row.translations.translations.some(
          entry=>entry.data.overview
        )
      );

      count++;
    }
  }

  assert.equal(count,734);
});

test("Russian movie localization",()=>{

  const row=localize("movie",day,"ru");

  assert.equal(row.id,15774);
  assert.equal(row.titleLang,"ru");
  assert.equal(row.overviewLang,"ru");

  assert.equal(
    row.title,
    "Возвращение на Родину"
  );

  assert.equal(
    row.overview,
    translated(
      editorial.get("movie",day),
      "ru","overview"
    )
  );
});

test("English movie localization",()=>{

  const row=localize("movie",day,"en");

  assert.equal(row.id,15774);
  assert.equal(row.title,"Swades");
  assert.equal(row.titleLang,"en");
  assert.equal(row.overviewLang,"en");
  assert.ok(row.overview.trim());
});

test("Original movie title with available overview fallback",()=>{

  const row=localize("movie",day,"original");

  assert.equal(row.id,15774);
  assert.equal(row.title,"स्वदेस");
  assert.equal(row.titleLang,"hi");
  assert.equal(row.overviewLang,"en");
  assert.ok(row.overview.trim());
});

test("Russian TV title with Russian editorial overview",()=>{

  const row=localize("tv",day,"ru");

  assert.equal(row.id,96346);
  assert.equal(row.title,"Чёрная Луна");
  assert.equal(row.titleLang,"ru");
  assert.equal(row.overviewLang,"ru");
  assert.ok(row.overview.trim());
});

test("Missing English TV title preserves original identity and language",()=>{

  const row=localize("tv",day,"en");

  assert.equal(row.id,96346);
  assert.equal(row.title,"Luna Nera");
  assert.equal(row.titleLang,"it");
  assert.equal(row.overviewLang,"en");
});

test("Original Italian TV title and overview",()=>{

  const row=localize("tv",day,"original");

  assert.equal(row.id,96346);
  assert.equal(row.title,"Luna Nera");
  assert.equal(row.titleLang,"it");
  assert.equal(row.overviewLang,"it");

  assert.equal(
    row.overview,
    translated(
      editorial.get("tv",day),
      "it","overview"
    )
  );
});

test("English original title used when separate English translation is blank",()=>{

  const row=localize(
    "movie","2026-12-11","en"
  );

  assert.equal(row.id,639933);
  assert.equal(row.title,"The Northman");
  assert.equal(row.titleLang,"en");
});

test("All 2202 language selections preserve identity and artwork",()=>{

  let checked=0;

  const selectors=Object.fromEntries(
    ["ru","en","original"].map(
      language=>[language,selector(language)]
    )
  );

  for(let i=0;i<367;i++){

    const date=addDays(day,i);

    for(const type of ["movie","tv"]){

      const raw=editorial.get(type,date);

      for(const language of [
        "ru","en","original"
      ]){

        const localized=editorial.localize(
          raw,language,selectors[language]
        );

        for(const field of [
          "id",
          "media_type",
          "backdrop_path",
          "poster_path",
          "vote_average",
          "vote_count",
          "original_title",
          "original_language"
        ]){
          assert.equal(
            localized[field],raw[field]
          );
        }

        assert.ok(localized.title.trim());
        assert.ok(localized.overview.trim());

        if(language==="original"){
          assert.equal(
            localized.title,
            raw.original_title
          );
        }

        const preferred=language==="original"
          ?raw.original_language:language;

        const expectedOverviewLanguage=[
          preferred,"en","ru",raw.original_language
        ].find(lang=>
          translated(raw,lang,"overview")
        );

        assert.equal(
          localized.overviewLang,
          expectedOverviewLanguage
        );

        assert.equal(
          localized.overview,
          translated(
            raw,
            expectedOverviewLanguage,
            "overview"
          )
        );

        checked++;
      }
    }
  }

  assert.equal(checked,2202);
  console.log("LANGUAGE_SELECTIONS:",checked);
});

test("Localization cannot mutate accepted editorial records",()=>{

  const before=editorial.get("tv",day);

  const localized=localize("tv",day,"en");

  localized.title="Changed";
  localized.translations.translations.length=0;

  assert.deepEqual(
    editorial.get("tv",day),before
  );
});

test("Unavailable date remains unavailable in every language",()=>{

  for(const language of [
    "ru","en","original"
  ]){
    assert.equal(
      localize(
        "tv","2027-12-12",language
      ),
      null
    );
  }
});


test("All 1468 Russian and English editorial descriptions use the requested language",()=>{

  let checked=0;

  const selectors={
    ru:selector("ru"),
    en:selector("en")
  };

  for(let i=0;i<367;i++){

    const date=addDays(day,i);

    for(const type of ["movie","tv"]){

      const raw=editorial.get(type,date);

      for(const language of ["ru","en"]){

        const row=editorial.localize(
          raw,language,selectors[language]
        );

        assert.equal(
          row.overviewLang,language,
          `${date}:${type}:${language}`
        );

        assert.ok(row.overview.trim());

        checked++;
      }
    }
  }

  assert.equal(checked,1468);

  console.log("RU_EN_RENDERED_DESCRIPTIONS:",checked);
});

test("Editorial title corrections preserve scheduled identities",()=>{

  const movie=editorial.get(
    "movie","2026-12-10"
  );

  const tv=editorial.get(
    "tv","2026-12-19"
  );

  assert.equal(movie.id,15774);
  assert.equal(
    movie.title,"Возвращение на Родину"
  );

  assert.equal(
    tv.title,"Истинное образование"
  );
  assert.equal(tv.media_type,"tv");
  assert.equal(tv.editorialCategory,"D");
  assert.ok(tv.original_title.trim());
});
