 "use strict";

const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");

const {test,expect}=
  require("../helpers/playwright-fixture.cjs");

const covers=[
  "assets/hall-of-fame/banner.png",
  "assets/oscar/oscar-hero.jpg",
  "assets/series-gold/gold-hero.webp",
  "assets/vibes/adrenaline.jpg",
  "assets/vibes/after-apocalypse.jpg",
  "assets/vibes/after-midnight.jpg",
  "assets/vibes/alien-signal.jpg",
  "assets/vibes/animation.jpg",
  "assets/vibes/another-era.jpg",
  "assets/vibes/awkward-comedy.jpg",
  "assets/vibes/back-in-the-day.jpg",
  "assets/vibes/behind-power.jpg",
  "assets/vibes/beyond-reality.jpg",
  "assets/vibes/billion-dollar-game.jpg",
  "assets/vibes/catharsis.jpg",
  "assets/vibes/chemistry.jpg",
  "assets/vibes/deep-space.jpg",
  "assets/vibes/familiar-faces.jpg",
  "assets/vibes/fantasy.jpg",
  "assets/vibes/goosebumps.jpg",
  "assets/vibes/growing-pains.jpg",
  "assets/vibes/last-second.jpg",
  "assets/vibes/laughs.jpg",
  "assets/vibes/locker-room.jpg",
  "assets/vibes/long-romance.jpg",
  "assets/vibes/melancholy.jpg",
  "assets/vibes/mindfuck.jpg",
  "assets/vibes/mystery.jpg",
  "assets/vibes/night-shift.jpg",
  "assets/vibes/palace-walls.jpg",
  "assets/vibes/rewind-time.jpg",
  "assets/vibes/roadtrip.jpg",
  "assets/vibes/season-case.jpg",
  "assets/vibes/shift-at-limit.jpg",
  "assets/vibes/slow-evening.jpg",
  "assets/vibes/strange-town.jpg",
  "assets/vibes/sunshine.jpg",
  "assets/vibes/trust-no-one.jpg",
  "assets/vibes/under-oath.jpg",
  "assets/vibes/wine.jpg"
];

test("FT-04.11 Vibe and section artwork decoding",
async ({page,baseURL})=>{

  test.setTimeout(120000);

  const errors=[];
  const evidence=[];
  let checks=0;

  const pass=label=>{
    checks++;
    console.log("PASS:",label);
  };

  page.on("pageerror",error=>{
    errors.push(error.message);
  });

  expect(covers).toHaveLength(40);
  expect(new Set(covers).size).toBe(40);

  const origin=new URL(baseURL).origin;

  const entry=new URL(
    "/assets/oscar/oscar-hero.jpg",
    origin
  ).href;

  const response=await page.goto(
    entry,{waitUntil:"load"}
  );

  expect(response.status()).toBe(200);
  expect(page.url()).toBe(entry);

  pass("Real artwork server responds successfully");

  const results=await page.evaluate(
    async files=>{

      async function inspect(file){

        const url=new URL(
          "/"+file,location.origin
        ).href;

        const row={
          path:file,
          url,
          error:null
        };

        try{

          const response=await fetch(url,{
            cache:"no-store"
          });

          row.status=response.status;
          row.responseUrl=response.url;
          row.redirected=response.redirected;

          row.mime=(
            response.headers.get("content-type")||""
          ).split(";")[0].trim();

          const bytes=await response.arrayBuffer();

          row.bytes=bytes.byteLength;

          const digest=await crypto.subtle.digest(
            "SHA-256",bytes
          );

          row.sha256=Array.from(
            new Uint8Array(digest),
            byte=>byte.toString(16).padStart(2,"0")
          ).join("");

          const img=new Image();

          img.src=url;

          await img.decode();

          row.complete=img.complete;
          row.width=img.naturalWidth;
          row.height=img.naturalHeight;
          row.currentSrc=img.currentSrc;
          row.decoded=true;

        }catch(error){

          row.error=String(error);
          row.decoded=false;

        }

        return row;
      }

      const rows=[];

      for(let i=0;i<files.length;i+=5){

        rows.push(...await Promise.all(
          files.slice(i,i+5).map(inspect)
        ));

      }

      return rows;

    },covers
  );

  expect(results).toHaveLength(40);

  const failures=[];

  for(let i=0;i<covers.length;i++){

    const file=covers[i];

    const original=fs.readFileSync(
      path.resolve(__dirname,"../..",file)
    );

    const digest=crypto.createHash("sha256")
      .update(original).digest("hex");

    const row=results[i];

    const expectedUrl=new URL(
      "/"+file,origin
    ).href;

    const valid=(
      row.path===file &&
      row.url===expectedUrl &&
      row.status===200 &&
      row.responseUrl===expectedUrl &&
      row.redirected===false &&
      row.bytes===original.length &&
      row.sha256===digest &&
      row.decoded===true &&
      row.complete===true &&
      row.width>0 &&
      row.height>0 &&
      row.currentSrc===expectedUrl &&
      row.error===null
    );

    evidence.push({
      ...row,
      verified:valid
    });

    if(valid){

      pass("Decoded exact section artwork "+file);

    }else{

      failures.push(row);

    }
  }

  console.log(
    "SECTION_ARTWORK_EVIDENCE:",
    JSON.stringify(evidence)
  );

  console.log(
    "SECTION_ARTWORK_FAILURES:",
    JSON.stringify(failures)
  );

  expect(failures).toEqual([]);

  expect(
    evidence.map(row=>row.path)
  ).toEqual(covers);

  pass("Complete exact additional artwork inventory decoded");

  expect(errors).toEqual([]);

  pass("No page JavaScript errors");

  expect(checks).toBe(43);

  console.log("CHECKS:",checks);
  console.log("DECODED_IMAGES:",evidence.length);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("SECTION_ARTWORK: PASS");
});
