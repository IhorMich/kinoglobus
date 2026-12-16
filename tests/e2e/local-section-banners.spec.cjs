 "use strict";

const {test,expect}=
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock}=
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY}=
  require("../helpers/tmdb-http-mock.cjs");

const banners=[
  {
    "id": "oscar",
    "media": "movie",
    "route": "oscar",
    "path": "assets/oscar/oscar-hero.jpg",
    "selector": "img[src=\"./assets/oscar/oscar-hero.jpg\"]:visible",
    "width": 1376,
    "height": 768,
    "sha256": "0c3bd41ad1a6d0d3320c0a64b2c8c217ebe21f3a28e73fed097ea2bbda488c72"
  },
  {
    "id": "series-gold",
    "media": "tv",
    "route": "series-gold",
    "path": "assets/series-gold/gold-hero.webp",
    "selector": "img[src=\"./assets/series-gold/gold-hero.webp\"]:visible",
    "width": 1376,
    "height": 768,
    "sha256": "ae1885141e373c2f5e0b60ae57c82d4dbc1949ad80742d1f0f5349b5e5823bb7"
  },
  {
    "id": "hall",
    "media": "movie",
    "route": "hall",
    "path": "assets/hall-of-fame/banner.png",
    "selector": "img[data-hof-banner]:visible",
    "width": 1376,
    "height": 768,
    "sha256": "90b880f30e4bb66b287c9bcfa42c5b7b02e01bcdd09dff7f3b30a71ecbcce641"
  }
];

for(const banner of banners){

  test(
    "FT-04.11 Real section banner "+banner.id,
    async ({page,context,baseURL})=>{

      test.setTimeout(120000);

      const origin=new URL(baseURL).origin;

      const expectedUrl=new URL(
        "/"+banner.path,origin
      ).href;

      const errors=[];
      const evidence=[];

      let checks=0;

      const pass=label=>{
        checks++;
        console.log("PASS:",banner.id,label);
      };

      page.on("pageerror",error=>{
        errors.push(error.message);
      });

      await installHttpMock(context);

      await context.addInitScript(
        ({key,origin})=>{

          if(location.origin!==origin)return;

          localStorage.setItem(
            "tmdbKey",JSON.stringify(key)
          );

        },{key:API_KEY,origin}
      );

      const image=page.locator(banner.selector);

      async function openSection(reload=false){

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

        if(!(await image.isVisible())){

          if(banner.id==="hall"){

            await page.locator(
              '[data-view="hall"]:visible'
            ).first().click();

          }else{

            if(banner.media==="tv" &&
              !(await page.locator(
                "#view-series-collections"
              ).isVisible()) &&
              !(await page.locator(
                "#kg-series-hub"
              ).isVisible())){

              await page.locator(
                "#kg-mode-series"
              ).click();

              await expect(
                page.locator("#kg-series-hub")
              ).toBeVisible();
            }

            const route=page.locator(
              `[data-collection-route="${banner.route}"]:visible`
            );

            if(!(await route.count())){

              await page.locator(
                '[data-view="collections"]:visible'
              ).first().click();

            }

            await expect(route).toBeVisible();
            await route.click();
          }
        }

        await expect(image).toHaveCount(1);

        if(banner.id==="series-gold"){

          await expect.poll(
            ()=>image.evaluateAll(elements=>{

              if(elements.length!==1)return false;

              const el=elements[0];

              if(!el.isConnected)return false;

              el.scrollIntoView({
                block:"nearest",
                inline:"nearest",
                behavior:"instant"
              });

              const rect=el.getBoundingClientRect();

              return el.isConnected &&
                rect.width>0 &&
                rect.height>0 &&
                rect.bottom>0 &&
                rect.right>0 &&
                rect.top<window.innerHeight &&
                rect.left<window.innerWidth;

            }),
            {message:"Current Gold banner remains attached and in viewport"}
          ).toBe(true);

        }else{

          await image.scrollIntoViewIfNeeded();

        }

        await expect(image).toBeVisible();
      }

      async function verify(phase){

        await expect.poll(
          ()=>image.evaluate(el=>({
            src:el.currentSrc,
            complete:el.complete,
            width:el.naturalWidth,
            height:el.naturalHeight
          }))
        ).toEqual({
          src:expectedUrl,
          complete:true,
          width:banner.width,
          height:banner.height
        });

        await expect(image).toBeVisible();
        let row;
        await expect.poll(async () => {
          row = await image.evaluate(async el => {
            try {
              await el.decode();
            } catch (error) {
              if (el.isConnected) throw error;
              return null;
            }
            if (!el.isConnected) return null;
            const rect = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            return {
              src: el.currentSrc,
              width: el.naturalWidth,
              height: el.naturalHeight,
              complete: el.complete,
              renderedWidth: rect.width,
              renderedHeight: rect.height,
              display: style.display,
              visibility: style.visibility
            };
          });
          return Boolean(row && row.src === expectedUrl && row.renderedWidth > 0 && row.renderedHeight > 0);
        }, {message: "Current banner must finish decoding and have a layout"}).toBe(true);

        expect(row.renderedWidth)
          .toBeGreaterThan(0);

        expect(row.renderedHeight)
          .toBeGreaterThan(0);

        expect(row.display).not.toBe("none");
        expect(row.visibility).toBe("visible");

        evidence.push({
          phase,
          path:banner.path,
          ...row
        });
      }

      await openSection();

      pass("Section opened through real navigation");

      await verify("initial");

      pass("Exact original banner visible and decoded");

      await openSection(true);
      await verify("reopened");

      pass("Reload and reopen preserve exact banner");

      expect(errors).toEqual([]);

      pass("No page JavaScript errors");

      expect(checks).toBe(4);

      console.log(
        "BANNER_EVIDENCE:",
        JSON.stringify(evidence)
      );

      console.log("CHECKS:",checks);
      console.log("PAGE_ERRORS:",JSON.stringify(errors));

      console.log(
        "SECTION_BANNER:",banner.id,"PASS"
      );
    }
  );
}
