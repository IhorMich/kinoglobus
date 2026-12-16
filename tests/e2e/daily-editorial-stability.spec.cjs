"use strict";

const {test,expect}=
  require("../helpers/playwright-fixture.cjs");

const {
  installHttpMock,
  LOCAL_ORIGIN
}=require("../helpers/playwright-http-mock.cjs");

const editorial=
  require("../../daily-editorial.js");

const DAY_ONE="2026-12-10";
const DAY_TWO="2026-12-11";

const movieRoot=page=>
  page.locator("#kg-home-feature");

const tvRoot=page=>
  page.locator("#kg-series-hub [data-sh-hero]");

const movieButton=page=>
  movieRoot(page).locator('[data-home-act="open"]');

const tvCard=page=>
  tvRoot(page).locator(".kg-sh-hero-card");

async function switchMedia(page,type){

  const tab=page.getByRole("tab",{
    name:type==="tv"?"Сериалы":"Кино",
    exact:true
  });

  await tab.click();

  await expect(tab).toHaveAttribute(
    "aria-selected","true"
  );

  if(type==="tv"){
    await expect(tvRoot(page)).toBeVisible();
  }else{
    await expect(movieRoot(page)).toBeVisible();
  }
}

async function verifyIdentity(page,type,date){

  const record=editorial.get(type,date);

  expect(record).toBeTruthy();

  if(type==="movie"){

    await expect(movieRoot(page)).toBeVisible();

    await expect(movieButton(page)).toHaveCount(1);

    await expect(movieButton(page)).toHaveAttribute(
      "data-id",String(record.id)
    );

    await expect(movieRoot(page).locator(
      ".kg-moven-day-copy h3"
    )).toHaveText(record.title);

  }else{

    await expect(tvRoot(page)).toBeVisible();

    await expect(tvCard(page)).toHaveCount(1);

    await expect(tvCard(page)).toHaveAttribute(
      "data-sh-open",
      String(1000000000000+record.id)
    );

    await expect(tvRoot(page).locator(
      "h2"
    )).not.toHaveText("");
  }

  console.log(
    "PASS: Editorial identity",
    type,date,record.id
  );
}

async function runtimeState(page){

  return page.evaluate(()=>({

    date:window.KGDailyEditorial.utcDate(),

    movieId:
      window.KGDailyEditorial.get("movie")?.id,

    tvId:
      window.KGDailyEditorial.get("tv")?.id,

    documentToken:
      window.__movenEditorialDocumentToken,

    hasKey:Boolean(localStorage.getItem("tmdbKey"))

  }));
}

async function start(page,context){

  const errors=[];

  page.on("pageerror",
    error=>errors.push(error.message)
  );

  await installHttpMock(context);

  await page.addInitScript(origin=>{

    if(location.origin!==origin)return;

    localStorage.setItem(
      "kgInterfaceLanguage",JSON.stringify("ru")
    );

    localStorage.setItem(
      "kgFilmLanguage",JSON.stringify("ru")
    );

    localStorage.setItem(
      "kgGlobeQuality","economy"
    );

    localStorage.removeItem("tmdbKey");

  },LOCAL_ORIGIN);

  // Install the clock before any application code
  // creates its UTC midnight timers.
  await page.clock.install({
    time:new Date("2026-12-10T23:55:00Z")
  });

  const response=await page.goto("/",{
    waitUntil:"domcontentloaded"
  });

  expect(response.status()).toBe(200);

  await expect(
    page.locator("#kg-launch-splash")
  ).toHaveCount(0,{timeout:30000});

  const token=await page.evaluate(()=>{

    window.__movenEditorialDocumentToken=
      "editorial-"+Math.random().toString(36);

    return window.__movenEditorialDocumentToken;
  });

  await expect(movieRoot(page)).toBeVisible();

  const state=await runtimeState(page);

  expect(state.date).toBe(DAY_ONE);
  expect(state.movieId).toBe(15774);
  expect(state.tvId).toBe(96346);
  expect(state.hasKey).toBe(false);

  console.log("PASS: Offline initial calendar state");

  return {errors,token};
}

for(const active of ["movie","tv"]){

  test(
    `MOVEN editorial midnight while ${active} is active`,
    async({page,context})=>{

      test.setTimeout(90000);

      const {errors,token}=
        await start(page,context);

      const other=active==="movie"?"tv":"movie";

      await verifyIdentity(page,"movie",DAY_ONE);

      await switchMedia(page,"tv");

      await verifyIdentity(page,"tv",DAY_ONE);

      if(active==="movie"){
        await switchMedia(page,"movie");
      }

      await verifyIdentity(page,active,DAY_ONE);

      const before=await runtimeState(page);

      expect(before.date).toBe(DAY_ONE);

      console.log(
        "MIDNIGHT_BEFORE:",
        JSON.stringify(before)
      );

      // Trigger scheduled timers naturally.
      // No page reload and no manual refresh function.
      await page.clock.fastForward(310000);

      const after=await runtimeState(page);

      expect(after.date).toBe(DAY_TWO);
      expect(after.movieId).toBe(639933);
      expect(after.tvId).toBe(65334);

      expect(after.documentToken).toBe(token);

      console.log(
        "PASS: UTC calendar advanced without reload"
      );

      // First verify the active page before navigation.
      await verifyIdentity(page,active,DAY_TWO);

      console.log(
        "PASS: Active editorial hero updated",active
      );

      // Verify the previously hidden media page.
      await switchMedia(page,other);
      await verifyIdentity(page,other,DAY_TWO);

      console.log(
        "PASS: Hidden media synchronized",other
      );

      await switchMedia(page,active);
      await verifyIdentity(page,active,DAY_TWO);

      await page.clock.fastForward(60000);

      await verifyIdentity(page,active,DAY_TWO);

      const finalState=await runtimeState(page);

      expect(finalState.date).toBe(DAY_TWO);

      expect(finalState.movieId).toBe(639933);
      expect(finalState.tvId).toBe(65334);

      expect(finalState.documentToken).toBe(token);
      expect(finalState.hasKey).toBe(false);

      console.log(
        "PASS: New selection remains stable"
      );

      expect(errors).toEqual([]);

      console.log(
        "PAGE_ERRORS:",JSON.stringify(errors)
      );

      console.log(
        "MIDNIGHT_AFTER:",
        JSON.stringify(finalState)
      );

      console.log(
        "MIDNIGHT_SCENARIO_ACCEPTED:",active
      );
    }
  );
}


// HOME-DESIGN 04.3.1
// Real bookmark and favorite actions must never
// replace the editorial movie or TV selection.

function editorialActionRoot043(page,media){

    return media==="movie"
        ?movieRoot(page)
        :tvRoot(page);
}

function editorialActionId043(media){

    const row=editorial.get(media,DAY_ONE);

    return media==="movie"
        ?row.id
        :1000000000000+row.id;
}

async function verifySavedIdentity043(
    page,media,label
){

    await verifyIdentity(page,media,DAY_ONE);

    const state=await runtimeState(page);

    expect(state.date).toBe(DAY_ONE);
    expect(state.movieId).toBe(15774);
    expect(state.tvId).toBe(96346);

    console.log(
        "PASS: Saved state preserves editorial identity",
        media,label
    );

    console.log(
        "EDITORIAL_SAVED_CHECKPOINT:",
        media,label
    );
}

async function openEditorialCard043(page,media){

    const id=editorialActionId043(media);

    if(media==="movie"){

        await movieButton(page).click();

        const card=movieRoot(page).locator(
            `[data-selected-film="${id}"]`
        );

        await expect(card).toBeVisible();

        return card;

    }else{

        await tvRoot(page).locator(
            ".kg-sh-primary"
        ).click();

        const card=page.locator(
            "dialog.kg-film-dialog[open]"
        ).locator(
            `[data-selected-film="${id}"]`
        );

        await expect(card).toBeVisible();

        return card;
    }
}

async function closeEditorialCard043(page,media){

    if(media==="movie"){

        const button=movieRoot(page).locator(
            '[data-act="close-film"]:visible,'+
            '[data-kg-film-back]:visible'
        );

        await expect(button).toHaveCount(1);

        await button.click();

        await expect(movieRoot(page).locator(
            "[data-selected-film]"
        )).toHaveCount(0);

    }else{

        const dialog=page.locator(
            "dialog.kg-film-dialog[open]"
        );

        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);
    }

    await verifyIdentity(page,media,DAY_ONE);
}

for(const media of ["movie","tv"]){

    test(
        `MOVEN editorial saved state independence ${media}`,
        async({page,context})=>{

            test.setTimeout(120000);

            const {errors,token}=
                await start(page,context);

            if(media==="tv"){
                await switchMedia(page,"tv");
            }

            const root=
                editorialActionRoot043(page,media);

            const id=editorialActionId043(media);

            const bookmark=root.locator(
                `[data-kg-bookmark="${id}"]`
            );

            const removal=page.locator(
                "dialog.kg-confirm-dialog[open]"
            );

            await expect(bookmark).toHaveCount(1);

            await expect(bookmark).toHaveAttribute(
                "aria-pressed","false"
            );

            await verifySavedIdentity043(
                page,media,"INITIAL"
            );

            // Real bookmark addition.

            await bookmark.click();

            await expect(bookmark).toHaveAttribute(
                "aria-pressed","true"
            );

            expect(await page.evaluate(
                id=>window.kgIsBookmarked(id),id
            )).toBe(true);

            await verifySavedIdentity043(
                page,media,"BOOKMARK_ADDED"
            );

            // Real cancelled removal.

            await bookmark.click();

            await expect(removal).toBeVisible();

            await removal.locator(
                "[data-removal-cancel]"
            ).click();

            await expect(removal).toHaveCount(0);

            await expect(bookmark).toHaveAttribute(
                "aria-pressed","true"
            );

            expect(await page.evaluate(
                id=>window.kgIsBookmarked(id),id
            )).toBe(true);

            await verifySavedIdentity043(
                page,media,"BOOKMARK_CANCELLED"
            );

            // Real confirmed removal.

            await bookmark.click();

            await expect(removal).toBeVisible();

            await removal.locator(
                "[data-removal-confirm]"
            ).click();

            await expect(removal).toHaveCount(0);

            await expect(bookmark).toHaveAttribute(
                "aria-pressed","false"
            );

            expect(await page.evaluate(
                id=>window.kgIsBookmarked(id),id
            )).toBe(false);

            await verifySavedIdentity043(
                page,media,"BOOKMARK_REMOVED"
            );

            // Real favorite action in the full card.

            let card=await openEditorialCard043(
                page,media
            );

            const favoriteSelector=
                `[data-kg-favorite="${id}"]`;

            let favorite=card.locator(
                favoriteSelector
            );

            await expect(favorite).toHaveCount(1);

            await expect(favorite).toHaveAttribute(
                "aria-pressed","false"
            );

            await favorite.click();

            await expect(favorite).toHaveAttribute(
                "aria-pressed","true"
            );

            await closeEditorialCard043(page,media);

            await verifySavedIdentity043(
                page,media,"FAVORITE_ADDED"
            );

            // Closing the card must not remove
            // the actual favorite state.

            card=await openEditorialCard043(
                page,media
            );

            await expect(card.locator(
                favoriteSelector
            )).toHaveAttribute(
                "aria-pressed","true"
            );

            await closeEditorialCard043(page,media);

            await verifySavedIdentity043(
                page,media,"FAVORITE_REOPENED"
            );

            expect(
                (await runtimeState(page))
                    .documentToken
            ).toBe(token);

            // Cross-media independence.

            const other=
                media==="movie"?"tv":"movie";

            await switchMedia(page,other);

            await verifyIdentity(page,other,DAY_ONE);

            await switchMedia(page,media);

            await verifySavedIdentity043(
                page,media,"CROSS_MEDIA"
            );

            // Verify persistence after a real reload.

            expect((await page.reload({
                waitUntil:"domcontentloaded"
            })).status()).toBe(200);

            await expect(
                page.locator("#kg-launch-splash")
            ).toHaveCount(0,{timeout:30000});

            const tab=page.getByRole("tab",{
                name:media==="movie"?"Кино":"Сериалы",
                exact:true
            });

            if(
                await tab.getAttribute(
                    "aria-selected"
                )!=="true"
            ){
                await switchMedia(page,media);
            }

            await verifyIdentity(page,media,DAY_ONE);

            expect(await page.evaluate(
                id=>window.kgIsBookmarked(id),id
            )).toBe(false);

            card=await openEditorialCard043(
                page,media
            );

            await expect(card.locator(
                favoriteSelector
            )).toHaveAttribute(
                "aria-pressed","true"
            );

            await closeEditorialCard043(page,media);

            await verifySavedIdentity043(
                page,media,"RELOAD_PERSISTENCE"
            );

            expect(errors).toEqual([]);

            console.log(
                "PAGE_ERRORS:",JSON.stringify(errors)
            );

            console.log(
                "EDITORIAL_SAVED_STATE_ACCEPTED:",
                media
            );
        }
    );
}


// HOME-DESIGN 04.3.2.1
// A confirmed viewing must not replace
// the editorial movie of the current UTC day.

test(
    "MOVEN editorial movie watched independence",
    async({page,context})=>{

        test.setTimeout(120000);

        const {errors,token}=
            await start(page,context);

        const media="movie";

        const id=editorialActionId043(media);

        expect(id).toBe(15774);

        const note=page.locator(
            "dialog[open]:has(#kg-vn-title)"
        );

        const removal=page.locator(
            "dialog.kg-confirm-dialog[open]"
        );

        const watchedSelector=
            `[data-film-watched="${id}"]`;

        async function readWatched(){

            return page.evaluate(()=>{

                const items=JSON.parse(
                    localStorage.getItem("watched")||
                    "[]"
                );

                return items.map(
                    row=>Number(row.id)
                );
            });
        }

        async function verifyWatched(expected){

            await expect.poll(
                readWatched
            ).toEqual(expected?[id]:[]);
        }

        async function checkpoint(label){

            await verifyIdentity(
                page,media,DAY_ONE
            );

            const state=await runtimeState(page);

            expect(state.date).toBe(DAY_ONE);
            expect(state.movieId).toBe(id);
            expect(state.tvId).toBe(96346);

            console.log(
                "WATCHED_STATE:",
                JSON.stringify({
                    label,
                    watched:await readWatched(),
                    movieId:state.movieId,
                    tvId:state.tvId
                })
            );

            console.log(
                "EDITORIAL_WATCHED_CHECKPOINT:",
                label
            );
        }

        await verifyWatched(false);
        await checkpoint("INITIAL");

        let card=await openEditorialCard043(
            page,media
        );

        let watched=card.locator(
            watchedSelector
        );

        await expect(watched).toHaveAttribute(
            "aria-pressed","false"
        );

        // Actual viewing confirmation.

        await watched.click();

        await expect(note).toBeVisible();

        await verifyWatched(false);

        await note.locator(
            '[data-date-preset="today"]'
        ).click();

        await note.locator(
            'button[type="submit"]'
        ).click();

        await expect(note).toHaveCount(0);

        await verifyWatched(true);

        await expect(watched).toHaveAttribute(
            "aria-pressed","true"
        );

        console.log(
            "PASS: Real editorial viewing confirmed"
        );

        await closeEditorialCard043(page,media);

        await checkpoint("WATCH_CONFIRMED");

        // Reopening retains the watched state.

        card=await openEditorialCard043(
            page,media
        );

        await expect(card.locator(
            watchedSelector
        )).toHaveAttribute(
            "aria-pressed","true"
        );

        await closeEditorialCard043(page,media);

        await verifyWatched(true);

        await checkpoint("CARD_REOPENED");

        // The TV calendar remains independent.

        await switchMedia(page,"tv");

        await verifyIdentity(page,"tv",DAY_ONE);

        await switchMedia(page,"movie");

        await verifyWatched(true);

        await checkpoint("CROSS_MEDIA");

        expect(
            (await runtimeState(page)).documentToken
        ).toBe(token);

        // Genuine application reload.

        expect((await page.reload({
            waitUntil:"domcontentloaded"
        })).status()).toBe(200);

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:30000});

        const movieTab=page.getByRole("tab",{
            name:"Кино",exact:true
        });

        if(
            await movieTab.getAttribute(
                "aria-selected"
            )!=="true"
        ){
            await switchMedia(page,"movie");
        }

        await verifyWatched(true);

        await checkpoint("RELOAD_PERSISTENCE");

        card=await openEditorialCard043(
            page,media
        );

        watched=card.locator(
            watchedSelector
        );

        await expect(watched).toHaveAttribute(
            "aria-pressed","true"
        );

        // Cancel watched removal.

        await watched.click();

        await expect(removal).toBeVisible();

        await expect(removal).toContainText(
            "Снять отметку"
        );

        await removal.locator(
            "[data-removal-cancel]"
        ).click();

        await expect(removal).toHaveCount(0);

        await verifyWatched(true);

        await expect(watched).toHaveAttribute(
            "aria-pressed","true"
        );

        await closeEditorialCard043(page,media);

        await checkpoint("REMOVAL_CANCELLED");

        // Confirm watched removal.

        card=await openEditorialCard043(
            page,media
        );

        watched=card.locator(
            watchedSelector
        );

        await watched.click();

        await expect(removal).toBeVisible();

        await removal.locator(
            "[data-removal-confirm]"
        ).click();

        await expect(removal).toHaveCount(0);

        await verifyWatched(false);

        await expect(watched).toHaveAttribute(
            "aria-pressed","false"
        );

        await closeEditorialCard043(page,media);

        await checkpoint("WATCH_REMOVED");

        // Removed state must also persist.

        expect((await page.reload({
            waitUntil:"domcontentloaded"
        })).status()).toBe(200);

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:30000});

        if(
            await movieTab.getAttribute(
                "aria-selected"
            )!=="true"
        ){
            await switchMedia(page,"movie");
        }

        await verifyWatched(false);

        card=await openEditorialCard043(
            page,media
        );

        await expect(card.locator(
            watchedSelector
        )).toHaveAttribute(
            "aria-pressed","false"
        );

        await closeEditorialCard043(page,media);

        await checkpoint("FINAL_PERSISTENCE");

        expect(errors).toEqual([]);

        console.log(
            "PAGE_ERRORS:",JSON.stringify(errors)
        );

        console.log(
            "RESULT: EDITORIAL_MOVIE_WATCHED_ACCEPTED"
        );
    }
);

// HOME-DESIGN 04.3.2.2
// Editorial picks must remain visible regardless
// of watched status and viewing exclusion settings.

const scopes044=[
    "recommendations",
    "collections",
    "roulette"
];

async function setViewedFilters044(page,enabled){

    const result=await page.evaluate(
        ({scopes,enabled})=>{

            const api=window.KGViewingPreferences;

            return scopes.map(scope=>({

                scope,

                result:api.set(scope,enabled),

                stored:api.get(scope)
            }));
        },
        {scopes:scopes044,enabled}
    );

    expect(result).toEqual(
        scopes044.map(scope=>({
            scope,
            result:enabled,
            stored:enabled
        }))
    );
}

async function verifyViewedFilters044(
    page,enabled,movieWatched,tvWatched
){

    const state=await page.evaluate(scopes=>{

        const movieId=
            window.KGDailyEditorial.get("movie").id;

        const tvId=
            1000000000000+
            window.KGDailyEditorial.get("tv").id;

        const api=window.KGViewingPreferences;

        return {

            movieWatched:
                Boolean(window.KGIsFilmWatched(movieId)),

            tvWatched:
                Boolean(window.KGIsFilmWatched(tvId)),

            filters:scopes.map(scope=>({

                scope,

                enabled:api.get(scope),

                movieAllowed:api.allows(
                    scope,{id:movieId}
                ),

                tvAllowed:api.allows(
                    scope,{id:tvId}
                )
            }))
        };

    },scopes044);

    expect(state.movieWatched).toBe(movieWatched);
    expect(state.tvWatched).toBe(tvWatched);

    expect(state.filters).toEqual(
        scopes044.map(scope=>({
            scope,
            enabled,
            movieAllowed:!enabled||!movieWatched,
            tvAllowed:!enabled||!tvWatched
        }))
    );

    console.log(
        "VIEWED_FILTER_STATE:",
        JSON.stringify(state)
    );
}

async function saveViewingNote044(page){

    const note=page.locator(
        "#kg-viewing-note[open]"
    );

    await expect(note).toBeVisible();

    await note.locator(
        '[data-date-preset="today"]'
    ).click();

    await note.locator(
        'button[type="submit"]'
    ).click();

    await expect(note).toHaveCount(0);
}

async function checkpoint044(page,media,label){

    await verifyIdentity(page,media,DAY_ONE);

    const state=await runtimeState(page);

    expect(state.date).toBe(DAY_ONE);
    expect(state.movieId).toBe(15774);
    expect(state.tvId).toBe(96346);

    console.log(
        "EDITORIAL_VIEWED_CHECKPOINT:",
        media,label
    );
}

async function reloadEditorial044(page,media){

    const response=await page.reload({
        waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0,{timeout:30000});

    const tab=page.getByRole("tab",{
        name:media==="tv"?"Сериалы":"Кино",
        exact:true
    });

    if(
        await tab.getAttribute(
            "aria-selected"
        )!=="true"
    ){
        await switchMedia(page,media);
    }

    await verifyIdentity(page,media,DAY_ONE);
}

test(
    "MOVEN editorial movie hide watched independence",
    async({page,context})=>{

        test.setTimeout(120000);

        const {errors}=await start(page,context);

        const id=15774;

        let card=await openEditorialCard043(
            page,"movie"
        );

        const selector=
            `[data-film-watched="${id}"]`;

        await expect(card.locator(selector))
            .toHaveAttribute("aria-pressed","false");

        await card.locator(selector).click();

        await saveViewingNote044(page);

        await expect(card.locator(selector))
            .toHaveAttribute("aria-pressed","true");

        await closeEditorialCard043(page,"movie");

        await verifyViewedFilters044(
            page,false,true,false
        );

        await checkpoint044(
            page,"movie","WATCHED"
        );

        // All three real preference scopes.

        await setViewedFilters044(page,true);

        await verifyViewedFilters044(
            page,true,true,false
        );

        await checkpoint044(
            page,"movie","FILTERS_ENABLED"
        );

        await switchMedia(page,"tv");
        await verifyIdentity(page,"tv",DAY_ONE);

        await switchMedia(page,"movie");

        await verifyIdentity(
            page,"movie",DAY_ONE
        );

        await reloadEditorial044(page,"movie");

        await verifyViewedFilters044(
            page,true,true,false
        );

        card=await openEditorialCard043(
            page,"movie"
        );

        await expect(card.locator(selector))
            .toHaveAttribute("aria-pressed","true");

        await closeEditorialCard043(page,"movie");

        await checkpoint044(
            page,"movie","FILTER_RELOAD"
        );

        await setViewedFilters044(page,false);

        await verifyViewedFilters044(
            page,false,true,false
        );

        await checkpoint044(
            page,"movie","FILTERS_DISABLED"
        );

        expect(errors).toEqual([]);

        console.log(
            "PAGE_ERRORS:",JSON.stringify(errors)
        );

        console.log(
            "RESULT: EDITORIAL_MOVIE_FILTER_ACCEPTED"
        );
    }
);

test(
    "MOVEN editorial TV watched and hide watched independence",
    async({page,context})=>{

        test.setTimeout(120000);

        const errors=[];

        page.on("pageerror",
            error=>errors.push(error.message)
        );

        const {createCatalogHttpMock}=
            require("../helpers/tmdb-http-routes.cjs");

        const row=editorial.get("tv",DAY_ONE);

        const rawId=row.id;
        const id=1000000000000+rawId;

        expect(rawId).toBe(96346);

        const base=createCatalogHttpMock();

        const path=`/3/tv/${rawId}`;

        const episodes=[1,2].map(number=>({

            id:9634600+number,

            season_number:1,

            episode_number:number,

            name:`Контрольный эпизод ${number}`,

            overview:"Контрольные данные просмотра.",

            air_date:`2020-02-0${number}`,

            runtime:40
        }));

        const show={

            ...row,

            id:rawId,

            name:row.title,

            original_name:row.original_title,

            adult:false,

            media_type:"tv",

            seasons:[{
                season_number:1,
                episode_count:2
            }],

            number_of_seasons:1,
            number_of_episodes:2
        };

        const requests={
            detail:0,
            season:0
        };

        function reply(body){

            return {
                status:200,

                headers:{
                    "content-type":"application/json"
                },

                body:JSON.stringify(body)
            };
        }

        await installHttpMock(context,{

            mock:{

                async dispatch(input){

                    const url=new URL(input.url);

                    if(url.pathname===path){

                        requests.detail++;

                        return reply(show);
                    }

                    if(url.pathname===path+"/videos"){

                        return reply({results:[]});
                    }

                    if(url.pathname===path+"/season/1"){

                        requests.season++;

                        return reply({

                            season_number:1,
                            episodes
                        });
                    }

                    const match=new RegExp(
                        "^"+path+
                        "/season/1/episode/([12])$"
                    ).exec(url.pathname);

                    if(match){

                        return reply(
                            episodes[Number(match[1])-1]
                        );
                    }

                    return base.dispatch(input);
                }
            }
        });

        await page.addInitScript(origin=>{

            if(location.origin!==origin)return;

            localStorage.setItem(
                "tmdbKey",
                JSON.stringify("moven-test-key")
            );

            localStorage.setItem(
                "kgInterfaceLanguage",
                JSON.stringify("ru")
            );

            localStorage.setItem(
                "kgFilmLanguage",
                JSON.stringify("ru")
            );

            localStorage.setItem(
                "kgGlobeQuality","economy"
            );

        },LOCAL_ORIGIN);

        await page.clock.setFixedTime(
            new Date("2026-12-10T12:00:00Z")
        );

        expect((await page.goto("/",{
            waitUntil:"domcontentloaded"
        })).status()).toBe(200);

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0,{timeout:30000});

        await switchMedia(page,"tv");

        const marksKey=
            `kgSeries.episodes.v1.${rawId}`;

        const notesKey=
            `kgSeries.episodeNotes.v1.${rawId}`;

        const dialog=page.locator(
            "dialog.kg-film-dialog[open]"
        );

        const card=dialog.locator(
            `[data-selected-film="${id}"]`
        );

        const seriesMark=card.locator(
            `[data-film-watched="${id}"]`
        );

        const episodeMark=number=>card.locator(
            `[data-series-watched="1:${number}"]`
        );

        const removal=page.locator(
            "dialog.kg-confirm-dialog[open]"
        );

        async function marks(){

            return page.evaluate(key=>
                JSON.parse(
                    localStorage.getItem(key)||"[]"
                ).sort(),
                marksKey
            );
        }

        async function verifyProgress(
            expectedMarks,seriesWatched
        ){

            await expect(seriesMark)
                .toHaveAttribute(
                    "aria-pressed",
                    String(seriesWatched)
                );

            await expect.poll(marks)
                .toEqual(expectedMarks);

            for(const number of [1,2]){

                await expect(episodeMark(number))
                    .toHaveAttribute(
                        "aria-pressed",
                        String(
                            expectedMarks.includes(
                                `1:${number}`
                            )
                        )
                    );
            }

            const progress=card.getByRole(
                "progressbar",
                {name:"Прогресс просмотра"}
            );

            await expect(progress).toHaveCount(1);

            await expect(progress).toHaveAttribute(
                "value",String(expectedMarks.length)
            );

            await expect(progress).toHaveAttribute(
                "max","2"
            );

            const percent=expectedMarks.length*50;

            await expect(card.locator(
                ".kg-sd-progress b"
            )).toHaveText(
                `${expectedMarks.length} из 2 серий · ${percent}%`
            );

            const notes=await page.evaluate(key=>
                Object.keys(JSON.parse(
                    localStorage.getItem(key)||"{}"
                )).sort(),
                notesKey
            );

            for(const key of expectedMarks){
                expect(notes).toContain(key);
            }

            console.log(
                "EPISODE_PROGRESS:",
                JSON.stringify({
                    id,
                    marks:expectedMarks,
                    notes,
                    percent,
                    seriesWatched
                })
            );
        }

        async function open(){

            await openEditorialCard043(
                page,"tv"
            );

            await expect(episodeMark(1))
                .toBeVisible({timeout:15000});

            await expect(episodeMark(2))
                .toHaveCount(1);
        }

        async function closeAndCheck(label){

            await closeEditorialCard043(
                page,"tv"
            );

            await checkpoint044(
                page,"tv",label
            );
        }

        // Initial unviewed state.

        await open();

        await verifyProgress([],false);

        await closeAndCheck("INITIAL");

        await setViewedFilters044(page,true);

        await verifyViewedFilters044(
            page,true,false,false
        );

        await checkpoint044(
            page,"tv","FILTERS_ENABLED"
        );

        // First episode: 50%.

        await open();

        await episodeMark(1).click();

        await saveViewingNote044(page);

        await verifyProgress(["1:1"],false);

        await closeAndCheck("FIRST_EPISODE");

        // Explicit whole-series watched mark
        // remains independent from episode progress.

        await open();

        await seriesMark.click();

        await saveViewingNote044(page);

        await verifyProgress(["1:1"],true);

        await closeAndCheck("SERIES_WATCHED");

        await verifyViewedFilters044(
            page,true,false,true
        );

        // Even though the ordinary filter excludes
        // this series, the editorial hero remains.

        await open();

        await episodeMark(2).click();

        await saveViewingNote044(page);

        await verifyProgress(
            ["1:1","1:2"],true
        );

        await closeAndCheck("SEASON_COMPLETED");

        // Movie selection remains independent.

        await switchMedia(page,"movie");

        await expect(movieButton(page))
            .toHaveAttribute("data-id","15774");

        await switchMedia(page,"tv");

        await verifyIdentity(page,"tv",DAY_ONE);

        // Persistence after application reload.

        await reloadEditorial044(page,"tv");

        await verifyViewedFilters044(
            page,true,false,true
        );

        await open();

        await verifyProgress(
            ["1:1","1:2"],true
        );

        await closeAndCheck("RELOAD_PERSISTENCE");

        // Cancel whole-series mark removal.

        await open();

        await seriesMark.click();

        await expect(removal).toBeVisible();

        await removal.locator(
            "[data-removal-cancel]"
        ).click();

        await expect(removal).toHaveCount(0);

        await verifyProgress(
            ["1:1","1:2"],true
        );

        await closeAndCheck("REMOVAL_CANCELLED");

        // Confirm whole-series mark removal.
        // Existing episode marks must survive.

        await open();

        await seriesMark.click();

        await removal.locator(
            "[data-removal-confirm]"
        ).click();

        await expect(removal).toHaveCount(0);

        await verifyProgress(
            ["1:1","1:2"],false
        );

        await closeAndCheck("SERIES_REMOVED");

        await verifyViewedFilters044(
            page,true,false,false
        );

        // Remove one episode: 100% -> 50%.

        await open();

        await episodeMark(1).click();

        await expect(removal).toBeVisible();

        await removal.locator(
            "[data-removal-confirm]"
        ).click();

        await expect(removal).toHaveCount(0);

        await verifyProgress(["1:2"],false);

        await closeAndCheck("EPISODE_REMOVED");

        await setViewedFilters044(page,false);

        await verifyViewedFilters044(
            page,false,false,false
        );

        await checkpoint044(
            page,"tv","FILTERS_DISABLED"
        );

        expect(requests.detail).toBeGreaterThan(0);
        expect(requests.season).toBeGreaterThan(0);

        console.log(
            "CONTROLLED_TV_REQUESTS:",
            JSON.stringify(requests)
        );

        expect(errors).toEqual([]);

        console.log(
            "PAGE_ERRORS:",JSON.stringify(errors)
        );

        console.log(
            "RESULT: EDITORIAL_TV_WATCHED_ACCEPTED"
        );
    }
);

// HOME-DESIGN 04.4
// An already opened editorial card must preserve
// its identity when the UTC calendar advances.

for(const media of ["movie","tv"]){

    test(
        `MOVEN open editorial card survives midnight ${media}`,
        async({page,context})=>{

            test.setTimeout(120000);

            const {errors,token}=
                await start(page,context);

            if(media==="tv"){
                await switchMedia(page,"tv");
            }

            const previous=editorial.get(
                media,DAY_ONE
            );

            const next=editorial.get(
                media,DAY_TWO
            );

            const encode=id=>
                media==="movie"
                    ?id
                    :1000000000000+id;

            const oldId=encode(previous.id);
            const newId=encode(next.id);

            expect(oldId).not.toBe(newId);

            const root=media==="movie"
                ?movieRoot(page)
                :page.locator(
                    "dialog.kg-film-dialog[open]"
                );

            const oldCard=root.locator(
                `[data-selected-film="${oldId}"]`
            );

            const newCard=root.locator(
                `[data-selected-film="${newId}"]`
            );

            function checkpoint(label){

                console.log(
                    "OPEN_CARD_CHECKPOINT:",
                    media,label
                );
            }

            async function verifyCard(id,card){

                await expect(card).toHaveCount(1);
                await expect(card).toBeVisible();

                await expect(card).toHaveAttribute(
                    "data-selected-film",
                    String(id)
                );

                await expect(card.locator(
                    `[data-kg-favorite="${id}"]`
                )).toHaveCount(1);

                await expect(card.locator(
                    `[data-film-watched="${id}"]`
                )).toHaveCount(1);
            }

            async function closeCurrentCard(){

                const button=media==="movie"
                    ?movieRoot(page).locator(
                        '[data-act="close-film"]:visible,'+
                        '[data-kg-film-back]:visible'
                    )
                    :root.locator(
                        "[data-kg-film-back]"
                    );

                await expect(button).toHaveCount(1);

                await button.click();

                if(media==="movie"){

                    await expect(
                        movieRoot(page).locator(
                            "[data-selected-film]"
                        )
                    ).toHaveCount(0);

                }else{

                    await expect(root).toHaveCount(0);
                }
            }

            await verifyIdentity(
                page,media,DAY_ONE
            );

            // Open the previous day's actual card.

            await openEditorialCard043(
                page,media
            );

            await verifyCard(oldId,oldCard);

            await expect(newCard).toHaveCount(0);

            const before=await runtimeState(page);

            expect(before.date).toBe(DAY_ONE);
            expect(before.documentToken).toBe(token);

            console.log(
                "OPEN_CARD_BEFORE:",
                JSON.stringify({
                    media,
                    oldId,
                    newId,
                    ...before
                })
            );

            checkpoint("OPEN_BEFORE");

            // Advance UTC using the existing
            // application timers, without reload.

            await page.clock.fastForward(310000);

            const after=await runtimeState(page);

            expect(after.date).toBe(DAY_TWO);
            expect(after.movieId).toBe(639933);
            expect(after.tvId).toBe(65334);
            expect(after.documentToken).toBe(token);

            checkpoint("CALENDAR_ADVANCED");

            // The currently opened card must NOT
            // switch to another title.

            await verifyCard(oldId,oldCard);

            await expect(newCard).toHaveCount(0);

            await page.clock.fastForward(60000);

            await verifyCard(oldId,oldCard);

            await expect(newCard).toHaveCount(0);

            checkpoint("OLD_CARD_PRESERVED");

            // A real favorite action after midnight
            // must still affect the old identity.

            const oldFavorite=oldCard.locator(
                `[data-kg-favorite="${oldId}"]`
            );

            await expect(oldFavorite)
                .toHaveAttribute(
                    "aria-pressed","false"
                );

            await oldFavorite.click();

            await expect(oldFavorite)
                .toHaveAttribute(
                    "aria-pressed","true"
                );

            await verifyCard(oldId,oldCard);

            await expect(newCard).toHaveCount(0);

            checkpoint("OLD_CARD_ACTION");

            // Closing the old card must immediately
            // expose the new editorial selection.

            await closeCurrentCard();

            await verifyIdentity(
                page,media,DAY_TWO
            );

            await expect(oldCard).toHaveCount(0);

            checkpoint("NEW_HERO_AFTER_CLOSE");

            // Open the new day's card.

            if(media==="movie"){

                await movieButton(page).click();

            }else{

                await tvRoot(page).locator(
                    ".kg-sh-primary"
                ).click();
            }

            await verifyCard(newId,newCard);

            await expect(oldCard).toHaveCount(0);

            await expect(newCard.locator(
                `[data-kg-favorite="${newId}"]`
            )).toHaveAttribute(
                "aria-pressed","false"
            );

            checkpoint("NEW_CARD_OPEN");

            await closeCurrentCard();

            await verifyIdentity(
                page,media,DAY_TWO
            );

            // Verify the other media page as well.

            const other=
                media==="movie"?"tv":"movie";

            await switchMedia(page,other);

            await verifyIdentity(
                page,other,DAY_TWO
            );

            await switchMedia(page,media);

            await verifyIdentity(
                page,media,DAY_TWO
            );

            const finalState=
                await runtimeState(page);

            expect(finalState.date).toBe(DAY_TWO);
            expect(finalState.movieId).toBe(639933);
            expect(finalState.tvId).toBe(65334);

            expect(finalState.documentToken)
                .toBe(token);

            expect(errors).toEqual([]);

            checkpoint("FINAL_STABILITY");

            console.log(
                "OPEN_CARD_AFTER:",
                JSON.stringify({
                    media,
                    oldId,
                    newId,
                    ...finalState
                })
            );

            console.log(
                "PAGE_ERRORS:",
                JSON.stringify(errors)
            );

            console.log(
                "OPEN_CARD_MIDNIGHT_ACCEPTED:",
                media
            );
        }
    );
}

// HOME-DESIGN 04.5
// Resume events must recover a stale editorial hero
// without depending on suspended midnight timers.

async function resumeSnapshot045(page,media){

    return page.evaluate(media=>{

        const movie=document.querySelector(
            '#kg-home-feature [data-home-act="open"]'
        );

        const tv=document.querySelector(
            "#kg-series-hub [data-sh-hero] .kg-sh-hero-card"
        );

        const active=media==="movie"?movie:tv;

        return {
            date:window.KGDailyEditorial.utcDate(),
            movieId:window.KGDailyEditorial.get("movie")?.id,
            tvId:window.KGDailyEditorial.get("tv")?.id,
            activeId:active
                ?Number(media==="movie"
                    ?active.dataset.id
                    :active.dataset.shOpen)
                :null,
            documentToken:
                window.__movenEditorialDocumentToken
        };

    },media);
}

function resumeExpectedId045(media,date){

    const row=editorial.get(media,date);

    expect(row).toBeTruthy();

    return media==="movie"
        ?row.id
        :1000000000000+row.id;
}

async function verifyResumeHero045(page,media,date){

    const id=resumeExpectedId045(media,date);

    if(media==="movie"){

        await expect(movieRoot(page)).toBeVisible();

        await expect(movieButton(page)).toHaveCount(1);

        await expect(movieButton(page))
            .toHaveAttribute("data-id",String(id));

    }else{

        await expect(tvRoot(page)).toBeVisible();

        await expect(tvCard(page)).toHaveCount(1);

        await expect(tvCard(page))
            .toHaveAttribute("data-sh-open",String(id));
    }
}

async function dispatchResume045(page,kind){

    await page.evaluate(kind=>{

        if(kind==="focus"){

            window.dispatchEvent(
                new Event("focus")
            );

        }else if(kind==="pageshow"){

            window.dispatchEvent(
                new PageTransitionEvent("pageshow",{
                    persisted:true
                })
            );

        }else if(kind==="visibilitychange"){

            window.__movenResumeVisibility045="visible";

            document.dispatchEvent(
                new Event("visibilitychange")
            );

        }else{

            throw new Error(
                "Unknown resume event: "+kind
            );
        }

    },kind);
}

for(const media of ["movie","tv"]){

    for(const kind of [
        "focus",
        "visibilitychange",
        "pageshow"
    ]){

        test(
            `MOVEN editorial resume ${media} ${kind}`,
            async({page,context})=>{

                test.setTimeout(90000);

                const {errors,token}=
                    await start(page,context);

                if(media==="tv"){
                    await switchMedia(page,"tv");
                }

                const other=
                    media==="movie"?"tv":"movie";

                const oldId=resumeExpectedId045(
                    media,DAY_ONE
                );

                const targetDate=kind==="pageshow"
                    ?"2026-12-13"
                    :DAY_TWO;

                const newId=resumeExpectedId045(
                    media,targetDate
                );

                expect(oldId).not.toBe(newId);

                function checkpoint(label){

                    console.log(
                        "RESUME_CHECKPOINT:",
                        media,kind,label
                    );
                }

                await verifyIdentity(
                    page,media,DAY_ONE
                );

                // Suspend the virtual clock before
                // reaching the UTC midnight boundary.

                await page.clock.pauseAt(
                    new Date("2026-12-10T23:59:30Z")
                );

                const before=await resumeSnapshot045(
                    page,media
                );

                expect(before.date).toBe(DAY_ONE);
                expect(before.activeId).toBe(oldId);
                expect(before.documentToken).toBe(token);

                checkpoint("BEFORE_SUSPEND");

                // Simulate hidden/visible states only
                // for the visibilitychange scenario.

                if(kind==="visibilitychange"){

                    await page.evaluate(()=>{

                        window.__movenResumeVisibility045=
                            "hidden";

                        const originals={};

                        for(const key of [
                            "visibilityState","hidden"
                        ]){

                            originals[key]=
                                Object.getOwnPropertyDescriptor(
                                    document,key
                                );

                            Object.defineProperty(
                                document,key,{
                                    configurable:true,

                                    get:()=>key==="hidden"
                                        ?window.__movenResumeVisibility045==="hidden"
                                        :window.__movenResumeVisibility045
                                }
                            );
                        }

                        window.__movenRestoreVisibility045=()=>{

                            for(const key of Object.keys(originals)){

                                if(originals[key]){

                                    Object.defineProperty(
                                        document,key,originals[key]
                                    );

                                }else{

                                    delete document[key];
                                }
                            }

                            delete window.__movenResumeVisibility045;
                            delete window.__movenRestoreVisibility045;
                        };

                        document.dispatchEvent(
                            new Event("visibilitychange")
                        );
                    });
                }

                // setSystemTime changes wall-clock time
                // without firing the pending timers.

                await page.clock.setSystemTime(
                    new Date(targetDate+"T09:00:00Z")
                );

                try{

                    const stale=
                        await resumeSnapshot045(page,media);

                    expect(stale.date).toBe(targetDate);

                    expect(stale.movieId).toBe(
                        editorial.get("movie",targetDate).id
                    );

                    expect(stale.tvId).toBe(
                        editorial.get("tv",targetDate).id
                    );

                    // Prove the old hero really remains
                    // stale before the resume event.

                    expect(stale.activeId).toBe(oldId);
                    expect(stale.documentToken).toBe(token);

                    console.log(
                        "RESUME_STALE_STATE:",
                        JSON.stringify({
                            media,kind,...stale
                        })
                    );

                    checkpoint("STALE_WHILE_SUSPENDED");

                    if(kind==="visibilitychange"){

                        await page.evaluate(()=>{

                            document.dispatchEvent(
                                new Event("visibilitychange")
                            );
                        });

                        expect(
                            (await resumeSnapshot045(
                                page,media
                            )).activeId
                        ).toBe(oldId);
                    }

                    // Trigger only the real lifecycle
                    // event, not an app refresh function.

                    await dispatchResume045(page,kind);

                    await verifyResumeHero045(
                        page,media,targetDate
                    );

                    const recovered=
                        await resumeSnapshot045(page,media);

                    expect(recovered.activeId).toBe(newId);
                    expect(recovered.documentToken).toBe(token);

                    console.log(
                        "RESUME_RECOVERED_STATE:",
                        JSON.stringify({
                            media,kind,...recovered
                        })
                    );

                    checkpoint("EVENT_RECOVERY");

                    // Duplicate resume events must not
                    // select a different title.

                    await dispatchResume045(page,kind);

                    await verifyResumeHero045(
                        page,media,targetDate
                    );

                    expect(
                        await resumeSnapshot045(page,media)
                    ).toEqual(recovered);

                    checkpoint("REPEATED_EVENT_STABLE");

                }finally{

                    if(kind==="visibilitychange"){

                        await page.evaluate(()=>{

                            window.__movenRestoreVisibility045?.();
                        });
                    }

                    await page.clock.resume();
                }

                // Verify the previously hidden media page.

                await switchMedia(page,other);

                await verifyResumeHero045(
                    page,other,targetDate
                );

                await switchMedia(page,media);

                await verifyResumeHero045(
                    page,media,targetDate
                );

                checkpoint("CROSS_MEDIA");

                const finalState=
                    await resumeSnapshot045(page,media);

                expect(finalState.date).toBe(targetDate);
                expect(finalState.activeId).toBe(newId);
                expect(finalState.documentToken).toBe(token);

                expect(errors).toEqual([]);

                checkpoint("FINAL_STABILITY");

                console.log(
                    "PAGE_ERRORS:",
                    JSON.stringify(errors)
                );

                console.log(
                    "RESUME_SCENARIO_ACCEPTED:",
                    media,kind
                );
            }
        );
    }
}

// HOME-DESIGN 04.6
// Never wrap the calendar or silently substitute
// another title outside the editorial date range.

const boundaries046=[
    {
        name:"start",
        before:"2026-12-09",
        after:"2026-12-10",
        beforeAvailable:false,
        afterAvailable:true
    },
    {
        name:"end",
        before:"2027-12-11",
        after:"2027-12-12",
        beforeAvailable:true,
        afterAvailable:false
    }
];

async function startBoundary046(
    page,context,date,withKey
){

    const errors=[];

    page.on("pageerror",
        error=>errors.push(error.message)
    );

    await installHttpMock(context);

    await page.addInitScript(
        ({origin,withKey})=>{

            if(location.origin!==origin)return;

            localStorage.setItem(
                "kgInterfaceLanguage",
                JSON.stringify("ru")
            );

            localStorage.setItem(
                "kgFilmLanguage",
                JSON.stringify("ru")
            );

            localStorage.setItem(
                "kgGlobeQuality","economy"
            );

            if(withKey){

                localStorage.setItem(
                    "tmdbKey",
                    JSON.stringify("moven-test-key")
                );

            }else{

                localStorage.removeItem("tmdbKey");
            }

        },{origin:LOCAL_ORIGIN,withKey}
    );

    await page.clock.install({
        time:new Date(date+"T23:55:00Z")
    });

    expect((await page.goto("/",{
        waitUntil:"domcontentloaded"
    })).status()).toBe(200);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0,{timeout:30000});

    const token=await page.evaluate(()=>{

        window.__movenEditorialDocumentToken=
            "boundary-"+Math.random().toString(36);

        return window.__movenEditorialDocumentToken;
    });

    return {errors,token};
}

async function activateBoundary046(page,media){

    const tab=page.getByRole("tab",{
        name:media==="movie"?"Кино":"Сериалы",
        exact:true
    });

    if(
        await tab.getAttribute(
            "aria-selected"
        )!=="true"
    ){
        await switchMedia(page,media);
    }

    await expect(tab).toHaveAttribute(
        "aria-selected","true"
    );
}

async function verifyBoundary046(
    page,media,date,available
){

    const movie=editorial.get("movie",date);
    const tv=editorial.get("tv",date);

    const state=await page.evaluate(()=>({

        date:window.KGDailyEditorial.utcDate(),

        movieId:
            window.KGDailyEditorial.get("movie")?.id
            ??null,

        tvId:
            window.KGDailyEditorial.get("tv")?.id
            ??null,

        token:
            window.__movenEditorialDocumentToken
            ??null,

        hasKey:Boolean(
            localStorage.getItem("tmdbKey")
        )
    }));

    expect(state.date).toBe(date);

    if(available){

        expect(movie).toBeTruthy();
        expect(tv).toBeTruthy();

        expect(state.movieId).toBe(movie.id);
        expect(state.tvId).toBe(tv.id);

        await verifyResumeHero045(
            page,media,date
        );

    }else{

        // No date wrapping and no stale daily pick.

        expect(movie).toBeNull();
        expect(tv).toBeNull();

        expect(state.movieId).toBeNull();
        expect(state.tvId).toBeNull();

        const root=media==="movie"
            ?movieRoot(page)
            :tvRoot(page);

        await expect(root).toBeVisible();

        await expect(
            root.getByRole("status")
        ).toHaveText(
            "Выбор дня пока недоступен."
        );

        await expect(
            root.locator(
                '[data-home-act="open"],'+
                '.kg-moven-day-card,'+
                '.kg-sh-hero-card,'+
                '[data-sh-open],'+
                '[data-kg-bookmark],'+
                '[data-selected-film]'
            )
        ).toHaveCount(0);
    }

    console.log(
        "BOUNDARY_STATE:",
        JSON.stringify({
            media,date,available,...state
        })
    );

    return state;
}

async function reloadBoundary046(page){

    const response=await page.reload({
        waitUntil:"domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0,{timeout:30000});
}

for(const boundary of boundaries046){

    for(const media of ["movie","tv"]){

        test(
            `MOVEN editorial boundary ${boundary.name} ${media}`,
            async({page,context})=>{

                test.setTimeout(90000);

                const {errors,token}=
                    await startBoundary046(
                        page,context,
                        boundary.before,false
                    );

                function checkpoint(label){

                    console.log(
                        "BOUNDARY_CHECKPOINT:",
                        boundary.name,media,label
                    );
                }

                await activateBoundary046(
                    page,media
                );

                const before=
                    await verifyBoundary046(
                        page,media,
                        boundary.before,
                        boundary.beforeAvailable
                    );

                expect(before.hasKey).toBe(false);
                expect(before.token).toBe(token);

                checkpoint("INITIAL");

                // Cross the UTC boundary naturally.

                await page.clock.fastForward(310000);

                const after=
                    await verifyBoundary046(
                        page,media,
                        boundary.after,
                        boundary.afterAvailable
                    );

                expect(after.token).toBe(token);
                expect(after.hasKey).toBe(false);

                checkpoint("ACTIVE_AFTER");

                // Verify the previously hidden page.

                const other=
                    media==="movie"?"tv":"movie";

                await switchMedia(page,other);

                await verifyBoundary046(
                    page,other,
                    boundary.after,
                    boundary.afterAvailable
                );

                checkpoint("OTHER_AFTER");

                await switchMedia(page,media);

                await page.clock.fastForward(60000);

                const returned=
                    await verifyBoundary046(
                        page,media,
                        boundary.after,
                        boundary.afterAvailable
                    );

                expect(returned.token).toBe(token);

                checkpoint("RETURN_AFTER");

                // Cold reload must obey the same
                // calendar boundaries.

                await reloadBoundary046(page);

                await activateBoundary046(
                    page,media
                );

                const reloaded=
                    await verifyBoundary046(
                        page,media,
                        boundary.after,
                        boundary.afterAvailable
                    );

                expect(reloaded.hasKey).toBe(false);

                checkpoint("RELOAD_AFTER");

                expect(errors).toEqual([]);

                console.log(
                    "PAGE_ERRORS:",
                    JSON.stringify(errors)
                );

                console.log(
                    "BOUNDARY_SCENARIO_ACCEPTED:",
                    boundary.name,media
                );
            }
        );
    }
}

for(const item of [
    {name:"before",date:"2026-12-09"},
    {name:"expired",date:"2027-12-12"}
]){

    test(
        `MOVEN editorial boundary network ${item.name}`,
        async({page,context})=>{

            test.setTimeout(90000);

            const {errors,token}=
                await startBoundary046(
                    page,context,
                    item.date,true
                );

            for(const phase of [
                "INITIAL","RELOAD"
            ]){

                if(phase==="RELOAD"){

                    await reloadBoundary046(page);
                }

                for(const media of [
                    "movie","tv"
                ]){

                    await activateBoundary046(
                        page,media
                    );

                    const state=
                        await verifyBoundary046(
                            page,media,item.date,false
                        );

                    expect(state.hasKey).toBe(true);

                    if(phase==="INITIAL"){
                        expect(state.token).toBe(token);
                    }

                    console.log(
                        "BOUNDARY_NETWORK_CHECKPOINT:",
                        item.name,media,phase
                    );
                }
            }

            expect(errors).toEqual([]);

            console.log(
                "PAGE_ERRORS:",
                JSON.stringify(errors)
            );

            console.log(
                "BOUNDARY_NETWORK_ACCEPTED:",
                item.name
            );
        }
    );
}
