const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

for (const type of ["movie", "tv"]) {
  test(`FT-03.11 real watched history ${type}`,
    async ({page, context}) => {

    test.setTimeout(120000);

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

    const allIds=[
      identity(981101),
      identity(981106),
      identity(981102)
    ];

    const originalCache=await rawCache();

    const networkCount=requests.length;

    expect(await watched(981101)).toBe(false);

    expect(await mark(981101,"IT")).toBe(true);

    await expect.poll(
      ()=>watched(981101)
    ).toBe(true);

    await expect.poll(ids).toEqual(allIds);

    pass("Real watched record saved with exclusion disabled");

    await setting(true);

    await expect.poll(ids).toEqual([
      identity(981106),
      identity(981102)
    ]);

    pass("Watched exact recommendation hidden");

    expect(await rawCache()).toBe(originalCache);

    pass("Exact watched item retained in cache");

    const historyState=()=>page.evaluate(()=>{
      return Object.fromEntries(
        ["watched","seen","visited","kgSeries.watched",
         "kgCinemaDiaryNotes"].map(key=>[
          key,localStorage.getItem(key)
        ])
      );
    });

    const historyBeforeCancel=await historyState();
    const cardsBeforeCancel=await ids();

    await openWatch(981102,"US");

    expect(await historyState()).toEqual(
      historyBeforeCancel
    );

    expect(await ids()).toEqual(
      cardsBeforeCancel
    );

    pass("Opening confirmation preserves history and cards");

    await sheet.locator(".kg-vn-close").click();

    await finishWatch(false);

    expect(await watched(981102)).toBe(false);

    expect(await historyState()).toEqual(
      historyBeforeCancel
    );

    await expect.poll(ids).toEqual(
      cardsBeforeCancel
    );

    expect(await rawCache()).toBe(originalCache);

    pass("Cancellation preserves history and recommendation");

    expect(await mark(981102,"US")).toBe(true);

    await expect.poll(
      ()=>watched(981102)
    ).toBe(true);

    await expect.poll(ids).toEqual([
      identity(981106)
    ]);

    pass("Real watched event hides partial recommendation");

    const persisted=await page.evaluate(
      ({type,offset})=>{
        const movie=JSON.parse(
          localStorage.getItem("watched")||"[]"
        );

        const tv=JSON.parse(
          localStorage.getItem("kgSeries.watched")||"{}"
        );

        return {
          exact:type==="tv"
            ? Boolean(tv[offset+981101])
            : movie.some(f=>Number(f.id)===981101),

          partial:type==="tv"
            ? Boolean(tv[offset+981102])
            : movie.some(f=>Number(f.id)===981102),

          opposite:type==="tv"
            ? movie.some(f=>Number(f.id)===981101)
            : Boolean(tv[1000000000000+981101])
        };
      },
      {type,offset}
    );

    expect(persisted).toEqual({
      exact:true,
      partial:true,
      opposite:false
    });

    pass("Real Movie and TV storage remains independent");

    const oppositeId=type==="tv"
      ? 981101
      : 1000000000000+981101;

    expect(await page.evaluate(
      id=>Boolean(window.KGIsFilmWatched(id)),
      oppositeId
    )).toBe(false);

    pass("Matching raw ID in opposite media is not watched");

    await setting(false);

    await expect.poll(ids).toEqual(allIds);

    expect(await watched(981101)).toBe(true);
    expect(await watched(981102)).toBe(true);

    pass("Disabling restores cards without deleting history");

    await setting(true);

    await expect.poll(ids).toEqual([
      identity(981106)
    ]);

    pass("Re-enabling excludes existing watched records");

    expect(await rawCache()).toBe(originalCache);
    expect(requests.length).toBe(networkCount);

    pass("No recommendation reload or cache mutation");

    expect(await mark(981106,"IT")).toBe(true);

    await expect.poll(ids).toEqual([]);

    pass("Entire watched pool excluded");

    expect(await rawCache()).toBe(originalCache);

    pass("All watched candidates preserved in cache");

    await setting(false);

    await expect.poll(ids).toEqual(allIds);

    pass("Completed pool restored without network");

    await setting(true);

    await expect.poll(ids).toEqual([]);

    await page.reload({
      waitUntil:"domcontentloaded"
    });

    await expect.poll(()=>page.evaluate(
      ()=>Boolean(
        window.KGViewingPreferences &&
        window.KGSeries &&
        window.KGHomeRecommendationsController
      )
    )).toBe(true);

    await expect(
      page.locator("#kg-launch-splash")
    ).toHaveCount(0,{timeout:15000});

    if(type==="tv"){
      const active=await page.evaluate(
        ()=>window.KGSeries.active
      );

      if(!active){
        await page.locator("#kg-mode-series").click();
      }

      await expect(
        page.locator("#view-series")
      ).toBeVisible();
    }

    expect(await page.evaluate(
      ()=>window.KGViewingPreferences.get("recommendations")
    )).toBe(true);

    for(const id of [981101,981106,981102]){
      expect(await watched(id)).toBe(true);
    }

    pass("Actual history and exclusion survive reload");

    const restored=await page.evaluate(
      async type=>{
        const controller=
          window.KGHomeRecommendationsController;

        return type==="tv"
          ? controller.series.refresh()
          : controller.refresh();
      },
      type
    );

    console.log(
      "REFRESH_RESULT:",type,
      JSON.stringify(restored ?? null)
    );

    expect(await rawCache()).toBe(originalCache);

    expect(requests.length).toBe(networkCount);

    expect(await page.evaluate(
      ()=>window.KGPersonalPreferences.get().enabled
    )).toBe(true);

    await expect.poll(ids).toEqual([]);

    await expect(section).toBeHidden();

    console.log(
      "RELOAD_CACHE_UNCHANGED:",type,true
    );

    console.log(
      "RELOAD_ADDITIONAL_REQUESTS:",
      type,requests.length-networkCount
    );

    pass("Reload restores filtered cached recommendations");

    await setting(false);

    await expect.poll(ids).toEqual(allIds);

    pass("Reloaded cache restores all watched cards");

    expect(await rawCache()).toBe(originalCache);

    expect(requests.length).toBe(networkCount);

    pass("No additional recommendation discovery requests");

    expect(errors).toEqual([]);

    pass("No JavaScript errors");

    expect(passed).toBe(35);

    console.log("MEDIA:",type);
    console.log("CHECKS_PASSED:",passed);
    console.log("PAGE_ERRORS:",errors.length);
    console.log("RESULT: FT031152_BROWSER_PASS",type);
  });
}
