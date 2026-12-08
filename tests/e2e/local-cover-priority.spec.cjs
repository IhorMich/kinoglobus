 "use strict";

const fs=require("node:fs");
const path=require("node:path");

const {test,expect}=
  require("../helpers/playwright-fixture.cjs");

const source=fs.readFileSync(
  path.resolve(__dirname,"../../collections.js"),
  "utf8"
);

const coverMap={
  "kr": "assets/covers/kr.jpg",
  "krdrama": "assets/covers/krdrama.jpg",
  "jp": "assets/covers/jp.jpg",
  "jhorror": "assets/covers/jhorror.jpg",
  "jpauteur": "assets/covers/jpauteur.jpg",
  "jpcrime": "assets/covers/jpcrime.jpg",
  "jpscifi": "assets/covers/jpscifi.jpg",
  "hk": "assets/covers/hk.jpg",
  "cnfan": "assets/covers/cnfan.jpg",
  "thhorror": "assets/covers/thhorror.jpg",
  "idhorror": "assets/covers/idhorror.jpg",
  "inact": "assets/covers/inact.jpg",
  "inromance": "assets/covers/inromance.jpg",
  "inclassic": "assets/covers/inclassic.jpg",
  "ir": "assets/covers/ir.jpg",
  "tr": "assets/covers/tr.jpg",
  "arabic": "assets/covers/arabic.jpg",
  "nordic": "assets/covers/nordic.jpg",
  "frnoir": "assets/covers/frnoir.jpg",
  "frcom": "assets/covers/frcom.jpg",
  "itcrime": "assets/covers/itcrime.jpg",
  "itcom": "assets/covers/itcom.jpg",
  "eshorror": "assets/covers/eshorror.jpg",
  "esdrama": "assets/covers/esdrama.jpg",
  "dedrama": "assets/covers/dedrama.jpg",
  "gbdet": "assets/covers/gbdet.jpg",
  "gbdrama": "assets/covers/gbdrama.jpg",
  "pldrama": "assets/covers/pldrama.jpg",
  "suwar": "assets/covers/suwar.jpg",
  "sufi": "assets/covers/sufi.jpg",
  "suanim": "assets/covers/suanim.jpg",
  "uadrama": "assets/covers/uadrama.jpg",
  "uscrime": "assets/covers/uscrime.jpg",
  "uswestern": "assets/covers/uswestern.jpg",
  "uscomedy": "assets/covers/uscomedy.jpg",
  "usdrama": "assets/covers/usdrama.jpg",
  "ushorror": "assets/covers/ushorror.jpg",
  "usscifi": "assets/covers/usscifi.jpg",
  "usanimation": "assets/covers/usanimation.jpg",
  "mxdrama": "assets/covers/mxdrama.jpg",
  "latam": "assets/covers/latam.jpg",
  "brazil": "assets/covers/brazil.jpg",
  "african": "assets/covers/african.jpg",
  "auhorror": "assets/covers/auhorror.jpg",
  "one-last-job": "assets/covers/uscrime.jpg",
  "single-location": "assets/covers/usdrama.jpg"
};
const editorial=[
  {
    "id": "one-last-job",
    "cover": "assets/covers/uscrime.jpg",
    "films": []
  },
  {
    "id": "single-location",
    "cover": "assets/covers/usdrama.jpg",
    "films": []
  }
];

function extract(start,end){

  const first=source.indexOf(start);
  const last=source.indexOf(
    end,first+start.length
  );

  if(first<0||last<0){
    throw new Error(
      "Source boundary not found: "+start
    );
  }

  return source.slice(first,last);
}

const implementation=extract(
  "function collectionPosterAttribute(value) {",
  "function posterTile("
);

const coverResolution=extract(
  "function collectionCover(t) {",
  "function catalogCountValue("
);

const preview=extract(
  "function catalogPreview(t,meta) {",
  "function catalogProgress("
);

const gridCover=extract(
  "function catalogGridCover(t,meta) {",
  "function cardHtml("
);

const spotlight=extract(
  "function spotlightCover(t,meta){",
  "function spotlightHtml("
);

test("FT-04.11 Local cover priority and HTTP recovery",
async ({page,baseURL})=>{

  test.setTimeout(120000);

  const errors=[];
  const evidence=[];
  const network=[];

  let phase="";
  let failingLocal=null;
  let localStatus=404;
  let failingRemote=false;
  let checks=0;

  const pass=message=>{
    checks++;
    console.log("PASS:",message);
  };

  page.on("pageerror",error=>{
    errors.push(error.message);
  });

  const origin=new URL(baseURL).origin;

  const fixtureUrl=new URL(
    "/__ft04114_cover_fixture",origin
  ).href;

  const jpeg=fs.readFileSync(
    path.resolve(
      __dirname,
      "../../assets/covers/kr.jpg"
    )
  );

  await page.route(fixtureUrl,route=>
    route.fulfill({
      status:200,
      contentType:"text/html",
      body:`<!doctype html>
      <html><head><style>
      img {display:block;width:100px;height:80px;
           object-fit:cover}
      #host {padding:8px}
      </style></head>
      <body><main id="host"></main></body>
      </html>`
    })
  );

  await page.route(
    origin+"/assets/covers/**",
    async route=>{

      const url=route.request().url();

      if(url===failingLocal){

        await route.fulfill({
          status:localStatus,
          contentType:"text/plain",
          body:"Controlled local image failure"
        });

      }else{

        await route.continue();

      }
    }
  );

  await page.route(
    "https://image.tmdb.org/**",
    async route=>{

      if(failingRemote){

        await route.fulfill({
          status:503,
          contentType:"text/plain",
          body:"Controlled remote image failure"
        });

      }else{

        await route.fulfill({
          status:200,
          contentType:"image/jpeg",
          body:jpeg
        });

      }
    }
  );

  page.on("response",response=>{

    const url=response.url();

    if(
      url.startsWith(origin+"/assets/covers/")||
      url.startsWith("https://image.tmdb.org/")
    ){

      const entry={
        phase,
        url,
        status:response.status()
      };

      network.push(entry);

      console.log(
        "COVER_RESPONSE:",
        JSON.stringify(entry)
      );
    }
  });

  const response=await page.goto(fixtureUrl);

  expect(response.status()).toBe(200);

  await page.addScriptTag({
    content:`
      const esc=value=>String(value??"")
        .replace(/&/g,"&amp;")
        .replace(/</g,"&lt;")
        .replace(/>/g,"&gt;")
        .replace(/"/g,"&quot;");

      const P=(file,size)=>file
        ?"https://image.tmdb.org/t/p/"+size+file
        :"";

      const uiText=value=>value;
      const collectionExampleNames=()=>[];
      const catalogCountValue=()=>undefined;
      const catalogTitleCount=(t,n)=>String(n);
      const TM={};

      const THEME_COVERS=${JSON.stringify(coverMap)};

      function getThemeCover(id){
        const cover=THEME_COVERS[id]||"";
        return cover&&window.coverRequestPhase
          ?cover+"?ft04114="+encodeURIComponent(window.coverRequestPhase)
          :cover;
      }

      ${implementation}
      ${coverResolution}
      ${preview}
      ${gridCover}
      ${spotlight}

      window.coverFixture={
        preview:catalogPreview,
        grid:catalogGridCover,
        spotlight:spotlightCover
      };
    `
  });

  expect(await page.evaluate(
    ()=>Object.keys(window.coverFixture).sort()
  )).toEqual(["grid","preview","spotlight"]);

  pass("Original cover functions loaded in isolated browser fixture");

  const movie={
    id:"kr",
    series:false
  };

  const tv={
    id:"tv-kr",
    series:true,
    category:"Триллер и Нуар",
    cover:"assets/covers/series/tv-kr.webp"
  };

  const local=t=>new URL(
    "/"+(t.series?t.cover:coverMap[t.id]),
    origin
  ).href;

  const remote=(size,file)=>
    "https://image.tmdb.org/t/p/"+size+file;

  const meta={
    p:"/cover-priority-poster.jpg",
    b:"/cover-priority-backdrop.jpg"
  };

  async function markup(t,data,layout){

    return page.evaluate(
      ({t,data,layout})=>{

        const template=document.createElement("template");

        template.innerHTML=
          window.coverFixture[layout](t,data);

        const img=template.content.querySelector("img");

        return {
          src:img?.getAttribute("src")||null,
          fallbacks:img
            ?JSON.parse(img.dataset.collectionPoster)
            :[],
          spotlight:
            window.coverFixture.spotlight(t,data)
        };

      },{t,data,layout}
    );
  }

  for(const t of [movie,tv]){

    const result=await markup(t,meta,"preview");

    expect(result.src).toBe(
      t.series?t.cover:coverMap[t.id]
    );

    expect(result.fallbacks).toEqual([
      remote("w342",meta.p)
    ]);
  }

  pass("Thematic preview prioritizes local artwork with remote fallback");

  for(const t of [movie,tv]){

    const result=await markup(t,meta,"grid");

    expect(result.src).toBe(
      t.series?t.cover:coverMap[t.id]
    );

    expect(result.fallbacks).toEqual([]);

    expect(result.spotlight).toBe(
      t.series?t.cover:coverMap[t.id]
    );
  }

  pass("Thematic grid and spotlight prioritize local artwork");

  for(const t of editorial){

    const list=await markup(t,meta,"preview");
    const grid=await markup(t,meta,"grid");

    expect(list.src).toBe(t.cover);
    expect(list.fallbacks).toEqual([
      remote("w342",meta.p)
    ]);

    expect(grid.src).toBe(
      remote("w342",meta.p)
    );

    expect(grid.spotlight).toBe(
      remote("w780",meta.b)
    );
  }

  pass("Both editorial collections preserve distinct cover priority rules");

  for(const t of editorial){

    const list=await markup(t,{},"preview");
    const grid=await markup(t,{},"grid");

    expect(list.src).toBe(t.cover);
    expect(grid.src).toBe(t.cover);
    expect(grid.spotlight).toBe(t.cover);
    expect(list.fallbacks).toEqual([]);
  }

  pass("Editorial covers remain local when remote artwork is absent");

  const host=page.locator("#host");

  async function mount({
    name,t,data,layout="preview",
    failLocal=false,status=404,
    failRemote=false,
    expectedSrc=null,
    expectedNetwork=[],
    placeholder=false
  }){

    phase=name;

    const fresh=url=>
      url&&url.startsWith(origin+"/assets/covers/")
        ?url+"?ft04114="+encodeURIComponent(name)
        :url;

    expectedSrc=fresh(expectedSrc);

    expectedNetwork=expectedNetwork.map(row=>({
      ...row,
      url:fresh(row.url)
    }));

    failingLocal=failLocal?fresh(local(t)):null;
    localStatus=status;
    failingRemote=failRemote;

    await page.evaluate(
      ({t,data,layout,name})=>{

        window.coverRequestPhase=name;

        const theme=t.series
          ?{
            ...t,
            cover:t.cover+"?ft04114="+encodeURIComponent(name)
          }
          :t;

        document.getElementById("host").innerHTML=
          window.coverFixture[layout](theme,data);

      },{t,data,layout,name}
    );

    const img=host.locator("img");

    let final=null;

    if(expectedSrc){

      await expect(img).toHaveCount(1);

      await expect.poll(
        ()=>img.evaluate(el=>({
          src:el.currentSrc,
          decoded:el.complete&&
            el.naturalWidth>0&&
            el.naturalHeight>0
        })),
        {message:name}
      ).toEqual({
        src:expectedSrc,
        decoded:true
      });

      await expect(img).toBeVisible();

      final=await img.evaluate(el=>({
        src:el.currentSrc,
        width:el.naturalWidth,
        height:el.naturalHeight
      }));

    }else{

      await expect(img).toHaveCount(0);

    }

    if(placeholder){

      await expect(
        host.locator(
          ".kg-catalog-preview-art span"
        )
      ).toBeVisible();

    }

    const requests=network
      .filter(row=>row.phase===name)
      .map(({url,status})=>({url,status}));

    expect(requests).toEqual(expectedNetwork);

    const row={
      phase:name,
      collection:t.id,
      layout,
      requests,
      final,
      imageRemoved:!expectedSrc,
      placeholder
    };

    evidence.push(row);

    console.log(
      "COVER_PHASE:",
      JSON.stringify(row)
    );
  }

  for(const t of [movie,tv]){

    await mount({
      name:"healthy-"+t.id,
      t,data:meta,
      expectedSrc:local(t),
      expectedNetwork:[
        {url:local(t),status:200}
      ]
    });
  }

  pass("Healthy movie and TV previews decode local files without remote requests");

  const moviePoster="/movie-recovery.jpg";

  await mount({
    name:"movie-local-404",
    t:movie,
    data:{p:moviePoster},
    failLocal:true,
    status:404,
    expectedSrc:remote("w342",moviePoster),
    expectedNetwork:[
      {url:local(movie),status:404},
      {url:remote("w342",moviePoster),status:200}
    ]
  });

  pass("Movie preview recovers from real local HTTP 404");

  const tvPoster="/tv-recovery.jpg";

  await mount({
    name:"tv-local-503",
    t:tv,
    data:{p:tvPoster},
    failLocal:true,
    status:503,
    expectedSrc:remote("w342",tvPoster),
    expectedNetwork:[
      {url:local(tv),status:503},
      {url:remote("w342",tvPoster),status:200}
    ]
  });

  pass("TV preview recovers from real local HTTP 503");

  const exhaustedPoster="/exhausted-cover.jpg";

  await mount({
    name:"preview-exhausted",
    t:movie,
    data:{p:exhaustedPoster},
    failLocal:true,
    status:404,
    failRemote:true,
    placeholder:true,
    expectedNetwork:[
      {url:local(movie),status:404},
      {
        url:remote("w342",exhaustedPoster),
        status:503
      }
    ]
  });

  pass("Exhausted preview removes broken image and preserves placeholder");

  for(const t of [movie,tv]){

    await mount({
      name:"grid-failure-"+t.id,
      t,data:meta,
      layout:"grid",
      failLocal:true,
      expectedNetwork:[
        {url:local(t),status:404}
      ]
    });
  }

  pass("Grid HTTP failure observation confirms image removal without remote retry");

  for(const t of editorial){

    const poster="/editorial-"+t.id+".jpg";

    await mount({
      name:"editorial-grid-"+t.id,
      t,
      data:{p:poster},
      layout:"grid",
      expectedSrc:remote("w342",poster),
      expectedNetwork:[
        {url:remote("w342",poster),status:200}
      ]
    });
  }

  pass("Both editorial grid posters load before local artwork");

  const editorialTarget=editorial[0];
  const editorialPoster="/editorial-unavailable.jpg";

  await mount({
    name:"editorial-grid-exhausted",
    t:editorialTarget,
    data:{p:editorialPoster},
    layout:"grid",
    failRemote:true,
    expectedNetwork:[
      {
        url:remote("w342",editorialPoster),
        status:503
      }
    ]
  });

  pass("Editorial grid failure observation confirms no local retry");

  for(const t of [movie,tv]){

    for(const layout of ["preview","grid"]){

      await mount({
        name:"restored-"+t.id+"-"+layout,
        t,data:meta,layout,
        expectedSrc:local(t),
        expectedNetwork:[
          {url:local(t),status:200}
        ]
      });
    }
  }

  pass("Healthy reload of cover markup restores both preview and grid artwork");

  expect(evidence).toHaveLength(14);

  expect(errors).toEqual([]);

  pass("No page JavaScript errors during controlled image failures");

  expect(checks).toBe(14);

  console.log(
    "COVER_PRIORITY_EVIDENCE:",
    JSON.stringify(evidence)
  );

  console.log(
    "COVER_NETWORK:",
    JSON.stringify(network)
  );

  console.log("CHECKS:",checks);
  console.log("HTTP_SCENARIOS:",evidence.length);
  console.log("PAGE_ERRORS:",JSON.stringify(errors));
  console.log("LOCAL_COVER_PRIORITY: PASS");
});
