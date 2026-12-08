"use strict";

const fs=require("node:fs");
const path=require("node:path");

const {test,expect}=
  require("../helpers/playwright-fixture.cjs");

const source=fs.readFileSync(
  path.resolve(__dirname,"../../collections.js"),
  "utf8"
);

function extract(start,end){
  const first=source.indexOf(start);
  const last=source.indexOf(end,first+start.length);

  if(first<0 || last<0){
    throw new Error("Source boundary not found: "+start);
  }

  return source.slice(first,last);
}

const implementation=extract(
  "function collectionPosterAttribute(value) {",
  "function posterTile("
);

const countValue=extract(
  "function catalogCountValue(t,meta){",
  "function catalogCount(t,meta)"
);

const preview=extract(
  "function catalogPreview(t,meta) {",
  "function catalogProgress("
);

test("FT-03.01 Collection poster fallback regression",
async ({page})=>{
  const errors=[];
  let checks=0;

  const pass=message=>{
    checks++;
    console.log("PASS:",message);
  };

  page.on("pageerror",error=>
    errors.push(error.message)
  );

  await page.route("https://image.tmdb.org/**",
    route=>route.abort()
  );

  await page.setContent(
    '<main id="poster-host"></main>'
  );

  await page.addScriptTag({
    content:`
      const esc=t=>String(t||"").replace(/[<>&"]/g,"");

      const P=(path,size)=>path
        ?"https://image.tmdb.org/t/p/"+size+path
        :"";

      const uiText=value=>value;
      const collectionExampleNames=()=>[];
      const collectionCover=t=>t.cover;
      const catalogTitleCount=(t,count)=>String(count);
      const TM={};

      ${implementation}
      ${countValue}
      ${preview}

      window.testPoster=collectionPoster;
      window.testPreview=catalogPreview;
      window.testAttribute=collectionPosterAttribute;
    `
  });

  const result=await page.evaluate(()=>{
    const host=document.getElementById("poster-host");

    function parse(markup){
      const template=document.createElement("template");
      template.innerHTML=markup;
      return template.content;
    }

    const film={
      localizedPoster:{path:"/localized.jpg"},
      poster_path:"/original.jpg",
      backdrop_path:"/backdrop.jpg"
    };

    const fragment=parse(
      window.testPoster(film,"w342")
    );

    const poster=fragment.querySelector("img");

    const initial=poster.getAttribute("src");

    const fallback=JSON.parse(
      poster.dataset.collectionPoster
    );

    const previewFragment=parse(
      window.testPreview(
        {id:"test",cover:"/local-cover.webp"},
        {p:"/preview.jpg"}
      )
    );

    const previewFallback=JSON.parse(
      previewFragment.querySelector("img")
        .dataset.collectionPoster
    );

    const special=[
      'https://example.test/a?x=1&y=2',
      'https://example.test/"quoted"',
      "https://example.test/'single'",
      "https://example.test/<value>"
    ];

    const escaped=parse(
      '<img data-collection-poster="'+
      window.testAttribute(JSON.stringify(special))+
      '">'
    ).querySelector("img");

    const roundtrip=JSON.parse(
      escaped.dataset.collectionPoster
    );

    const duplicate=parse(
      window.testPoster({
        localizedPoster:{path:"/same.jpg"},
        poster_path:"/same.jpg"
      },"w342")
    ).querySelector("img");

    const duplicateFallback=JSON.parse(
      duplicate.dataset.collectionPoster
    );

    const empty=parse(
      window.testPoster({},"w342")
    );

    const holder=document.createElement("div");
    holder.append(poster);
    host.append(holder);

    const steps=[];

    for(let i=0;i<fallback.length;i++){
      poster.dispatchEvent(new Event("error"));

      steps.push({
        src:poster.getAttribute("src"),
        remaining:JSON.parse(
          poster.dataset.collectionPoster
        )
      });
    }

    poster.dispatchEvent(new Event("error"));

    const exhausted=!poster.isConnected;

    const invalid=[];

    for(const value of [
      "[https://example.test/poster.jpg]",
      "{}",
      "null",
      '"string"',
      "[123]",
      '[""]'
    ]){
      const image=document.createElement("img");
      image.dataset.collectionPoster=value;
      host.append(image);

      image.dispatchEvent(new Event("error"));

      invalid.push({
        value,
        removed:!image.isConnected
      });
    }

    const ordinary=document.createElement("img");
    host.append(ordinary);
    ordinary.dispatchEvent(new Event("error"));

    return {
      initial,
      fallback,
      previewFallback,
      special,
      roundtrip,
      duplicateFallback,
      emptyImageCount:empty.querySelectorAll("img").length,
      emptyPlaceholder:!!empty.querySelector("span"),
      steps,
      exhausted,
      invalid,
      ordinaryPreserved:ordinary.isConnected
    };
  });

  const base="https://image.tmdb.org/t/p/";

  expect(result.initial).toBe(
    base+"w342/localized.jpg"
  );
  pass("Localized poster remains first");

  const expected=[
    base+"w342/original.jpg",
    base+"w185/original.jpg",
    base+"w780/backdrop.jpg"
  ];

  expect(result.fallback).toEqual(expected);
  pass("Poster fallback JSON roundtrip");

  expect(result.previewFallback).toEqual([
    base+"w342/preview.jpg"
  ]);
  pass("Catalog preview fallback JSON roundtrip");

  expect(result.roundtrip).toEqual(result.special);
  pass("Special HTML characters preserved");

  expect(result.duplicateFallback).toEqual([
    base+"w185/same.jpg"
  ]);
  pass("Duplicate poster URLs eliminated");

  expect(result.emptyImageCount).toBe(0);
  expect(result.emptyPlaceholder).toBe(true);
  pass("Missing posters retain placeholder");

  expect(result.steps).toEqual(
    expected.map((src,i)=>({
      src,
      remaining:expected.slice(i+1)
    }))
  );
  pass("All fallback URLs consumed in correct order");

  expect(result.exhausted).toBe(true);
  pass("Exhausted image removed");

  expect(result.invalid).toHaveLength(6);
  expect(result.invalid.every(row=>row.removed))
    .toBe(true);
  pass("Six invalid fallback formats handled");

  expect(result.ordinaryPreserved).toBe(true);
  pass("Unrelated images unaffected");

  expect(errors).toEqual([]);
  pass("No JavaScript errors");

  expect(checks).toBe(11);

  console.log("CHECKS:",checks);
  console.log("INVALID_FORMATS: 6/6");
  console.log("FALLBACK_STEPS: 3/3");
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("RESULT: COLLECTION_POSTER_FALLBACK_PASS");
});
