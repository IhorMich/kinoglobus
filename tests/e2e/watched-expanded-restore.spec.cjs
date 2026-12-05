const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

for (const type of ["movie", "tv"]) {
  test(`FT-03.11 expanded watched restore ${type}`,
    async ({page, context}) => {

    test.setTimeout(180000);

    const errors = [];
    const requests = [];
    let armed = false;
    let passed = 0;

    page.on("pageerror", error =>
      errors.push(error.message)
    );

    function pass(label) {
      passed++;
      console.log("PASS:", type, label);
    }

    function fixture(id, country, genre = 37) {
      const title = `${country} western ${id}`;

      return {
        id,
        title,
        original_title: title,
        name: title,
        original_name: title,
        release_date: "1965-05-01",
        first_air_date: "1965-05-01",
        genre_ids: [genre],
        origin_country: [country],
        production_countries: [
          {iso_3166_1: country}
        ],
        original_language:
          country === "IT" ? "it" : "en",
        adult: false,
        vote_average: 8,
        vote_count: 2000,
        popularity: 50,
        poster_path: null,
        backdrop_path: null,
        overview: title
      };
    }

    await installHttpMock(context);

    await context.route(
      new RegExp(
        `https://api\\.themoviedb\\.org/3/discover/${type}\\?`
      ),
      async route => {
        const url = new URL(route.request().url());
        const params = url.searchParams;

        const genre = params.get("with_genres");
        const country = params.get("with_origin_country");

        const exact =
          genre === "37" && country === "IT";

        const partial =
          (genre === "37" && !country) ||
          (!genre && country === "IT");

        if (!armed || (!exact && !partial)) {
          await route.fallback();
          return;
        }

        const number = Number(
          params.get("page") || 1
        );

        requests.push({
          mode: exact ? "exact" : "partial",
          page: number,
          genre,
          country
        });

        const results = exact
          ? number === 1
            ? [
                fixture(981101, "IT"),
                fixture(981102, "US")
              ]
            : [
                fixture(981101, "IT"),
                fixture(981106, "IT")
              ]
          : [
              fixture(981101, "IT"),
              fixture(981102, "US"),
              fixture(981106, "IT")
            ];

        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            page: number,
            total_pages: exact ? 2 : 1,
            total_results: exact ? 4 : 3,
            results
          })
        });
      }
    );

    await context.addInitScript(key => {
      if(localStorage.getItem("ft03115Initialized"))return;
      localStorage.setItem("ft03115Initialized","1");
      localStorage.setItem("watched","[]");
      localStorage.setItem("seen","[]");
      localStorage.setItem("visited","{}");
      localStorage.setItem("kgSeries.watched","{}");
      localStorage.setItem("kgHideWatchedRecommendations","false");

      localStorage.setItem(
        "tmdbKey", JSON.stringify(key)
      );

      localStorage.setItem(
        "kgPersonalPreferences",
        JSON.stringify({
          enabled: false,
          genres: [],
          countries: [],
          decades: []
        })
      );

      localStorage.removeItem(
        "kgHomePersonalMovieCache"
      );

      localStorage.removeItem(
        "kgHomePersonalTvCache"
      );
    }, API_KEY);

    await page.goto("/", {
      waitUntil: "domcontentloaded"
    });

    await expect.poll(() =>
      page.evaluate(() => Boolean(
        window.KGPersonalPreferences &&
        window.KGHomeRecommendationsController
      ))
    ).toBe(true);

    await expect(
      page.locator("#kg-launch-splash")
    ).toHaveCount(0, {timeout: 15000});

    if (type === "tv") {
      await page.locator("#kg-mode-series").click();

      await expect(
        page.locator("#view-series")
      ).toBeVisible();

      await expect.poll(() =>
        page.evaluate(() => window.KGSeries.active)
      ).toBe(true);
    }

    const section = page.locator(
      `#kg-home-personal-${type}`
    );

    const cards = section.locator(
      '[data-recommendation-action="film"]'
    );

    const more = section.locator(
      '[data-recommendation-action="more"]'
    );

    const offset =
      type === "tv" ? 1000000000000 : 0;

    const identity = id => String(offset + id);

    const ids = () => cards.evaluateAll(
      buttons => buttons.map(
        button => button.dataset.id
      )
    );

    const cacheKey = type === "tv"
      ? "kgHomePersonalTvCache"
      : "kgHomePersonalMovieCache";

    const readCache = () =>
      page.evaluate(key =>
        JSON.parse(localStorage.getItem(key)),
        cacheKey
      );

    armed = true;

    await page.evaluate(async media => {
      const p = window.KGPersonalPreferences;
      const c =
        window.KGHomeRecommendationsController;

      p.setGenres([37]);
      p.setCountries(["IT"]);
      p.setDecades([]);
      p.setEnabled(true);

      await (
        media === "tv"
          ? c.series.refresh(true)
          : c.refresh(true)
      );
    }, type);

    await expect(section).toBeVisible();

    await expect.poll(ids).toEqual([
      identity(981101)
    ]);

    pass("Only Italian western initially displayed");

    expect(requests.some(r =>
      r.mode === "exact" && r.page === 1
    )).toBe(true);

    pass("Actual exact discovery request");

    expect(requests.filter(r =>
      r.mode === "partial"
    )).toHaveLength(0);

    pass("No premature partial requests");

    await expect(more).toHaveText("Ещё");
    await expect(more).toBeEnabled();

    pass("Exact continuation button available");

    const initial = await readCache();

    expect(initial.exactPagination.exhausted)
      .toBe(false);

    expect(initial.partialItems).toEqual([]);

    pass("Initial cache contains exact results only");

    await more.click();

    await expect.poll(ids).toEqual([
      identity(981101),
      identity(981106)
    ]);

    pass("Network continuation adds exact film");

    expect(requests.filter(r =>
      r.mode === "exact" && r.page === 2
    )).toHaveLength(1);

    pass("Second exact page requested once");

    expect(new Set(await ids()).size).toBe(2);

    pass("Cross-page duplicate excluded");

    await expect(more).toHaveText(
      "Также может понравиться"
    );

    pass("Partial button appears after exact exhaustion");

    expect(requests.filter(r =>
      r.mode === "partial"
    )).toHaveLength(0);

    pass("Partial search remains lazy");

    const complete = await readCache();

    expect(complete.exactPagination.exhausted)
      .toBe(true);

    expect(complete.partialPagination).toBeNull();

    pass("Exact cursor completed independently");

    await more.click();

    await expect.poll(ids).toEqual([
      identity(981101),
      identity(981106),
      identity(981102)
    ]);

    pass("American western appears only after explicit click");

    expect(requests.some(r =>
      r.mode === "partial"
    )).toBe(true);

    pass("Actual partial discovery request");

    const final = await readCache();

    expect(final.items.map(x => String(x.id)))
      .toEqual([
        identity(981101),
        identity(981106)
      ]);

    expect(final.partialItems.map(x => String(x.id)))
      .toEqual([identity(981102)]);

    pass("Exact and partial identities stored separately");

    expect(new Set(await ids()).size).toBe(3);

    pass("Combined display contains no duplicates");

    await expect(more).toHaveCount(0);

    pass("Button removed after both searches complete");


    const rawCache = () => page.evaluate(
      key => localStorage.getItem(key),
      cacheKey
    );

    const watched = id => page.evaluate(
      value => Boolean(window.KGIsFilmWatched(value)),
      offset+id
    );

    const sheet=page.locator(
      "#kg-viewing-note[open]"
    );

    const openWatch=async(id,country)=>{
      expect(await watched(id)).toBe(false);

      await page.evaluate(({film,type})=>{
        const item=type==="tv"
          ?window.KGSeries.normalize(film)
          :film;

        window.__ft03115WatchResult={
          settled:false,
          value:null,
          error:null
        };

        const state=window.__ft03115WatchResult;

        Promise.resolve(
          window.KGToggleWatched(item)
        ).then(value=>{
          state.value=value;
          state.settled=true;
        },error=>{
          state.error=String(error);
          state.settled=true;
        });
      },{film:fixture(id,country),type});

      await expect(sheet).toBeVisible();

      await expect(
        sheet.locator("#kg-vn-title")
      ).toContainText(`${country} western ${id}`);

      await expect(
        sheet.locator(".kg-vn-heading p")
      ).toContainText(
        type==="tv"
          ?"Просмотр сериала"
          :"Просмотр фильма"
      );

      expect(await watched(id)).toBe(false);

      expect(await page.evaluate(
        ()=>window.__ft03115WatchResult.settled
      )).toBe(false);
    };

    const finishWatch=async(expected)=>{
      await expect(sheet).toHaveCount(0);

      await expect.poll(
        ()=>page.evaluate(
          ()=>window.__ft03115WatchResult
        ),
        {timeout:5000}
      ).toEqual({
        settled:true,
        value:expected,
        error:null
      });
    };

    const mark=async(id,country)=>{
      await openWatch(id,country);

      await sheet.locator(
        '[data-date-preset="today"]'
      ).click();

      await sheet.locator(
        'button[type="submit"]'
      ).click();

      await finishWatch(true);

      await expect.poll(
        ()=>watched(id)
      ).toBe(true);

      return true;
    };

    const setting = enabled => page.evaluate(
      value => window.KGViewingPreferences.set(
        "recommendations",value
      ),
      enabled
    );


    const expandedIds=Array.from(
      {length:29},
      (_,i)=>982001+i
    );

    const expected=expandedIds.map(identity);

    const moreButton=section.locator(
      '[data-recommendation-action="more"]'
    );

    const partialBoundary=section.locator(
      '[data-recommendation-boundary="partial"]'
    );

    await page.evaluate(
      ({key,items,type,offset})=>{
        const cache=JSON.parse(
          localStorage.getItem(key)
        );

        if(!cache.items?.length ||
           !cache.partialItems?.length){
          throw Error("Completed cache missing");
        }

        const exactTemplate=cache.items[0];
        const partialTemplate=cache.partialItems[0];

        const prepared=items.map((item,index)=>{
          const template=index<15
            ?exactTemplate
            :partialTemplate;

          const value={
            ...template,
            ...item
          };

          return type==="tv"
            ?window.KGSeries.normalize(value)
            :value;
        });

        if(!prepared.every(
          (item,index)=>
            Number(item.id)===offset+982001+index
        )){
          throw Error("Invalid candidate identity");
        }

        cache.items=prepared.slice(0,15);
        cache.partialItems=prepared.slice(15);

        localStorage.setItem(
          key,JSON.stringify(cache)
        );

      },
      {
        key:cacheKey,
        type,
        offset,
        items:expandedIds.map(
          (id,index)=>fixture(
            id,index<15?"IT":"US"
          )
        )
      }
    );

    pass("Prepared cache contains 29 unique candidates");

    // Create a genuine watched record through
    // the accepted confirmation form.

    expect(await mark(981101,"IT")).toBe(true);

    // Reuse the actual record structure to prepare
    // 24 historical watched entries in the fixture.

    await page.evaluate(
      ({type,offset,ids})=>{
        if(type==="tv"){
          const key="kgSeries.watched";

          const history=JSON.parse(
            localStorage.getItem(key)||"{}"
          );

          const template=history[offset+981101];

          if(!template){
            throw Error("Real series record missing");
          }

          for(const id of ids){
            const identity=offset+id;

            history[identity]=
              typeof template==="object"
                ?{...template,id:identity}
                :template;
          }

          localStorage.setItem(
            key,JSON.stringify(history)
          );

        }else{
          const key="watched";

          const history=JSON.parse(
            localStorage.getItem(key)||"[]"
          );

          const template=history.find(
            item=>Number(item.id)===981101
          );

          if(!template){
            throw Error("Real movie record missing");
          }

          const added=ids.map(
            id=>({...template,id})
          );

          localStorage.setItem(
            key,JSON.stringify([...history,...added])
          );

          const seen=JSON.parse(
            localStorage.getItem("seen")||"[]"
          );

          localStorage.setItem(
            "seen",
            JSON.stringify([...new Set([...seen,...ids])])
          );
        }
      },
      {
        type,
        offset,
        ids:expandedIds.slice(0,24)
      }
    );

    await page.reload({
      waitUntil:"domcontentloaded"
    });

    await expect(
      page.locator("#kg-launch-splash")
    ).toHaveCount(0,{timeout:15000});

    if(type==="tv"){
      if(!await page.evaluate(
        ()=>window.KGSeries.active
      )){
        await page.locator("#kg-mode-series").click();
      }

      await expect(
        page.locator("#view-series")
      ).toBeVisible();
    }

    await page.evaluate(async type=>{
      const api=window.KGHomeRecommendationsController;

      await (type==="tv"
        ?api.series.refresh()
        :api.refresh());
    },type);

    await expect.poll(ids).toEqual(
      expected.slice(0,12)
    );

    pass("Real controller restores initial 12 cards");

    const states=await page.evaluate(
      ids=>ids.map(
        id=>Boolean(window.KGIsFilmWatched(id))
      ),
      expandedIds.map(id=>offset+id)
    );

    expect(states).toEqual([
      ...Array(24).fill(true),
      ...Array(5).fill(false)
    ]);

    pass("Real history checker recognizes 24 watched cards");

    await moreButton.click();

    await expect.poll(ids).toEqual(
      expected.slice(0,24)
    );

    pass("Expanded from 12 to 24");

    await moreButton.click();

    await expect.poll(ids).toEqual(expected);

    await expect(moreButton).toHaveCount(0);
    await expect(partialBoundary).toHaveCount(1);

    pass("Expanded from 24 to 29");

    const baselineCache=await rawCache();
    const baselineRequests=requests.length;

    await setting(true);

    await expect.poll(ids).toEqual(
      expected.slice(24)
    );

    pass("Partial filtering 29 to 5");

    await setting(false);

    await expect.poll(ids).toEqual(expected);

    await expect(partialBoundary).toHaveCount(1);

    pass("Partial restoration 5 to 29");

    await setting(true);

    await expect.poll(ids).toEqual(
      expected.slice(24)
    );

    for(const id of expandedIds.slice(24)){
      expect(await mark(id,"US")).toBe(true);
    }

    await expect.poll(ids).toEqual([]);
    await expect(section).toBeHidden();

    pass("Complete filtering 29 to 0");

    expect(await rawCache()).toBe(baselineCache);
    expect(requests.length).toBe(baselineRequests);

    pass("Complete cache preserved without network");

    await setting(false);

    const actual=await ids();

    console.log("RESTORE_MEDIA:",type);
    console.log("RESTORE_EXPECTED:",29);
    console.log("RESTORE_ACTUAL:",actual.length);
    console.log("RESTORE_IDS:",JSON.stringify(actual));

    await expect.poll(ids).toEqual(expected);

    pass("Complete restoration 0 to 29");

    await expect(partialBoundary).toHaveCount(1);
    await expect(moreButton).toHaveCount(0);

    const sequence=await section.locator(
      '[data-recommendation-action="film"],' +
      '[data-recommendation-boundary="partial"]'
    ).evaluateAll(nodes=>nodes.map(node=>
      node.dataset.recommendationBoundary
        ?"BOUNDARY"
        :node.dataset.id
    ));

    expect(sequence).toEqual([
      ...expected.slice(0,15),
      "BOUNDARY",
      ...expected.slice(15)
    ]);

    pass("Restored partial boundary remains correct");

    expect(await rawCache()).toBe(baselineCache);
    expect(requests.length).toBe(baselineRequests);

    pass("Restoration causes no cache mutation or network");

    expect(errors).toEqual([]);

    console.log("PAGE_ERRORS:",errors.length);
    console.log("CHECKS_PASSED:",passed);
    console.log("RESULT: FT0311632_EXPANDED_PASS",type);
  });
}
