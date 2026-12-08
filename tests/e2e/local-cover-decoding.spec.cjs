 "use strict";

const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");

const {test,expect}=
  require("../helpers/playwright-fixture.cjs");

const covers=[
  "assets/covers/african.jpg",
  "assets/covers/arabic.jpg",
  "assets/covers/auhorror.jpg",
  "assets/covers/brazil.jpg",
  "assets/covers/cnfan.jpg",
  "assets/covers/dedrama.jpg",
  "assets/covers/esdrama.jpg",
  "assets/covers/eshorror.jpg",
  "assets/covers/frcom.jpg",
  "assets/covers/frnoir.jpg",
  "assets/covers/gbdet.jpg",
  "assets/covers/gbdrama.jpg",
  "assets/covers/hk.jpg",
  "assets/covers/idhorror.jpg",
  "assets/covers/inact.jpg",
  "assets/covers/inclassic.jpg",
  "assets/covers/inromance.jpg",
  "assets/covers/ir.jpg",
  "assets/covers/itcom.jpg",
  "assets/covers/itcrime.jpg",
  "assets/covers/jhorror.jpg",
  "assets/covers/jp.jpg",
  "assets/covers/jpauteur.jpg",
  "assets/covers/jpcrime.jpg",
  "assets/covers/jpscifi.jpg",
  "assets/covers/kr.jpg",
  "assets/covers/krdrama.jpg",
  "assets/covers/latam.jpg",
  "assets/covers/mxdrama.jpg",
  "assets/covers/nordic.jpg",
  "assets/covers/pldrama.jpg",
  "assets/covers/series/tv-au-drama.webp",
  "assets/covers/series/tv-auhorror.webp",
  "assets/covers/series/tv-brazil.webp",
  "assets/covers/series/tv-ca-mystery.webp",
  "assets/covers/series/tv-cnfan.webp",
  "assets/covers/series/tv-dedrama.webp",
  "assets/covers/series/tv-es-crime.webp",
  "assets/covers/series/tv-esdrama.webp",
  "assets/covers/series/tv-frcom.webp",
  "assets/covers/series/tv-frnoir.webp",
  "assets/covers/series/tv-gbdet.webp",
  "assets/covers/series/tv-gbdrama.webp",
  "assets/covers/series/tv-indian-crime.webp",
  "assets/covers/series/tv-inromance.webp",
  "assets/covers/series/tv-itcrime.webp",
  "assets/covers/series/tv-jp.webp",
  "assets/covers/series/tv-jpauteur.webp",
  "assets/covers/series/tv-jpcrime.webp",
  "assets/covers/series/tv-kr.webp",
  "assets/covers/series/tv-krdrama.webp",
  "assets/covers/series/tv-latam.webp",
  "assets/covers/series/tv-mxdrama.webp",
  "assets/covers/series/tv-nordic.webp",
  "assets/covers/series/tv-pldrama.webp",
  "assets/covers/series/tv-th-drama.webp",
  "assets/covers/series/tv-tr-soap.webp",
  "assets/covers/series/tv-tr.webp",
  "assets/covers/series/tv-uadrama.webp",
  "assets/covers/series/tv-usanimation.webp",
  "assets/covers/series/tv-uscrime.webp",
  "assets/covers/series/tv-usscifi.webp",
  "assets/covers/suanim.jpg",
  "assets/covers/sufi.jpg",
  "assets/covers/suwar.jpg",
  "assets/covers/thhorror.jpg",
  "assets/covers/tr.jpg",
  "assets/covers/uadrama.jpg",
  "assets/covers/usanimation.jpg",
  "assets/covers/uscomedy.jpg",
  "assets/covers/uscrime.jpg",
  "assets/covers/usdrama.jpg",
  "assets/covers/ushorror.jpg",
  "assets/covers/usscifi.jpg",
  "assets/covers/uswestern.jpg"
];

test("FT-04.11 Local cover HTTP delivery and decoding",
async ({page,baseURL})=>{

  const errors=[];
  let checks=0;

  const pass=message=>{
    checks++;
    console.log("PASS:",message);
  };

  page.on("pageerror",error=>{
    errors.push(error.message);
  });

  expect(covers).toHaveLength(75);
  expect(new Set(covers).size).toBe(75);

  const origin=new URL(baseURL).origin;

  const entry=new URL(
    "/assets/covers/kr.jpg",origin
  ).href;

  const initial=await page.goto(
    entry,{waitUntil:"load"}
  );

  expect(initial.status()).toBe(200);
  expect(page.url()).toBe(entry);

  pass("Real local image server responds successfully");

  const expected=covers.map(file=>{

    const bytes=fs.readFileSync(
      path.resolve(__dirname,"../..",file)
    );

    let format="UNKNOWN";

    if(bytes.subarray(0,3).equals(
      Buffer.from([255,216,255])
    )){
      format="JPEG";
    }else if(bytes.subarray(0,8).equals(
      Buffer.from([137,80,78,71,13,10,26,10])
    )){
      format="PNG";
    }else if(
      bytes.subarray(0,4).toString()==="RIFF" &&
      bytes.subarray(8,12).toString()==="WEBP"
    ){
      format="WEBP";
    }

    expect(format).not.toBe("UNKNOWN");

    return {
      path:file,
      bytes:bytes.length,
      sha256:crypto.createHash("sha256")
        .update(bytes).digest("hex"),
      format,
      declared:file.endsWith(".webp")
        ?"WEBP":"JPEG"
    };
  });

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

          const image=new Image();

          image.src=url;

          await image.decode();

          row.complete=image.complete;
          row.width=image.naturalWidth;
          row.height=image.naturalHeight;
          row.currentSrc=image.currentSrc;
          row.decoded=true;

        }catch(error){

          row.error=String(error);
          row.decoded=false;

        }

        return row;
      }

      const rows=[];

      for(let i=0;i<files.length;i+=5){

        const batch=await Promise.all(
          files.slice(i,i+5).map(inspect)
        );

        rows.push(...batch);
      }

      return rows;

    },covers
  );

  const evidence=[];
  const failures=[];

  for(let i=0;i<expected.length;i++){

    const want=expected[i];
    const actual=results[i];

    const row={
      ...actual,
      format:want.format,
      declared:want.declared,
      expectedSha256:want.sha256,
      expectedBytes:want.bytes
    };

    const valid=(
      actual.path===want.path &&
      actual.status===200 &&
      actual.responseUrl===actual.url &&
      actual.redirected===false &&
      actual.bytes===want.bytes &&
      actual.sha256===want.sha256 &&
      actual.decoded===true &&
      actual.complete===true &&
      actual.width>0 &&
      actual.height>0 &&
      actual.currentSrc===actual.url &&
      actual.error===null
    );

    row.verified=valid;

    evidence.push(row);

    if(valid){

      pass("Decoded exact local cover "+want.path);

    }else{

      failures.push(row);

    }
  }

  console.log(
    "COVER_HTTP_EVIDENCE:",
    JSON.stringify(evidence)
  );

  console.log(
    "COVER_DECODE_FAILURES:",
    JSON.stringify(failures)
  );

  const mismatch=evidence.filter(
    row=>row.format!==row.declared
  );

  console.log(
    "COVER_FORMAT_OBSERVATIONS:",
    JSON.stringify(
      mismatch.map(row=>({
        path:row.path,
        format:row.format,
        declared:row.declared,
        mime:row.mime,
        decoded:row.decoded
      }))
    )
  );

  expect(failures).toEqual([]);

  expect(evidence.map(row=>row.path))
    .toEqual(covers);

  pass("Complete exact inventory decoded without duplicates");

  expect(errors).toEqual([]);

  pass("Local cover decoding produces no JavaScript errors");

  expect(checks).toBe(78);

  console.log("CHECKS:",checks);
  console.log("DECODED_IMAGES:",evidence.length);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("LOCAL_COVER_DECODING: PASS");
});
