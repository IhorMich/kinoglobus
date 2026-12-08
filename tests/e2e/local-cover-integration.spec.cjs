 "use strict";

const fs=require("node:fs");
const path=require("node:path");

const {test,expect}=
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock}=
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY}=
  require("../helpers/tmdb-http-mock.cjs");

const cases=[
  {
    "name": "movie-list-recovery",
    "id": "kr",
    "media": "movie",
    "layout": "list",
    "local": "assets/covers/kr.jpg",
    "localStatus": 404,
    "remoteStatus": 200,
    "expected": "remote"
  },
  {
    "name": "movie-list-exhausted",
    "id": "kr",
    "media": "movie",
    "layout": "list",
    "local": "assets/covers/kr.jpg",
    "localStatus": 404,
    "remoteStatus": 503,
    "expected": "placeholder"
  },
  {
    "name": "movie-grid-failure",
    "id": "kr",
    "media": "movie",
    "layout": "grid",
    "local": "assets/covers/kr.jpg",
    "localStatus": 404,
    "remoteStatus": 200,
    "expected": "removed"
  },
  {
    "name": "tv-list-recovery",
    "id": "tv-kr",
    "media": "tv",
    "layout": "list",
    "local": "assets/covers/series/tv-kr.webp",
    "localStatus": 503,
    "remoteStatus": 200,
    "expected": "remote"
  },
  {
    "name": "tv-grid-failure",
    "id": "tv-kr",
    "media": "tv",
    "layout": "grid",
    "local": "assets/covers/series/tv-kr.webp",
    "localStatus": 404,
    "remoteStatus": 200,
    "expected": "removed"
  },
  {
    "name": "editorial-one-last-job",
    "id": "one-last-job",
    "media": "movie",
    "layout": "grid",
    "local": "assets/covers/uscrime.jpg",
    "localStatus": 200,
    "remoteStatus": 503,
    "expected": "removed",
    "editorial": true
  },
  {
    "name": "editorial-single-location",
    "id": "single-location",
    "media": "movie",
    "layout": "grid",
    "local": "assets/covers/usdrama.jpg",
    "localStatus": 200,
    "remoteStatus": 503,
    "expected": "removed",
    "editorial": true
  }
];
const seriesRules=4;

for(const scenario of cases){

  test(
    "FT-04.11 Real cover "+scenario.name,
    async ({page,context,baseURL})=>{

      test.setTimeout(120000);

      const origin=new URL(baseURL).origin;

      const localUrl=new URL(
        "/"+scenario.local,origin
      ).href;

      const posterPath=
        scenario.media==="movie" &&
        scenario.layout==="list"
          ?"/fixture-movie-910010.jpg"
          :"/ft041142-"+scenario.name+".jpg";

      const remoteUrl=
        "https://image.tmdb.org/t/p/w342"+
        posterPath;

      const jpeg=fs.readFileSync(
        path.resolve(
          __dirname,"../../assets/covers/kr.jpg"
        )
      );

      const errors=[];
      const network=[];

      let restored=false;
      let checks=0;

      const pass=label=>{
        checks++;
        console.log("PASS:",scenario.name,label);
      };

      page.on("pageerror",error=>{
        errors.push(error.message);
      });

      await installHttpMock(context);

      // Test data are injected through ordinary
      // persistent metadata, not application DOM.

      await context.addInitScript(
        ({origin,key,scenario,posterPath,seriesRules})=>{

          if(location.origin!==origin)return;

          localStorage.setItem(
            "tmdbKey",JSON.stringify(key)
          );

          const metadata={
            n:20,
            r:"8.0",
            p:posterPath,
            b:"",
            titles:[],
            previewLocale:"ru-RU",
            ts:Date.now(),
            seriesRules
          };

          if(!scenario.editorial){
            metadata.ids=[];
          }

          localStorage.setItem(
            "kgThemeMeta",
            JSON.stringify({
              [scenario.id]:metadata
            })
          );

          window.__coverErrors=[];

          document.addEventListener(
            "error",event=>{

              const img=event.target;

              if(!(img instanceof HTMLImageElement)){
                return;
              }

              const card=img.closest(
                ".collection-card[data-t]"
              );

              if(!card||card.dataset.t!==scenario.id){
                return;
              }

              const location=img.closest(
                ".kg-catalog-grid-cover"
              )?"grid":
                img.closest(".kg-catalog-preview-art")
                  ?"list":"other";

              window.__coverErrors.push({
                id:card.dataset.t,
                layout:location,
                src:img.currentSrc||img.src,
                fallbacks:img.getAttribute(
                  "data-collection-poster"
                )
              });

            },true
          );

        },
        {
          origin,key:API_KEY,scenario,
          posterPath,seriesRules
        }
      );

      await page.route(
        url=>url.href===localUrl,
        async route=>{

          const status=restored
            ?200:scenario.localStatus;

          if(status===200){

            await route.continue();

          }else{

            await route.fulfill({
              status,
              contentType:"text/plain",
              headers:{
                "cache-control":"no-store"
              },
              body:"Controlled local cover outage"
            });
          }
        }
      );

      await page.route(
        url=>url.href===remoteUrl,
        async route=>{

          const status=restored
            ?200:scenario.remoteStatus;

          await route.fulfill({
            status,
            contentType:status===200
              ?"image/jpeg":"text/plain",
            headers:{
              "cache-control":"no-store"
            },
            body:status===200
              ?jpeg:Buffer.from(
                "Controlled remote cover outage"
              )
          });
        }
      );

      page.on("response",response=>{

        if(
          response.url()!==localUrl&&
          response.url()!==remoteUrl
        )return;

        const entry={
          phase:restored?"restored":"failure",
          url:response.url(),
          status:response.status()
        };

        network.push(entry);

        console.log(
          "INTEGRATION_HTTP:",
          JSON.stringify(entry)
        );
      });

      const isTV=scenario.media==="tv";

      const catalog=page.locator(
        isTV?"#view-series-collections":
          "#view-collections"
      );

      const grid=catalog.locator(
        isTV?"[data-tv-grid]":"#cat-grid"
      );

      const card=grid.locator(
        `.collection-card[data-t="${scenario.id}"]`
      );

      const layout=name=>catalog.locator(
        `[data-kg-layout="${isTV?"tv-catalog":"catalog"}"]`+
        `[data-mode="${name}"]`
      );

      const container=card.locator(
        scenario.layout==="grid"
          ?".kg-catalog-grid-cover"
          :".kg-catalog-preview-art"
      );

      const image=container.locator("img");

      async function openCatalog(reload=false){

        const response=reload
          ?await page.reload({
              waitUntil:"domcontentloaded"
            })
          :await page.goto("/",{
              waitUntil:"domcontentloaded"
            });

        expect(response.status()).toBe(200);

        await expect(
          page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:15000});

        if(!(await catalog.isVisible())){

          if(isTV&&!(await page.locator(
            "#kg-series-hub"
          ).isVisible())){

            await page.locator(
              "#kg-mode-series"
            ).click();

            await expect(
              page.locator("#kg-series-hub")
            ).toBeVisible();
          }

          await page.locator(
            '[data-view="collections"]:visible'
          ).first().click();
        }

        await expect(catalog).toBeVisible();

        if(scenario.editorial){

          const chip=catalog.locator(
            '#cat-chips [data-f="curated"]'
          );

          await chip.click();
        }

        await layout(scenario.layout).click();

        await expect(
          layout(scenario.layout)
        ).toHaveAttribute("aria-pressed","true");

        await expect(grid).toHaveClass(
          scenario.layout==="grid"
            ?"kg-three-columns"
            :"kg-catalog-list"
        );

        await expect(card).toHaveCount(1);

        await card.scrollIntoViewIfNeeded();
        await expect(card).toBeVisible();
        await expect(container).toBeVisible();
      }

      const decoded=async()=>image.evaluate(el=>({
        src:el.currentSrc,
        decoded:el.complete&&
          el.naturalWidth>0&&
          el.naturalHeight>0
      }));

      const originalSource=
        scenario.editorial?remoteUrl:localUrl;

      const originalStatus=
        scenario.editorial
          ?scenario.remoteStatus
          :scenario.localStatus;

      await openCatalog();

      pass("Real catalog and exact target card opened");

      await expect.poll(
        ()=>network.some(row=>
          row.phase==="failure"&&
          row.url===originalSource&&
          row.status===originalStatus
        )
      ).toBe(true);

      await expect.poll(
        ()=>page.evaluate(
          ({layout,src})=>
            window.__coverErrors.some(
              row=>row.layout===layout&&row.src===src
            ),
          {
            layout:scenario.layout,
            src:originalSource
          }
        )
      ).toBe(true);

      const failedImages=await page.evaluate(
        ()=>window.__coverErrors
      );

      const targetedErrors=failedImages.filter(
        row=>row.layout===scenario.layout
      );

      const firstError=targetedErrors.find(
        row=>row.src===originalSource
      );

      expect(
        JSON.parse(firstError.fallbacks)
      ).toEqual(
        scenario.layout==="grid"?[]:[remoteUrl]
      );

      pass("Controlled HTTP failure reaches actual card image handler");

      if(scenario.expected==="remote"){

        await expect(image).toHaveCount(1);

        await expect.poll(decoded).toEqual({
          src:remoteUrl,
          decoded:true
        });

        await expect(image).toBeVisible();

        expect(network.some(row=>
          row.phase==="failure"&&
          row.url===remoteUrl&&
          row.status===200
        )).toBe(true);

      }else{

        await expect(image).toHaveCount(0);

        if(scenario.expected==="placeholder"){

          await expect(
            container.locator("span")
          ).toBeVisible();

          await expect.poll(
            ()=>network.some(row=>
              row.phase==="failure"&&
              row.url===remoteUrl&&
              row.status===503
            )
          ).toBe(true);
        }
      }

      const failureState={
        expected:scenario.expected,
        imageCount:await image.count(),
        src:await image.count()
          ?await image.evaluate(el=>el.currentSrc)
          :null,
        placeholderVisible:
          scenario.expected==="placeholder"
            ?await container.locator("span").isVisible()
            :null
      };

      pass("Exact fallback or diagnostic grid removal verified");

      await expect(
        card.locator(".kg-catalog-title button")
      ).toBeVisible();

      expect(errors).toEqual([]);

      pass("Collection card remains usable without JavaScript errors");

      const failureErrors=await page.evaluate(
        ()=>window.__coverErrors
      );

      restored=true;

      await openCatalog(true);

      await expect(image).toHaveCount(1);

      await expect.poll(decoded).toEqual({
        src:originalSource,
        decoded:true
      });

      await expect(image).toBeVisible();

      await expect.poll(
        ()=>network.some(row=>
          row.phase==="restored"&&
          row.url===originalSource&&
          row.status===200
        )
      ).toBe(true);

      expect(errors).toEqual([]);

      const recovery=await image.evaluate(el=>({
        src:el.currentSrc,
        width:el.naturalWidth,
        height:el.naturalHeight
      }));

      pass("Reload after HTTP restoration restores exact original artwork");

      console.log(
        "COVER_INTEGRATION_EVIDENCE:",
        JSON.stringify({
          name:scenario.name,
          id:scenario.id,
          layout:scenario.layout,
          localUrl,
          remoteUrl,
          failureErrors,
          firstError,
          failureState,
          recovery,
          network
        })
      );

      expect(checks).toBe(5);

      console.log("CHECKS:",checks);
      console.log("PAGE_ERRORS:",JSON.stringify(errors));

      console.log(
        "LOCAL_COVER_INTEGRATION:",
        scenario.name,"PASS"
      );
    }
  );
}
