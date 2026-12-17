const { test, expect } =
    require("../helpers/playwright-fixture.cjs");

const { installHttpMock } =
    require("../helpers/playwright-http-mock.cjs");

const { API_KEY } =
    require("../helpers/tmdb-http-mock.cjs");


// HOME-DESIGN 04.2:
// The editorial calendar must remain independent
// from the existing personal recommendation profile.

const movenEditorialCalendar04=
    require("../../daily-editorial.js");

const MOVEN_EDITORIAL_DATE_04="2026-12-10";

test.beforeEach(async({page})=>{

    await page.clock.setFixedTime(
        new Date("2026-12-10T12:00:00Z")
    );
});

async function verifyEditorialPreferences04(
    page,media,label,active
){

    const movie=movenEditorialCalendar04.get(
        "movie",MOVEN_EDITORIAL_DATE_04
    );

    const tv=movenEditorialCalendar04.get(
        "tv",MOVEN_EDITORIAL_DATE_04
    );

    expect(movie.id).toBe(15774);
    expect(tv.id).toBe(96346);

    const state=await page.evaluate(()=>{

        const preferences=
            window.KGPersonalPreferences;

        const profile=preferences.get();

        return {

            date:window.KGDailyEditorial.utcDate(),

            movieId:
                window.KGDailyEditorial.get("movie")?.id,

            tvId:
                window.KGDailyEditorial.get("tv")?.id,

            active:
                preferences.isActive(profile),

            enabled:profile.enabled,

            genres:profile.genres,

            countries:profile.countries,

            decades:profile.decades
        };
    });

    expect(state.date).toBe(
        MOVEN_EDITORIAL_DATE_04
    );

    expect(state.movieId).toBe(movie.id);
    expect(state.tvId).toBe(tv.id);
    expect(Boolean(state.active)).toBe(active);

    if(media==="movie"){

        const root=page.locator(
            "#kg-home-feature"
        );

        await expect(root).toBeVisible();

        await expect(root.locator(
            '[data-home-act="open"]'
        )).toHaveCount(1);

        await expect(root.locator(
            '[data-home-act="open"]'
        )).toHaveAttribute(
            "data-id",String(movie.id)
        );

    }else{

        const root=page.locator(
            "#kg-series-hub [data-sh-hero]"
        );

        await expect(root).toBeVisible();

        await expect(root.locator(
            ".kg-sh-hero-card"
        )).toHaveCount(1);

        await expect(root.locator(
            ".kg-sh-hero-card"
        )).toHaveAttribute(
            "data-sh-open",
            String(1000000000000+tv.id)
        );
    }

    console.log(
        "EDITORIAL_PROFILE_STATE:",
        JSON.stringify({
            media,label,...state
        })
    );

    console.log(
        "PASS: Editorial preference independence",
        media,label
    );

    console.log(
        "EDITORIAL_PREFERENCE_ACCEPTED:",
        media,label
    );
}

test("FT-02.08 TV recommendations activation and recovery",
    async ({ page, context }) => {

    test.setTimeout(90000);

    const errors = [];

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    await installHttpMock(context);

    await context.addInitScript(key => {
        localStorage.setItem("kgGlobeQuality", "economy");
        localStorage.setItem(
            "tmdbKey",
            JSON.stringify(key)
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
            window.KGPersonalRecommendations &&
            window.KGHomeRecommendationsController &&
            window.KGSeries &&
            window.KGSeriesHub
        ))
    ).toBe(true);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, { timeout: 15000 });

    await page.locator("#kg-mode-series").click();

    await expect(
        page.locator("#view-series")
    ).toBeVisible();

    await expect.poll(() =>
        page.evaluate(() => window.KGSeries.active)
    ).toBe(true);

    console.log("PASS: TV mode activated");

    const tv = page.locator("#kg-home-personal-tv");

    const cards = tv.locator(
        '[data-recommendation-action="film"]'
    );

    await expect(tv).toBeHidden();

    console.log("PASS: Inactive profile hides TV recommendations");
    await verifyEditorialPreferences04(page,"tv","INITIAL_DISABLED",false);

    const profile = await page.evaluate(() => {
        const preferences =
            window.KGPersonalPreferences;

        preferences.setGenres([18]);
        preferences.setCountries([]);
        preferences.setDecades([]);
        preferences.setEnabled(true);

        return window.KGPersonalRecommendations
            .buildPreferenceProfile(
                preferences.get(),
                "tv"
            );
    });

    expect(profile.active).toBe(true);

    console.log("PASS: Active TV recommendation profile");

    await expect(tv).toBeVisible({
        timeout: 30000
    });

    await expect.poll(
        () => cards.count()
    ).toBeGreaterThan(0);

    console.log("PASS: TV recommendations loaded");
    await verifyEditorialPreferences04(page,"tv","ENABLED",true);

    const ids = await cards.evaluateAll(
        buttons => buttons.map(
            button => button.dataset.id
        )
    );

    expect(ids.length).toBeLessThanOrEqual(12);

    const cacheCheck = await page.evaluate(ids => {
        const cached = JSON.parse(
            localStorage.getItem(
                "kgHomePersonalTvCache"
            )
        );

        if (!cached || !Array.isArray(cached.items)) {
            return false;
        }

        return ids.every(id =>
            window.KGSeries.isSeriesId(Number(id)) &&
            cached.items.some(item =>
                String(
                    window.KGSeries.normalize(item).id
                ) === id
            )
        );
    }, ids);

    expect(cacheCheck).toBe(true);

    console.log("PASS: TV cards match recommendation cache");
    console.log("TV_CARD_IDS:", JSON.stringify(ids));

    await cards.first().click();

    const detail = page.locator(
        `.kg-film-detail[data-selected-film="${ids[0]}"]`
    );

    await expect(detail).toBeVisible({
        timeout: 15000
    });

    console.log("PASS: Correct recommended series opened");

    const dialog = page.locator(
        'dialog.kg-film-dialog[open]'
    ).filter({ has: detail });

    await expect(dialog).toHaveCount(1);

    const back = dialog.locator(
        '.kg-film-dialog-header [data-kg-film-back]'
    );

    await expect(back).toHaveCount(1);
    await expect(back).toBeVisible();
    await back.click();

    await expect(dialog).toBeHidden();

    await expect(detail).toBeHidden();

    console.log("PASS: Recommended series closed");

    await page.evaluate(() => {
        window.KGPersonalPreferences.setEnabled(false);
    });

    await expect(tv).toBeHidden();

    console.log("PASS: Disabled profile hides TV recommendations");
    await verifyEditorialPreferences04(page,"tv","DISABLED_AGAIN",false);

    await page.evaluate(() => {
        window.KGPersonalPreferences.setEnabled(true);
    });

    await expect(tv).toBeVisible({
        timeout: 30000
    });

    await expect.poll(
        () => cards.count()
    ).toBeGreaterThan(0);

    console.log("PASS: TV recommendations restored");
    await verifyEditorialPreferences04(page,"tv","RESTORED",true);
    await verifyEditorialDimensions04(page,"tv");

    expect(errors).toEqual([]);

    console.log("PASS: No JavaScript errors");
    console.log("RESULT: TV_RECOMMENDATIONS_ACCEPTED");
});


// HOME-DESIGN 04.2.1
async function verifyEditorialDimensions04(page,media){

    const saved=await page.evaluate(()=>{

        const profile=window.KGPersonalPreferences.get();

        const fields=[
            "enabled","genres","countries","decades"
        ];

        const matches=[];

        for(let i=0;i<localStorage.length;i++){

            const key=localStorage.key(i);
            const raw=localStorage.getItem(key);

            try{

                const value=JSON.parse(raw);

                if(
                    value &&
                    typeof value==="object" &&
                    fields.every(field=>
                        Object.hasOwn(value,field) &&
                        JSON.stringify(value[field])===
                        JSON.stringify(profile[field])
                    )
                ){
                    matches.push({key,raw,value});
                }

            }catch{}
        }

        return {profile,matches};
    });

    expect(saved.profile.enabled).toBe(true);
    expect(saved.matches).toHaveLength(1);

    const stored=saved.matches[0];

    console.log(
        "VERIFIED_PROFILE_STORAGE_KEY:",
        stored.key
    );

    const profiles=[
        {
            label:"COUNTRY_ONLY",
            genres:[],
            countries:["JP"],
            decades:[]
        },
        {
            label:"DECADE_ONLY",
            genres:[],
            countries:[],
            decades:[1980]
        },
        {
            label:"COMBINED",
            genres:[28],
            countries:["JP"],
            decades:[1980]
        }
    ];

    try{

        for(const profile of profiles){

            await page.evaluate(({stored,profile})=>{

                const next={
                    ...stored.value,
                    enabled:true,
                    genres:profile.genres,
                    countries:profile.countries,
                    decades:profile.decades
                };

                localStorage.setItem(
                    stored.key,JSON.stringify(next)
                );

                window.dispatchEvent(
                    new CustomEvent(
                        "kg:personal-preferences-changed",
                        {detail:next}
                    )
                );

            },{stored,profile});

            const actual=await page.evaluate(()=>{

                const api=window.KGPersonalPreferences;
                const current=api.get();

                return {
                    enabled:current.enabled,
                    active:api.isActive(current),
                    genres:current.genres,
                    countries:current.countries,
                    decades:current.decades
                };
            });

            expect(actual.enabled).toBe(true);
            expect(actual.active).toBe(true);

            expect(actual.genres.map(Number))
                .toEqual(profile.genres);

            expect(actual.countries)
                .toEqual(profile.countries);

            expect(actual.decades.map(Number))
                .toEqual(profile.decades);

            console.log(
                "DIMENSION_PROFILE:",
                JSON.stringify({media,...profile,actual})
            );

            await verifyEditorialPreferences04(
                page,media,profile.label,true
            );

            console.log(
                "DIMENSION_ACCEPTED:",
                media,profile.label
            );
        }

    }finally{

        await page.evaluate(stored=>{

            localStorage.setItem(
                stored.key,stored.raw
            );

            window.dispatchEvent(
                new CustomEvent(
                    "kg:personal-preferences-changed",
                    {detail:stored.value}
                )
            );

        },stored);
    }

    expect(await page.evaluate(()=>
        window.KGPersonalPreferences.get()
    )).toEqual(saved.profile);

    await verifyEditorialPreferences04(
        page,media,"ORIGINAL_RESTORED",true
    );

    console.log(
        "DIMENSION_ACCEPTED:",
        media,"ORIGINAL_RESTORED"
    );
}
