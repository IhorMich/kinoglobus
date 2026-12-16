 "use strict";

const {test,expect}=
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock}=
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY}=
  require("../helpers/tmdb-http-mock.cjs");

const inventory={
  "movie": [
    {
      "id": "kr",
      "path": "assets/covers/kr.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "krdrama",
      "path": "assets/covers/krdrama.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "jp",
      "path": "assets/covers/jp.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "jhorror",
      "path": "assets/covers/jhorror.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "jpauteur",
      "path": "assets/covers/jpauteur.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "jpcrime",
      "path": "assets/covers/jpcrime.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "jpscifi",
      "path": "assets/covers/jpscifi.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "hk",
      "path": "assets/covers/hk.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "cnfan",
      "path": "assets/covers/cnfan.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "thhorror",
      "path": "assets/covers/thhorror.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "idhorror",
      "path": "assets/covers/idhorror.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "inact",
      "path": "assets/covers/inact.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "inromance",
      "path": "assets/covers/inromance.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "inclassic",
      "path": "assets/covers/inclassic.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "ir",
      "path": "assets/covers/ir.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "tr",
      "path": "assets/covers/tr.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "arabic",
      "path": "assets/covers/arabic.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "nordic",
      "path": "assets/covers/nordic.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "frnoir",
      "path": "assets/covers/frnoir.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "frcom",
      "path": "assets/covers/frcom.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "itcrime",
      "path": "assets/covers/itcrime.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "itcom",
      "path": "assets/covers/itcom.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "eshorror",
      "path": "assets/covers/eshorror.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "esdrama",
      "path": "assets/covers/esdrama.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "dedrama",
      "path": "assets/covers/dedrama.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "gbdet",
      "path": "assets/covers/gbdet.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "gbdrama",
      "path": "assets/covers/gbdrama.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "pldrama",
      "path": "assets/covers/pldrama.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "suwar",
      "path": "assets/covers/suwar.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "sufi",
      "path": "assets/covers/sufi.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "suanim",
      "path": "assets/covers/suanim.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "uadrama",
      "path": "assets/covers/uadrama.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "uscrime",
      "path": "assets/covers/uscrime.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "uswestern",
      "path": "assets/covers/uswestern.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "uscomedy",
      "path": "assets/covers/uscomedy.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "usdrama",
      "path": "assets/covers/usdrama.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "ushorror",
      "path": "assets/covers/ushorror.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "usscifi",
      "path": "assets/covers/usscifi.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "usanimation",
      "path": "assets/covers/usanimation.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "mxdrama",
      "path": "assets/covers/mxdrama.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "latam",
      "path": "assets/covers/latam.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "brazil",
      "path": "assets/covers/brazil.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "african",
      "path": "assets/covers/african.jpg",
      "width": 1376,
      "height": 768
    },
    {
      "id": "auhorror",
      "path": "assets/covers/auhorror.jpg",
      "width": 1376,
      "height": 768
    }
  ],
  "tv": [
    {
      "id": "tv-kr",
      "path": "assets/covers/series/tv-kr.webp",
      "width": 1280,
      "height": 714,
      "name": "Корейские криминальные сериалы"
    },
    {
      "id": "tv-krdrama",
      "path": "assets/covers/series/tv-krdrama.webp",
      "width": 1280,
      "height": 714,
      "name": "Корейские дорамы"
    },
    {
      "id": "tv-jp",
      "path": "assets/covers/series/tv-jp.webp",
      "width": 1280,
      "height": 714,
      "name": "Японское аниме"
    },
    {
      "id": "tv-cnfan",
      "path": "assets/covers/series/tv-cnfan.webp",
      "width": 1280,
      "height": 714,
      "name": "Китайское фэнтези"
    },
    {
      "id": "tv-tr",
      "path": "assets/covers/series/tv-tr.webp",
      "width": 1280,
      "height": 720,
      "name": "Турецкие драмы"
    },
    {
      "id": "tv-nordic",
      "path": "assets/covers/series/tv-nordic.webp",
      "width": 1280,
      "height": 714,
      "name": "Скандинавский нуар"
    },
    {
      "id": "tv-gbdet",
      "path": "assets/covers/series/tv-gbdet.webp",
      "width": 1280,
      "height": 714,
      "name": "Британские детективы"
    },
    {
      "id": "tv-frnoir",
      "path": "assets/covers/series/tv-frnoir.webp",
      "width": 1280,
      "height": 714,
      "name": "Французский нуар"
    },
    {
      "id": "tv-itcrime",
      "path": "assets/covers/series/tv-itcrime.webp",
      "width": 1280,
      "height": 714,
      "name": "Итальянский криминал"
    },
    {
      "id": "tv-esdrama",
      "path": "assets/covers/series/tv-esdrama.webp",
      "width": 1280,
      "height": 714,
      "name": "Испанские драмы"
    },
    {
      "id": "tv-dedrama",
      "path": "assets/covers/series/tv-dedrama.webp",
      "width": 1280,
      "height": 720,
      "name": "Немецкие драматические сериалы"
    },
    {
      "id": "tv-uscrime",
      "path": "assets/covers/series/tv-uscrime.webp",
      "width": 1280,
      "height": 714,
      "name": "Американские криминальные сериалы"
    },
    {
      "id": "tv-usscifi",
      "path": "assets/covers/series/tv-usscifi.webp",
      "width": 1280,
      "height": 714,
      "name": "Американская фантастика"
    },
    {
      "id": "tv-mxdrama",
      "path": "assets/covers/series/tv-mxdrama.webp",
      "width": 1280,
      "height": 714,
      "name": "Мексиканские драмы"
    },
    {
      "id": "tv-uadrama",
      "path": "assets/covers/series/tv-uadrama.webp",
      "width": 1280,
      "height": 720,
      "name": "Украинские драмы"
    },
    {
      "id": "tv-pldrama",
      "path": "assets/covers/series/tv-pldrama.webp",
      "width": 1280,
      "height": 714,
      "name": "Польские детективы"
    },
    {
      "id": "tv-latam",
      "path": "assets/covers/series/tv-latam.webp",
      "width": 1280,
      "height": 714,
      "name": "Латиноамериканский нуар"
    },
    {
      "id": "tv-indian-crime",
      "path": "assets/covers/series/tv-indian-crime.webp",
      "width": 1280,
      "height": 714,
      "name": "Индийские криминальные сериалы"
    },
    {
      "id": "tv-auhorror",
      "path": "assets/covers/series/tv-auhorror.webp",
      "width": 1280,
      "height": 714,
      "name": "Австралийские детективы"
    },
    {
      "id": "tv-gbdrama",
      "path": "assets/covers/series/tv-gbdrama.webp",
      "width": 1280,
      "height": 714,
      "name": "Британские драмы"
    },
    {
      "id": "tv-jpcrime",
      "path": "assets/covers/series/tv-jpcrime.webp",
      "width": 1280,
      "height": 714,
      "name": "Японские криминальные сериалы"
    },
    {
      "id": "tv-frcom",
      "path": "assets/covers/series/tv-frcom.webp",
      "width": 1280,
      "height": 714,
      "name": "Французские комедии"
    },
    {
      "id": "tv-tr-soap",
      "path": "assets/covers/series/tv-tr-soap.webp",
      "width": 1280,
      "height": 714,
      "name": "Турецкие мелодрамы"
    },
    {
      "id": "tv-ca-mystery",
      "path": "assets/covers/series/tv-ca-mystery.webp",
      "width": 1280,
      "height": 720,
      "name": "Канадские детективы"
    },
    {
      "id": "tv-brazil",
      "path": "assets/covers/series/tv-brazil.webp",
      "width": 1280,
      "height": 714,
      "name": "Бразильские криминальные сериалы"
    },
    {
      "id": "tv-th-drama",
      "path": "assets/covers/series/tv-th-drama.webp",
      "width": 1280,
      "height": 720,
      "name": "Тайские драмы"
    },
    {
      "id": "tv-inromance",
      "path": "assets/covers/series/tv-inromance.webp",
      "width": 1280,
      "height": 714,
      "name": "Индийские драмы"
    },
    {
      "id": "tv-jpauteur",
      "path": "assets/covers/series/tv-jpauteur.webp",
      "width": 1280,
      "height": 714,
      "name": "Японские драмы"
    },
    {
      "id": "tv-es-crime",
      "path": "assets/covers/series/tv-es-crime.webp",
      "width": 1280,
      "height": 714,
      "name": "Испанские криминальные сериалы"
    },
    {
      "id": "tv-au-drama",
      "path": "assets/covers/series/tv-au-drama.webp",
      "width": 1280,
      "height": 714,
      "name": "Австралийские драмы"
    },
    {
      "id": "tv-usanimation",
      "path": "assets/covers/series/tv-usanimation.webp",
      "width": 1280,
      "height": 714,
      "name": "Американская анимация"
    }
  ]
};

for(const mode of ["movie","tv"]){

  test(
    "FT-04.11 Local "+mode+" catalog covers",
    async ({page,context,baseURL})=>{

      // Every image is checked in both grid and list layouts, including reload.
      test.setTimeout(240000);

      const errors=[];
      const evidence=[];
      let checks=0;

      const pass=message=>{
        checks++;
        console.log("PASS:",mode,message);
      };

      page.on("pageerror",error=>{
        errors.push(error.message);
      });

      await installHttpMock(context);

      const origin=new URL(baseURL).origin;

      await context.addInitScript(
        ({key,origin})=>{
          if(location.origin===origin){
            localStorage.setItem(
              "tmdbKey",JSON.stringify(key)
            );
          }
        },
        {key:API_KEY,origin}
      );

      const response=await page.goto("/",{
        waitUntil:"domcontentloaded"
      });

      expect(response.status()).toBe(200);

      await expect(
        page.locator("#kg-launch-splash")
      ).toHaveCount(0,{timeout:15000});

      const isTV=mode==="tv";

      const catalog=page.locator(
        isTV?"#view-series-collections":
          "#view-collections"
      );

      const detail=page.locator("#view-collection");

      const grid=catalog.locator(
        isTV?"[data-tv-grid]":"#cat-grid"
      );

      const cards=grid.locator(".collection-card");

      const search=catalog.locator(
        isTV?"[data-tv-query]":"#cat-search"
      );

      const layout=name=>catalog.locator(
        `[data-kg-layout="${isTV?"tv-catalog":"catalog"}"]`+
        `[data-mode="${name}"]`
      );

      const openCatalog=async()=>{

        if(isTV){
          await page.locator("#kg-mode-series").click();
          await expect(
            page.locator("#kg-series-hub")
          ).toBeVisible();
        }

        await page.locator(
          '[data-view="collections"]:visible'
        ).first().click();

        await expect(catalog).toBeVisible();
      };

      await openCatalog();

      pass("Catalog opened through real navigation");

      const rows=inventory[mode];
      const byId=new Map(
        rows.map(row=>[row.id,row])
      );

      const readIds=()=>cards.evaluateAll(
        elements=>elements.map(el=>el.dataset.t)
      );

      const originalIds=(await readIds()).sort();

      expect(new Set(originalIds).size)
        .toBe(originalIds.length);

      const expectedIds=rows.map(
        row=>row.id
      ).sort();

      expect(
        originalIds.filter(id=>byId.has(id))
      ).toEqual(expectedIds);

      const extraIds=originalIds.filter(
        id=>!byId.has(id)
      );

      if(isTV){
        expect(extraIds).toEqual([]);
      }

      console.log(
        "CATALOG_IDENTITIES:",
        JSON.stringify({
          mode,
          expected:expectedIds,
          actual:originalIds,
          additionalEditorial:extraIds
        })
      );

      pass("Exact thematic collection identities");

      const spot=catalog.locator(
        isTV?"[data-tv-spot]":"#spot"
      );

      await expect(spot).toBeVisible();

      let spotId=await spot.getAttribute("data-t");

      let clockAdjusted=false;

      // If the movie spotlight currently selects an
      // editorial collection, select a deterministic
      // week whose index is the first thematic item.
      // No application code or data are changed.

      if(!isTV&&!byId.has(spotId)){

        const period=604800000;
        const count=originalIds.length;

        const week=Math.floor(
          Date.now()/period/count
        )*count;

        await page.clock.setFixedTime(
          new Date(week*period+3600000)
        );

        await page.reload({
          waitUntil:"domcontentloaded"
        });

        await expect(
          page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:15000});

        if(!(await catalog.isVisible())){
          await openCatalog();
        }

        await expect(spot).toBeVisible();

        spotId=await spot.getAttribute("data-t");
        clockAdjusted=true;
      }

      expect(byId.has(spotId)).toBe(true);

      const spotExpected=byId.get(spotId);

      const spotArt=spot.locator('[data-k="bg"]');

      await spotArt.scrollIntoViewIfNeeded();
      await expect(spotArt).toBeVisible();

      const spotUrl=new URL(
        "/"+spotExpected.path,origin
      ).href;

      await expect.poll(
        ()=>spotArt.evaluate(
          el=>getComputedStyle(el).backgroundImage
        )
      ).toBe(`url("${spotUrl}")`);

      const spotDimensions=await page.evaluate(
        async url=>{

          const img=new Image();
          img.src=url;

          await img.decode();

          return [
            img.naturalWidth,
            img.naturalHeight
          ];
        },
        spotUrl
      );

      expect(spotDimensions).toEqual([
        spotExpected.width,
        spotExpected.height
      ]);

      console.log(
        "SPOTLIGHT_COVER:",
        JSON.stringify({
          id:spotId,
          path:spotExpected.path,
          dimensions:spotDimensions,
          clockAdjusted
        })
      );

      pass("Weekly thematic spotlight uses exact local artwork");

      const cardFor=id=>grid.locator(
        `.collection-card[data-t="${id}"]`
      );

      async function verifyCard(row,modeName){

        const card=cardFor(row.id);

        await expect(card).toHaveCount(1);

        const selector=modeName==="grid"
          ?".kg-catalog-grid-cover img"
          :".kg-catalog-preview-art img";

        const img=card.locator(selector);

        await expect(img).toHaveCount(1);

        await expect(img).toHaveAttribute(
          "src",row.path
        );

        await img.scrollIntoViewIfNeeded();
        await expect(img).toBeVisible();

        const expectedUrl=new URL(
          "/"+row.path,origin
        ).href;

        await expect.poll(
          ()=>img.evaluate(el=>({
            complete:el.complete,
            src:el.currentSrc,
            width:el.naturalWidth,
            height:el.naturalHeight
          })),
          {message:row.id+" "+modeName}
        ).toEqual({
          complete:true,
          src:expectedUrl,
          width:row.width,
          height:row.height
        });

        const actual=await img.evaluate(el=>{

          const rect=el.getBoundingClientRect();
          const style=getComputedStyle(el);

          return {
            src:el.getAttribute("src"),
            currentSrc:el.currentSrc,
            width:el.naturalWidth,
            height:el.naturalHeight,
            renderedWidth:rect.width,
            renderedHeight:rect.height,
            display:style.display,
            visibility:style.visibility
          };

        });

        expect(actual.renderedWidth)
          .toBeGreaterThan(0);

        expect(actual.renderedHeight)
          .toBeGreaterThan(0);

        expect(actual.display).not.toBe("none");
        expect(actual.visibility).toBe("visible");

        if(isTV){

          await expect(
            card.locator(".kg-catalog-title button")
          ).toHaveText(row.name);
        }

        return {
          id:row.id,
          layout:modeName,
          path:row.path,
          ...actual
        };
      }

      for(const modeName of ["list","grid"]){

        await layout(modeName).click();

        await expect(layout(modeName))
          .toHaveAttribute("aria-pressed","true");

        await expect(grid).toHaveClass(
          modeName==="grid"
            ?"kg-three-columns"
            :"kg-catalog-list"
        );

        expect(
          (await readIds()).sort()
        ).toEqual(originalIds);

        for(const row of rows){

          evidence.push(
            await verifyCard(row,modeName)
          );

          pass(
            "Exact "+modeName+
            " cover "+row.id
          );
        }
      }

      await layout("list").click();

      await expect(grid)
        .toHaveClass("kg-catalog-list");

      const sort=catalog.locator(
        '[data-catalog-sort="title"]'
      );

      await sort.click();

      await expect(sort)
        .toHaveAttribute("aria-pressed","true");

      expect(
        (await readIds()).sort()
      ).toEqual(originalIds);

      for(const row of rows){

        await expect(
          cardFor(row.id).locator(
            ".kg-catalog-preview-art img"
          )
        ).toHaveAttribute("src",row.path);
      }

      pass("Sorting preserves every thematic cover mapping");

      const targetId=isTV?"tv-kr":"jhorror";

      const query=isTV
        ?"Корейские криминальные сериалы"
        :"Japanese Horror";

      const targetTitle=isTV
        ?"Корейские криминальные сериалы"
        :"Японские ужасы";

      const target=byId.get(targetId);

      await search.fill(query);

      await expect(cardFor(targetId))
        .toBeVisible();

      await verifyCard(target,"list");

      pass("Search preserves exact selected cover");

      await cardFor(targetId).locator(
        ".kg-catalog-title button"
      ).click();

      await expect(detail).toBeVisible();

      await expect(detail).toHaveAttribute(
        "data-collection-media",mode
      );

      await expect(
        detail.locator("h2").first()
      ).toHaveText(targetTitle);

      await detail.locator(
        'button[data-act="back"]'
      ).click();

      await expect(catalog).toBeVisible();
      await expect(detail).toBeHidden();

      await expect(search).toHaveValue(query);

      await verifyCard(target,"list");

      pass("Returning from collection preserves search and cover");

      expect(errors).toEqual([]);

      pass("No page JavaScript errors");

      expect(evidence).toHaveLength(
        rows.length*2
      );

      expect(checks).toBe(rows.length*2+7);

      console.log(
        "CATALOG_COVER_EVIDENCE:",
        JSON.stringify(evidence)
      );

      console.log("CHECKS:",checks);
      console.log("COVERS:",evidence.length);
      console.log("PAGE_ERRORS:",JSON.stringify(errors));

      console.log(
        "LOCAL_CATALOG_COVERS:",
        mode,"PASS"
      );
    }
  );
}
