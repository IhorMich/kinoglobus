"use strict";

const {test,expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

test("FT-03.01 Global search navigation",
async ({page,context}) => {
  test.setTimeout(120000);

  const errors=[];
  const requests=[];
  let checks=0;

  const pass=message=>{
    checks++;
    console.log("PASS:",message);
  };

  page.on("pageerror",error=>
    errors.push(error.message)
  );

  const base=createCatalogHttpMock();

  const mock={
    async dispatch(input){
      const url=new URL(input.url);
      const response=await base.dispatch(input);

      if(/^\/3\/(movie|tv|person)\/\d+$/.test(
        url.pathname
      )){
        requests.push({
          path:url.pathname,
          status:response.status
        });
      }

      return response;
    }
  };

  await installHttpMock(context,{mock});

  await page.addInitScript(origin=>{
    if(location.origin!==origin)return;

    localStorage.setItem(
      "tmdbKey",
      JSON.stringify("moven-test-key")
    );

    localStorage.removeItem("kgSearchHistory.v1");
  },LOCAL_ORIGIN);

  const root=page.locator("#kg-global-search");
  const input=root.locator('input[type="search"]');
  const results=root.locator("[data-kgs-item]");

  const filmDialog=page.locator(
    "dialog.kg-film-dialog[open]"
  );

  const personDialog=page.locator(
    "#kg-person-modal[open]"
  );

  async function findEntity(kind){
    for(const query of [
      "Italy","Italia","Italian",
      "Test","Film","Series",
      "Actor","Director","Person",
      "Италия","Фильм","Сериал","Актёр"
    ]){
      const url=new URL(
        `https://api.themoviedb.org/3/search/${kind}`
      );

      url.search=new URLSearchParams({
        api_key:"moven-test-key",
        language:"ru-RU",
        query,
        page:"1"
      });

      const response=await base.dispatch({
        url:url.href,
        method:"GET",
        headers:{}
      });

      if(response.status!==200)continue;

      const data=typeof response.body==="string"
        ? JSON.parse(response.body)
        : response.body;

      for(const row of data?.results||[]){
        const title=kind==="movie"
          ? row.title : row.name;

        if(!title || row.adult || !row.id)continue;

        const detailURL=new URL(
          `https://api.themoviedb.org/3/${kind}/${row.id}`
        );

        detailURL.search=new URLSearchParams({
          api_key:"moven-test-key",
          language:"ru-RU"
        });

        const detail=await base.dispatch({
          url:detailURL.href,
          method:"GET",
          headers:{}
        });

        if(detail.status===200){
          return {
            kind,
            id:row.id,
            title
          };
        }
      }
    }

    throw new Error(
      "No suitable existing fixture for "+kind
    );
  }

  try{
    const entities={};

    for(const kind of ["movie","tv","person"]){
      entities[kind]=await findEntity(kind);
    }

    console.log(
      "FIXTURES:",
      JSON.stringify(entities,null,2)
    );

    const response=await page.goto("/",{
      waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(
      page.locator("#kg-launch-splash")
    ).toHaveCount(0,{timeout:15000});

    await page.locator(
      "[data-kg-search-open]:visible"
    ).first().click();

    await expect(root).toBeVisible();

    pass("Global search opened");

    for(const kind of ["movie","tv","person"]){
      const entity=entities[kind];

      await input.fill(entity.title);

      const label=kind==="movie"
        ? "Открыть фильм "+entity.title
        : kind==="tv"
          ? "Открыть сериал "+entity.title
          : "Открыть профиль "+entity.title;

      const target=results.and(
        root.getByRole("button",{
          name:label,
          exact:true
        })
      );

      await expect(target).toHaveCount(1,{
        timeout:15000
      });

      await expect(target).toBeVisible();

      const before=await results.evaluateAll(
        nodes=>nodes.map(node=>({
          index:node.dataset.kgsItem,
          title:node.querySelector(
            ".kgs-result-title"
          )?.textContent,
          label:node.getAttribute("aria-label")
        }))
      );

      const modes=kind==="person"
        ? ["result"] : ["result","info"];

      for(const mode of modes){
        const index=await target.getAttribute(
          "data-kgs-item"
        );

        const opener=mode==="result"
          ? target
          : root.locator(
            `[data-kgs-details="${index}"]`
          );

        await expect(opener).toBeVisible();

        await opener.click();

        if(kind==="person"){
          await expect(personDialog).toBeVisible();

          await expect(personDialog).toHaveAttribute(
            "data-person-id",
            String(entity.id)
          );

          await expect(personDialog.locator(
            "[data-kg-person-title]"
          )).not.toBeEmpty();

          await expect.poll(
            ()=>requests.some(record=>
              record.path===`/3/person/${entity.id}` &&
              record.status===200
            ),
            {timeout:15000}
          ).toBe(true);

          pass("Correct person profile opened");

          await personDialog.locator(
            "[data-kg-person-close]"
          ).click();

          await expect(personDialog).toHaveCount(0);
        }else{
          const expectedId=kind==="tv"
            ? String(1000000000000+Number(entity.id))
            : String(entity.id);

          await expect(filmDialog).toBeVisible({
            timeout:15000
          });

          await expect(filmDialog.locator(
            ".kg-film-detail[data-selected-film]"
          )).toHaveAttribute(
            "data-selected-film",
            expectedId,
            {timeout:15000}
          );

          pass(`Correct ${kind} opened via ${mode}`);

          await filmDialog.locator(
            ".kg-film-dialog-header [data-kg-film-back]"
          ).click();

          await expect(filmDialog).toHaveCount(0);
        }

        await expect(root).toBeVisible();

        await expect(input).toHaveValue(entity.title);

        await expect(target).toBeVisible();

        const after=await results.evaluateAll(
          nodes=>nodes.map(node=>({
            index:node.dataset.kgsItem,
            title:node.querySelector(
              ".kgs-result-title"
            )?.textContent,
            label:node.getAttribute("aria-label")
          }))
        );

        expect(after).toEqual(before);

        pass(`Search restored after ${kind}/${mode}`);
      }
    }

    await root.locator("[data-kgs-close]").click();

    await expect(root).toBeHidden();

    pass("Global search closed");

    expect(errors).toEqual([]);

    pass("No JavaScript errors");

    expect(checks).toBe(13);

    console.log("CHECKS:",checks);
    console.log(
      "RESULT: GLOBAL_SEARCH_NAVIGATION_PASS"
    );

  }finally{
    console.log(
      "DETAIL_REQUESTS:",
      JSON.stringify(requests,null,2)
    );

    console.log(
      "PAGE_ERRORS:",
      JSON.stringify(errors)
    );
  }
});
