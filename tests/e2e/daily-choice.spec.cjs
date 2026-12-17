"use strict";

const {test, expect} =
  require("../helpers/playwright-fixture.cjs");

const {installHttpMock} =
  require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
  require("../helpers/tmdb-http-routes.cjs");

const {API_KEY} =
  require("../helpers/tmdb-http-mock.cjs");

test("FT-02.07 daily choice and rotation",
  async ({page, context}) => {

  test.setTimeout(180000);

  const errors = [];
  const requests = [];
  const received = new Map();
  const base = createCatalogHttpMock();

  let failure = true;

  page.on("pageerror", e => errors.push(e.message));

  await installHttpMock(context, {
    mock: {
      async dispatch(input) {
        const url = new URL(input.url);
        const q = url.searchParams;

        const editorial =
          url.pathname === "/3/discover/movie" &&
          q.has("with_origin_country") &&
          q.has("with_original_language") &&
          q.get("vote_count.gte") === "30" &&
          q.get("vote_average.gte") === "6.5" &&
          q.get("sort_by") === "popularity.desc";

        if (editorial) {
          requests.push(Object.fromEntries(q));

          if (failure) {
            return {networkAbort:true};
          }
        }

        const result = await base.dispatch(input);

        if (editorial && result.status === 200) {
          for (const film of JSON.parse(result.body).results) {
            received.set(Number(film.id), film);
          }
        }

        return result;
      }
    }
  });

  await context.addInitScript(key => {
    if (location.origin === "http://127.0.0.1:4173") {
      localStorage.setItem("kgGlobeQuality", "economy");
      localStorage.setItem("tmdbKey", JSON.stringify(key));
    }
  }, API_KEY);

  const editorial=require("../../daily-editorial.js");
  const initialDate = new Date("2026-12-10T12:00:00Z");
  await page.clock.setFixedTime(initialDate);

  const feature = page.locator("#kg-home-feature");

  const open = feature.locator(
    '[data-home-act="open"]'
  );

  const retry = page.locator(
    '#kg-home-europe [data-home-act="retry"]'
  );

  async function openHome() {
    const response = await page.goto("/", {
      waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(page.locator("#kg-launch-splash"))
      .toHaveCount(0, {timeout:15000});

    await expect(feature).toBeVisible({
      timeout:30000
    });
  }

  async function readCache() {
    return page.evaluate(() => {
      const raw = localStorage.getItem("kgHomeEditorial");
      return raw ? JSON.parse(raw) : null;
    });
  }

  function dayNumber(date) {
    return Math.floor(
      (Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate()
      ) - Date.UTC(date.getUTCFullYear(),0,0))
      / 86400000
    );
  }

  async function verifyDaily(date, films) {
    const number = dayNumber(date);
    const expected = editorial.get("movie",date);
    expect(expected).not.toBeNull();

    expect(expected.id).toBe(
      date.toISOString().slice(0,10)==="2026-12-10"
        ?15774
        :639933
    );

    await expect(open).toHaveAttribute(
      "data-id", String(expected.id),
      {timeout:60000}
    );

    await expect(feature.getByText(
      `Выбор дня · Программа № ${number}`,
      {exact:true}
    )).toBeVisible();

    return expected;
  }

  await openHome();

  await page.locator("#kg-home-europe").scrollIntoViewIfNeeded();
  await expect(retry).toBeVisible({
    timeout:60000
  });

  await expect(page.locator(
    '#kg-home-europe [role="status"]'
  )).not.toHaveText("");

  await expect(open).toBeVisible();

  await expect(open).toHaveAttribute(
    "data-id","15774"
  );

  console.log("PASS: Calendar survives European palette network failure");

  failure = false;

  const before = requests.length;

  await retry.click();

  await expect.poll(() => requests.length, {
    timeout:60000
  }).toBeGreaterThan(before);

  await expect(open).toBeVisible({
    timeout:60000
  });

  await expect(retry).toHaveCount(0);

  await expect(open).toHaveAttribute(
    "data-id","15774"
  );

  console.log("PASS: Retry restores European palette without changing daily movie");

  const successfulRequests = requests.slice(before);

  for (const q of successfulRequests) {
    expect(q.include_adult).toBe("false");
    expect(q["vote_count.gte"]).toBe("30");
    expect(q["vote_average.gte"]).toBe("6.5");
    expect(q.sort_by).toBe("popularity.desc");
    expect(Number(q.page || 1)).toBeLessThanOrEqual(5);
  }

  console.log("PASS: Editorial request parameters");

  await expect.poll(async()=>{
    const current=await readCache();
    return current?.films?.length||0;
  },{timeout:60000}).toBeGreaterThan(1);

  const cache = await readCache();

  expect(cache).not.toBeNull();
  expect(Array.isArray(cache.films)).toBe(true);
  expect(cache.films.length).toBeGreaterThan(1);
  expect(cache.films.length).toBeLessThanOrEqual(14);

  const ids = cache.films.map(f => Number(f.id));

  expect(new Set(ids).size).toBe(ids.length);

  for (const film of cache.films) {
    expect(received.has(Number(film.id))).toBe(true);
    expect(Number(film.vote_average)).toBeGreaterThanOrEqual(6.5);
    expect(Number(film.vote_count)).toBeGreaterThanOrEqual(30);
    expect(film._homeProductionCountries).toContain(film._cc);
    expect(film._homeProductionCountries).not.toContain("US");
  }

  console.log("PASS: Verified unique editorial candidates");

  const first = await verifyDaily(
    initialDate, cache.films
  );

  console.log("PASS: Exact approved editorial date and programme number");

  await expect(feature.locator("h3")).not.toHaveText("");

  await expect(feature.getByText(
    `★ ${new Intl.NumberFormat("ru-RU", {minimumFractionDigits:1, maximumFractionDigits:1}).format(Number(first.vote_average))}`,
    {exact:true}
  )).toBeVisible();

  await expect(feature.locator(".kg-day-poster"))
    .toBeVisible();

  await expect(feature.locator(".kg-clip3"))
    .not.toHaveText("");

  console.log("PASS: Daily card content");

  const paletteIds = await page.locator(
    "#kg-home-europe [data-home-meta]"
  ).evaluateAll(nodes =>
    nodes.map(n => Number(n.dataset.homeMeta))
  );

  expect(paletteIds.length).toBeGreaterThan(0);
  expect(paletteIds).not.toContain(Number(first.id));
  expect(new Set(paletteIds).size).toBe(paletteIds.length);

  console.log("PASS: No daily film duplicate in European palette");

  await open.click();

  await expect(feature.locator(
    `[data-selected-film="${first.id}"]`
  )).toBeVisible({timeout:30000});

  console.log("PASS: Correct daily film opened");

  await feature.locator(
    '[data-act="close-film"]'
  ).click();

  await expect(open).toHaveAttribute(
    "data-id", String(first.id)
  );

  console.log("\n=== MOVIE DAILY ARTWORK INTERACTION ===");

  const dailyArtworkCard=feature.locator(
    ".kg-moven-day-card"
  );

  await expect(dailyArtworkCard).toBeVisible();

  await dailyArtworkCard.evaluate(card=>{
    card.scrollIntoView({
      block:"center",
      inline:"nearest",
      behavior:"instant"
    });
  });

  await page.evaluate(()=>new Promise(resolve=>
    requestAnimationFrame(()=>
      requestAnimationFrame(resolve)
    )
  ));

  const artworkPoint=await dailyArtworkCard.evaluate(card=>{
    const rect=card.getBoundingClientRect();
    const art=card.querySelector(".kg-moven-day-art");
    if(!art)return null;

    const ar=art.getBoundingClientRect();

    const left=Math.max(rect.left,ar.left,1);
    const right=Math.min(rect.right,ar.right,innerWidth-1);
    const top=Math.max(rect.top,ar.top,1);
    const bottom=Math.min(rect.bottom,ar.bottom,innerHeight-1);

    for(let y=top+2;y<bottom;y+=4){
      for(let x=left+2;x<right;x+=4){
        const hit=document.elementFromPoint(x,y);

        if(!hit || !card.contains(hit))continue;

        if(hit.closest(
          ".kg-moven-day-copy,button,a,input,select,textarea,label,[role='button'],[data-home-act],[data-kg-bookmark],[data-act]"
        ))continue;

        return {
          x,y,
          target:hit.tagName,
          className:String(hit.className||"")
        };
      }
    }

    return null;
  });

  expect(
    artworkPoint,
    "No visible unobstructed artwork point"
  ).not.toBeNull();

  console.log(
    "ARTWORK_HIT_POINT:",
    JSON.stringify(artworkPoint)
  );

  const beforeArtworkScroll=await page.evaluate(
    ()=>window.scrollY
  );

  const hasTouch=await page.evaluate(
    ()=>navigator.maxTouchPoints>0
  );

  if(hasTouch){

    await page.touchscreen.tap(
      artworkPoint.x,
      artworkPoint.y
    );

    console.log("ARTWORK_INPUT: TOUCH");

  }else{

    await page.mouse.click(
      artworkPoint.x,
      artworkPoint.y
    );

    console.log("ARTWORK_INPUT: MOUSE");
  }

  await expect(feature.locator(
    `[data-selected-film="${first.id}"]`
  )).toBeVisible({timeout:30000});

  await expect(feature.locator(
    "[data-selected-film]"
  )).toHaveCount(1);

  console.log(
    "PASS: Artwork opens exact daily movie"
  );

  console.log(
    "PASS: Only one inline card opened"
  );

  await feature.locator(
    '[data-act="close-film"]'
  ).click();

  await expect(feature.locator(
    "[data-selected-film]"
  )).toHaveCount(0);

  await expect(open).toHaveAttribute(
    "data-id",String(first.id)
  );

  await expect(open).toHaveCount(1);

  await expect(dailyArtworkCard).toBeVisible();

  console.log(
    "ARTWORK_RETURN_SCROLL:",
    JSON.stringify({
      before:beforeArtworkScroll,
      after:await page.evaluate(()=>window.scrollY)
    })
  );

  console.log(
    "PASS: Closing artwork-opened card restores hero"
  );

  console.log("ARTWORK_INTERACTION: PASS");


  console.log("PASS: Daily film closes correctly");

  await openHome();

  await verifyDaily(initialDate, cache.films);

  console.log("PASS: Same daily film after reload");

  const nextDate = new Date("2026-12-11T12:00:00Z");

  await page.clock.setFixedTime(nextDate);

  await openHome();

  const second = await verifyDaily(
    nextDate, cache.films
  );

  expect(second.id).not.toBe(first.id);

  console.log("PASS: Next UTC day selects next film");

  expect(errors, errors.join("\n")).toEqual([]);

  console.log("PASS: No JavaScript errors");

  console.log("DAILY_IDENTITIES:", JSON.stringify({
    first:first.id,
    second:second.id,
    candidates:ids.length
  }));


  // The editorial movie hero must never join
  // the discovery frame shared with TV.

  const movieHero = page.locator("#kg-home-feature");
  const seriesHero = page.locator(
    "#kg-series-hub [data-sh-hero]"
  );

  async function switchHomeMedia(name) {
    await page.getByRole("tab", {
      name, exact:true
    }).click();
  }

  async function verifyHomeIsolation(media, label) {
    const isMovie = media === "movie";

    await expect.poll(() =>
      page.evaluate(() =>
        Boolean(window.KGSeries?.active)
      )
    ).toBe(!isMovie);

    await expect(movieHero).toHaveCount(1);

    // Check ownership, not merely CSS visibility.
    expect(await movieHero.evaluate(el =>
      el.parentElement.id
    )).toBe("view-films");

    if(isMovie) {
      await expect(movieHero).toBeVisible();
      await expect(seriesHero).toBeHidden();

      await expect(
        page.locator("#kg-home-releases")
      ).toBeVisible();

      await expect(
        page.locator("#kg-home-europe")
      ).toBeVisible();

      await expect(movieHero.locator(
        '[data-home-act="open"]'
      )).toHaveAttribute("data-id",String(second.id));

    } else {
      await expect(movieHero).toBeHidden();

      await expect(seriesHero).toBeVisible({
        timeout:30000
      });

      await expect(
        page.locator("#kg-home-releases")
      ).toBeHidden();

      await expect(
        page.locator("#kg-home-editorial")
      ).toBeHidden();

      await expect(
        page.locator("#view-series #kg-home-feature")
      ).toHaveCount(0);
    }

    expect(await page.evaluate(() =>
      document.documentElement.scrollWidth
        <= innerWidth+1
    )).toBe(true);

    const metrics = await page.evaluate(() => {
      const describe = el => {
        if(!el)return null;
        const r=el.getBoundingClientRect();
        return {
          parent:el.parentElement?.id,
          top:Math.round(r.top+scrollY),
          width:Math.round(r.width),
          height:Math.round(r.height)
        };
      };

      return {
        movie:describe(
          document.getElementById("kg-home-feature")
        ),
        tv:describe(document.querySelector(
          "#kg-series-hub [data-sh-hero]"
        ))
      };
    });

    console.log("TAB_STATE:",label,
      JSON.stringify(metrics));

    console.log("PASS: Hero isolation "+label);
  }

  await verifyHomeIsolation(
    "movie","MOVIE_INITIAL"
  );

  await switchHomeMedia("Сериалы");
  await verifyHomeIsolation(
    "tv","SERIES_FIRST"
  );

  await switchHomeMedia("Кино");
  await verifyHomeIsolation(
    "movie","MOVIE_RETURN"
  );

  await switchHomeMedia("Сериалы");
  await verifyHomeIsolation(
    "tv","SERIES_SECOND"
  );

  expect(errors,errors.join("\n")).toEqual([]);

  console.log("PASS: No errors after media switching");
  console.log("TAB_ISOLATION: 4/4");


  console.log("=== HERO BOOKMARK LIFECYCLE ===");

  const removal=page.locator(
    "dialog.kg-confirm-dialog[open]"
  );

  const tvDaily=page.locator(
    "#kg-series-hub [data-sh-hero]"
  );

  const movieDaily=page.locator(
    "#kg-home-feature"
  );

  async function verifyBookmark(button,label){

    await expect(button).toHaveCount(1);
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();

    const id=await button.getAttribute("data-kg-bookmark");

    expect(Number.isSafeInteger(Number(id))).toBe(true);
    expect(Number(id)).toBeGreaterThan(0);

    const initial=await button.getAttribute("aria-pressed");

    expect(["true","false"]).toContain(initial);

    const records=()=>page.evaluate(()=>
      kgBookmarkIds().map(Number).sort((a,b)=>a-b)
    );

    const savedBefore=await records();

    async function checkState(value){
      await expect(button).toHaveAttribute(
        "data-kg-bookmark",id
      );

      await expect(button).toHaveAttribute(
        "aria-pressed",String(value)
      );

      await expect(button).toBeEnabled();

      await expect.poll(()=>page.evaluate(
        id=>kgIsBookmarked(Number(id)),id
      )).toBe(value);

      const current=await records();

      expect(current.filter(x=>x!==Number(id)))
        .toEqual(
          savedBefore.filter(x=>x!==Number(id))
        );
    }

    async function requestRemoval(){
      await button.click();

      await expect(removal).toBeVisible();

      await expect(removal.locator("h2"))
        .toHaveText("Убрать из закладок?");

      await expect(button).toBeDisabled();

      expect(await page.evaluate(
        id=>kgIsBookmarked(Number(id)),id
      )).toBe(true);
    }

    if(initial==="false"){
      await button.click();
      await checkState(true);

      console.log("PASS: Bookmark added "+label);
    }

    await requestRemoval();

    console.log("PASS: Removal confirmation "+label);

    await removal.locator(
      "[data-removal-cancel]"
    ).click();

    await expect(removal).toHaveCount(0);

    await checkState(true);

    console.log("PASS: Cancel preserves bookmark "+label);

    await requestRemoval();

    await removal.locator(
      "[data-removal-confirm]"
    ).click();

    await expect(removal).toHaveCount(0);

    await checkState(false);

    console.log("PASS: Confirmed removal "+label);

    if(initial==="true"){
      await button.click();
      await checkState(true);

      console.log("PASS: Initial bookmark restored "+label);
    }

    expect(await records()).toEqual(savedBefore);

    console.log("PASS: Original bookmark records preserved "+label);
    console.log("BOOKMARK_ID:",label,id);
  }

  async function measureControls(
    root,ratingSelector,actionSelector
  ){

    // Measure the actual resting state without
    // disabling application animations.

    async function styleSample(){
      return root.evaluate(async (el,selectors)=>{
        // In WebKit a finished transition may still expose the previous frame.
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const nodes=[
          el.querySelector(selectors[0]),
          el.querySelector(selectors[1]),
          el.querySelector(".kg-bookmark-button")
        ];

        return nodes.map(node=>{
          if(!node)throw new Error(
            "Missing measured control"
          );

          const css=getComputedStyle(node);

          const animations=node.getAnimations()
            .map(animation=>({
              type:animation.constructor.name,
              property:animation.transitionProperty||"",
              state:animation.playState,
              pending:animation.pending
            }));

          return {
            background:css.backgroundColor,
            backgroundImage:css.backgroundImage,
            color:css.color,
            radius:css.borderRadius,
            opacity:css.opacity,
            transition:css.transition,
            surface:css.getPropertyValue(
              "--kg-surface-container-high"
            ).trim(),
            primary:css.getPropertyValue(
              "--kg-primary"
            ).trim(),
            pressed:node.getAttribute("aria-pressed"),
            focused:node.matches(":focus"),
            hovered:node.matches(":hover"),
            animations
          };
        });

      },[ratingSelector,actionSelector]);
    }

    console.log("CONTROL_STYLE_INITIAL:",
      JSON.stringify(await styleSample()));

    let previousSample="";
    let stableSamples=0;

    await expect.poll(async()=>{
      const sample=await styleSample();

      const transitioning=sample.some(control=>
        control.animations.some(animation=>
          animation.type==="CSSTransition" &&
          (
            animation.state==="running" ||
            animation.pending
          )
        )
      );

      const bookmark=sample[2];
      if(bookmark.pressed==="false"){
        const surface="rgb("+bookmark.surface.split(/\s+/).join(", ")+")";
        if(bookmark.background!==surface){
          stableSamples=0;
          return false;
        }
      }
      const signature=JSON.stringify(sample);

      if(transitioning){
        stableSamples=0;
      }else if(signature===previousSample){
        stableSamples++;
      }else{
        stableSamples=1;
      }

      previousSample=signature;

      return !transitioning && stableSamples>=3;

    },{
      timeout:8000,
      intervals:[100,100,100,200]
    }).toBe(true);

    console.log("CONTROL_STYLE_SETTLED:",
      JSON.stringify(await styleSample()));

    console.log(
      "PASS: Control styles stable after CSS transitions"
    );

    return root.evaluate((el,selectors)=>{
      const describe=node=>{
        if(!node)return null;

        const css=getComputedStyle(node);
        const r=node.getBoundingClientRect();

        return {
          width:Math.round(r.width),
          height:Math.round(r.height),
          radius:css.borderRadius,
          background:css.backgroundColor,
          color:css.color,
          fontSize:css.fontSize,
          fontWeight:css.fontWeight,
          lineHeight:css.lineHeight,
          text:node.textContent.trim()
        };
      };

      return {
        rating:describe(el.querySelector(selectors[0])),
        action:describe(el.querySelector(selectors[1])),
        bookmark:describe(
          el.querySelector(".kg-bookmark-button")
        )
      };

    },[ratingSelector,actionSelector]);
  }

  await expect(tvDaily).toBeVisible();

  await expect(tvDaily.locator(
    ".kg-sh-hero-card"
  )).toHaveAttribute(
    "data-sh-open","1000000065334"
  );

  console.log("PASS: Second approved TV calendar day");

  await expect(tvDaily.locator(
    ".kg-sh-showcase-ribbon b"
  )).toHaveText("Выбор дня MOVEN");

  await expect(tvDaily.locator(
    ".kg-sh-format"
  )).toHaveCount(0);

  expect(await tvDaily.locator(
    ".kg-sh-provider"
  ).allTextContents()).not.toContain("Сериал");

  console.log("PASS: Unified TV heading");
  console.log("PASS: Repeated generic TV labels removed");

  await verifyBookmark(
    tvDaily.locator(
      ".kg-sh-hero-actions .kg-bookmark-button"
    ),
    "TV"
  );

  const tvMetrics=await measureControls(
    tvDaily,
    ".kg-sh-score",
    ".kg-sh-primary"
  );

  await tvDaily.screenshot({
    path:test.info().outputPath("series-hero.png"),
    animations:"disabled"
  });

  await page.getByRole("tab",{
    name:"Кино",exact:true
  }).click();

  await expect(movieDaily).toBeVisible();
  await expect(tvDaily).toBeHidden();

  await expect(movieDaily.locator(
    ".kg-moven-day-label span:last-child"
  )).toHaveText("Выбор дня MOVEN");

  console.log("PASS: Unified movie heading");

  await verifyBookmark(
    movieDaily.locator(
      ".kg-moven-day-actions .kg-bookmark-button"
    ),
    "MOVIE"
  );

  const movieMetrics=await measureControls(
    movieDaily,
    ".kg-moven-day-meta > span",
    ".kg-moven-day-open"
  );

  await movieDaily.screenshot({
    path:test.info().outputPath("movie-hero.png"),
    animations:"disabled"
  });

  console.log("\n=== CONTROL STYLE COMPARISON ===");

  console.log("MOVIE_CONTROLS:",
    JSON.stringify(movieMetrics));

  console.log("TV_CONTROLS:",
    JSON.stringify(tvMetrics));

  const differences=[];

  const compare=(group,keys)=>{
    for(const key of keys){
      const movie=movieMetrics[group][key];
      const tv=tvMetrics[group][key];

      if(movie!==tv){
        differences.push({
          group,key,movie,tv
        });
      }
    }
  };

  compare("rating",[
    "height","radius","background",
    "color","fontSize","fontWeight","lineHeight"
  ]);

  compare("bookmark",[
    "width","height","radius",
    "background","color"
  ]);

  compare("action",[
    "height","radius","background",
    "color","fontSize","fontWeight"
  ]);

  console.log(
    "STYLE_DIFFERENCES:",
    JSON.stringify(differences)
  );

  for(const metrics of [movieMetrics,tvMetrics]){
    expect(metrics.action.height).toBe(48);
    expect(metrics.bookmark.width).toBe(48);
    expect(metrics.bookmark.height).toBe(48);
  }

  console.log("PAGE_ERRORS:",JSON.stringify(errors));

  expect(errors).toEqual([]);

  console.log("PASS: No JavaScript errors");
  console.log("PASS: Equal action dimensions");

  expect(differences).toEqual([]);

  console.log("PASS: Unified rating styles");
  console.log("PASS: Unified action styles");
  console.log("PASS: Unified bookmark styles");
  console.log("RESULT: HERO_CONTROLS_ACCEPTED");


  console.log("=== TV CATEGORY PLACEMENT ===");

  {
    const seriesRoot=page.locator("#kg-series-hub");

    async function verifySeriesOrder(label){
      const hero=seriesRoot.locator(
        ":scope > [data-sh-hero]"
      );

      const categories=seriesRoot.locator(
        ":scope > .kg-sh-categories"
      );

      await expect(hero).toBeVisible();

      await expect(hero.locator(
        ".kg-sh-hero-card"
      )).toHaveAttribute(
        "data-sh-open","1000000065334"
      );

      await expect(hero.locator(
        ".kg-bookmark-button"
      )).toHaveAttribute(
        "data-kg-bookmark","1000000065334"
      );

      console.log(
        "PASS: Exact editorial series identity "+label
      );
      await expect(categories).toBeVisible();

      await expect(seriesRoot.locator(
        ":scope > .kg-sh-platforms"
      )).toBeVisible();

      const order=await seriesRoot.evaluate(el=>{
        const hero=el.querySelector(
          ":scope > [data-sh-hero]"
        );

        const categories=el.querySelector(
          ":scope > .kg-sh-categories"
        );

        const platforms=el.querySelector(
          ":scope > .kg-sh-platforms"
        );

        const rect=node=>{
          const r=node.getBoundingClientRect();

          return {
            top:Math.round(r.top+scrollY),
            bottom:Math.round(r.bottom+scrollY),
            width:Math.round(r.width),
            height:Math.round(r.height)
          };
        };

        return {
          heroBeforeCategories:
            hero.nextElementSibling===categories,

          categoriesBeforePlatforms:
            categories.nextElementSibling===platforms,

          hero:rect(hero),
          categories:rect(categories),
          platforms:rect(platforms),

          horizontalOverflow:
            document.documentElement.scrollWidth
              > innerWidth+1
        };
      });

      console.log(
        "SERIES_ORDER:",label,
        JSON.stringify(order)
      );

      expect(order.heroBeforeCategories).toBe(true);
      expect(order.categoriesBeforePlatforms).toBe(true);

      expect(order.hero.bottom)
        .toBeLessThanOrEqual(order.categories.top+1);

      expect(order.categories.bottom)
        .toBeLessThanOrEqual(order.platforms.top+1);

      expect(order.horizontalOverflow).toBe(false);

      console.log("PASS: Series category order "+label);
    }

    await page.getByRole("tab",{
      name:"Сериалы",exact:true
    }).click();

    await verifySeriesOrder("INITIAL");

    const initialCategory=await seriesRoot.locator(
      '[data-sh-category][aria-pressed="true"]'
    ).getAttribute("data-sh-category");

    const alternative=seriesRoot.locator(
      '[data-sh-category][aria-pressed="false"]'
    ).first();

    await expect(alternative).toBeEnabled();

    const alternativeCategory=await alternative
      .getAttribute("data-sh-category");

    await alternative.click();

    await expect(seriesRoot.locator(
      `[data-sh-category="${alternativeCategory}"]`
    )).toHaveAttribute("aria-pressed","true");

    await expect(seriesRoot).not.toHaveAttribute(
      "aria-busy","true",{timeout:30000}
    );

    await verifySeriesOrder("CATEGORY_CHANGED");

    await seriesRoot.locator(
      `[data-sh-category="${initialCategory}"]`
    ).click();

    await expect(seriesRoot.locator(
      `[data-sh-category="${initialCategory}"]`
    )).toHaveAttribute("aria-pressed","true");

    await expect(seriesRoot).not.toHaveAttribute(
      "aria-busy","true",{timeout:30000}
    );

    await verifySeriesOrder("CATEGORY_RESTORED");

    await page.getByRole("tab",{
      name:"Кино",exact:true
    }).click();

    await expect(page.locator(
      "#kg-home-feature"
    )).toBeVisible();

    await expect(seriesRoot).toBeHidden();

    await page.getByRole("tab",{
      name:"Сериалы",exact:true
    }).click();

    await verifySeriesOrder("AFTER_MEDIA_SWITCH");

    await expect(page.locator(
      "#kg-home-feature"
    )).toBeHidden();

    await seriesRoot.locator(
      ":scope > [data-sh-hero]"
    ).scrollIntoViewIfNeeded();

    await page.screenshot({
      path:test.info().outputPath("series-placement.png"),
      animations:"disabled"
    });

    expect(errors,errors.join("\n")).toEqual([]);

    console.log("CATEGORY_ORDER: 4/4");
    console.log("PASS: Categories remain functional");
    console.log("PASS: No JavaScript errors");

    console.log("=== FIRST EDITORIAL TV DAY ===");

    await page.getByRole("tab",{
      name:"Кино",exact:true
    }).click();

    await page.clock.setFixedTime(initialDate);

    await openHome();

    await verifyDaily(initialDate,cache.films);

    await page.getByRole("tab",{
      name:"Сериалы",exact:true
    }).click();

    const firstEditorialHero=seriesRoot.locator(
      ":scope > [data-sh-hero]"
    );

    await expect(firstEditorialHero).toBeVisible();

    await expect(firstEditorialHero.locator(
      ".kg-sh-hero-card"
    )).toHaveAttribute(
      "data-sh-open","1000000096346"
    );

    await expect(firstEditorialHero.locator(
      ".kg-bookmark-button"
    )).toHaveAttribute(
      "data-kg-bookmark","1000000096346"
    );

    const identities=await page.evaluate(()=>({
      movie:window.KGDailyEditorial.get("movie").id,
      tv:window.KGDailyEditorial.get("tv").id,
      rawTV:Number(
        window.KGSeries.rawId(
          1000000096346
        )
      )
    }));

    expect(identities).toEqual({
      movie:15774,
      tv:96346,
      rawTV:96346
    });

    console.log(
      "FIRST_EDITORIAL_IDENTITIES:",
      JSON.stringify(identities)
    );

    console.log(
      "PASS: First approved TV calendar day"
    );

    console.log(
      "PASS: Film and series identities remain independent"
    );

    expect(errors,errors.join("\n")).toEqual([]);


    console.log("\n=== EDITORIAL PROVIDER INDEPENDENCE ===");

    test.setTimeout(
      Math.max(test.info().timeout,180000)
    );

    const acceptedTVKey="1000000096346";

    async function verifyEditorialTV(label){

      const hero=seriesRoot.locator(
        ":scope > [data-sh-hero]"
      );

      await expect(hero).toHaveCount(1);
      await expect(hero).toBeVisible();

      await expect(hero.locator(
        ".kg-sh-hero-card"
      )).toHaveAttribute(
        "data-sh-open",acceptedTVKey
      );

      await expect(hero.locator(
        ".kg-sh-primary"
      )).toHaveAttribute(
        "data-sh-open",acceptedTVKey
      );

      await expect(hero.locator(
        ".kg-bookmark-button"
      )).toHaveAttribute(
        "data-kg-bookmark",acceptedTVKey
      );

      const identity=await page.evaluate(()=>{
        const row=window.KGDailyEditorial.get("tv");

        return {
          id:row.id,
          date:window.KGDailyEditorial.utcDate(),
          raw:window.KGSeries.rawId(
            1000000096346
          )
        };
      });

      expect(Number(identity.raw)).toBe(96346);
      expect(identity.id).toBe(96346);
      expect(identity.date).toBe("2026-12-10");

      console.log(
        "PASS: Stable editorial identity "+label
      );
    }

    await verifyEditorialTV("INITIAL");

    for(const provider of [
      "netflix","disney","all"
    ]){

      const button=seriesRoot.locator(
        `[data-sh-platform="${provider}"]`
      );

      await expect(button).toBeVisible();

      await button.scrollIntoViewIfNeeded();
      await button.click();

      await expect(button).toHaveAttribute(
        "aria-pressed","true"
      );

      await verifyEditorialTV(
        provider+" IMMEDIATE"
      );

      await expect(seriesRoot).not.toHaveAttribute(
        "aria-busy","true",
        {timeout:30000}
      );

      await expect(button).toHaveAttribute(
        "aria-pressed","true"
      );

      await verifyEditorialTV(
        provider+" LOADED"
      );

      console.log(
        "PASS: Provider selection preserved "+provider
      );
    }

    console.log("PROVIDER_INDEPENDENCE: 3/3");

    console.log("\n=== EDITORIAL TV CARD LIFECYCLE ===");

    const dailySeriesButton=seriesRoot.locator(
      ":scope > [data-sh-hero] .kg-sh-primary"
    );

    await dailySeriesButton.scrollIntoViewIfNeeded();
    await dailySeriesButton.click();

    const editorialDialog=page.locator(
      "dialog.kg-film-dialog[open]"
    );

    await expect(editorialDialog).toHaveCount(
      1,{timeout:15000}
    );

    const exactSeriesCard=editorialDialog.locator(
      `.kg-film-detail[data-selected-film="${acceptedTVKey}"]`
    );

    await expect(exactSeriesCard).toBeVisible({
      timeout:15000
    });

    console.log(
      "PASS: Correct editorial TV card opened"
    );

    await expect(exactSeriesCard.locator(
      `[data-kg-bookmark="${acceptedTVKey}"]`
    )).toBeVisible();

    console.log(
      "PASS: Full TV card preserves bookmark identity"
    );

    await editorialDialog.locator(
      "[data-kg-film-back]"
    ).click();

    await expect(editorialDialog).toHaveCount(0);

    console.log(
      "PASS: Editorial TV card closes correctly"
    );

    await verifyEditorialTV("AFTER_CARD_CLOSE");

    console.log("\n=== CROSS-MEDIA INDEPENDENCE ===");

    await page.getByRole("tab",{
      name:"Кино",exact:true
    }).click();

    await verifyDaily(initialDate,cache.films);

    await expect(page.locator(
      '#kg-home-feature [data-home-act="open"]'
    )).toHaveAttribute(
      "data-id","15774"
    );

    console.log(
      "PASS: Movie identity unaffected by TV providers"
    );

    await page.getByRole("tab",{
      name:"Сериалы",exact:true
    }).click();

    await verifyEditorialTV("AFTER_MOVIE_RETURN");

    expect(errors,errors.join("\n")).toEqual([]);

    console.log(
      "PASS: No JavaScript errors after extended editorial regression"
    );

    console.log(
      "RESULT: EXTENDED_EDITORIAL_INTEGRATION_ACCEPTED"
    );

    console.log("TV_CALENDAR_DAYS: 2/2");
    console.log("RESULT: TV_EDITORIAL_INTEGRATION_ACCEPTED");

    console.log("RESULT: TV_CATEGORY_PLACEMENT_ACCEPTED");
  }

  console.log("RESULT: DAILY_CHOICE_ACCEPTED");
});
