"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const penguin = {
    id: 194764,
    ru: "Освальд Кобблпот начинает кровавую битву за власть на тёмных улицах разрушенного Готэма после падения криминальной империи Фальконе.",
    en: "Oswald Cobblepot begins a bloody battle for power on the dark streets of a devastated Gotham after the fall of Falcone's criminal empire."
};
const liveSynopsis = "An English synopsis supplied by TMDB.";

async function openSeriesHub(page, {
    locale,
    media,
    withKey=false,
    calendarId=null,
    stayMovie=false
}) {

    await page.clock.setFixedTime(
        new Date("2026-12-10T12:00:00Z")
    );

    if(calendarId!==null){

        await page.addInitScript(id=>{

            let runtime;

            Object.defineProperty(
                window,
                "KGDailyEditorial",
                {
                    configurable:true,

                    get(){
                        return runtime;
                    },

                    set(api){

                        runtime=Object.freeze({
                            ...api,

                            get(type,at){

                                if(
                                    type!=="tv"||
                                    api.utcDate(at)!=="2026-12-10"
                                ){
                                    return api.get(type,at);
                                }

                                return {
                                    id,
                                    media_type:"tv",
                                    adult:false,

                                    title:"Local fixture title",
                                    original_title:"Local fixture title",
                                    original_language:"en",

                                    overview:"",
                                    first_air_date:"2024-09-19",
                                    backdrop_path:"/series-backdrop.jpg",
                                    poster_path:"/series-poster.jpg",

                                    genre_ids:[18],
                                    genres:[{id:18,name:"Drama"}],

                                    vote_average:8.5,
                                    vote_count:600,

                                    number_of_seasons:1,
                                    number_of_episodes:8,

                                    translations:{
                                        translations:[]
                                    }
                                };
                            }
                        });
                    }
                }
            );

        },calendarId);
    }
    await page.addInitScript(({origin, locale, media, withKey}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
        localStorage.setItem("kgFilmLanguage", JSON.stringify(media));
        localStorage.setItem("kgGlobeQuality", "economy");
        if (withKey) localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        else localStorage.removeItem("tmdbKey");
    }, {origin: LOCAL_ORIGIN, locale, media, withKey});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    if(!stayMovie){
        await page.locator("#kg-mode-series").click();
    }

    const hub=page.locator("#kg-series-hub");

    if(calendarId!==null&&!stayMovie){

        await expect(hub.locator(
            "[data-sh-hero] .kg-sh-hero-card"
        )).toHaveAttribute(
            "data-sh-open",
            String(1000000000000+calendarId)
        );
    }

    return hub;
}

const heroDescription = hub => hub.locator("[data-sh-hero] .kg-sh-synopsis");
const cardDescription = page => page.locator("dialog.kg-film-dialog [data-kg-film-description] p").first();

for (const [locale, media, expected] of [["en", "ru", penguin.ru], ["ru", "en", penguin.en], ["ru", "original", penguin.en]]) {
    test(`Series reference overview without a TMDB key follows media language ${media}`, async ({page, context}) => {
        const network = await installHttpMock(context);
        const hub = await openSeriesHub(page, {
            locale,media,calendarId:penguin.id
        });
        await expect(heroDescription(hub)).toHaveText(expected);
        const hero = hub.locator(".kg-sh-hero-card").first();
        await expect(hero.locator(".kg-sh-darkness")).toHaveCount(0);
        await expect(hero.locator(".kg-sh-hero-shade")).toBeVisible();
        await hub.locator("[data-sh-hero] .kg-sh-primary").click();
        await expect(cardDescription(page)).toHaveText(expected);
        expect(network.getJournal().filter(entry => /^\/3\/tv\/\d+$/.test(entry.pathname || ""))).toEqual([]);
    });
}

for (const [name, id, catalogText, expected] of [
    ["blank catalog overview uses the local description", penguin.id, "   ", penguin.en],
    ["localized catalog overview takes precedence", penguin.id, liveSynopsis, liveSynopsis],
    ["other series keep the generic placeholder", 94997, "", "Open the card to learn more about the series."]
]) {
    test(name, async ({page, context}) => {
        const base = createCatalogHttpMock();
        const title = "Series from the catalog fixture";
        const detail = {
            id, name: title, original_name: title, original_language: "en", adult: false,
            first_air_date: "2024-09-19", backdrop_path: "/series-backdrop.jpg", genre_ids: [18],
            vote_average: 8.5, vote_count: 600, overview: catalogText, networks: [{id: 49, name: "HBO"}],
            number_of_seasons: 1, number_of_episodes: 8, seasons: [],
            translations: {translations: []}, credits: {cast: [], crew: []}
        };
        const detailRequests = [];
        await installHttpMock(context, {mock: {dispatch(input) {
            const url = new URL(input.url);
            let result;
            if (url.pathname === "/3/discover/tv") {
                result = {page: 1, total_pages: 1, total_results: 1, results: [detail]};
            } else if (url.pathname === `/3/tv/${id}`) {
                detailRequests.push(url.searchParams.get("append_to_response") || "");
                result = detail;
            } else {
                return base.dispatch(input);
            }
            return {status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(result)};
        }}});
        const hub = await openSeriesHub(page, {
            locale:"en",
            media:"en",
            withKey:true,
            calendarId:id
        });
        await expect(hub.locator("[data-sh-hero] h2")).toHaveText(title, {timeout: 30000});
        await expect(heroDescription(hub)).toHaveText(expected);
        if (id !== penguin.id) return;
        await hub.locator("[data-sh-hero] .kg-sh-primary").click();
        await expect.poll(() => detailRequests.some(query => query.includes("credits"))).toBe(true);
        await page.evaluate(id => filmDetails(window.KGSeries.normalize({id}).id), id);
        await expect(cardDescription(page)).toHaveText(expected);
    });
}


// Real calendar integration: no replacement of the
// application calendar and no TMDB credentials.

const editorial=require("../../daily-editorial.js");

function acceptedTranslation(row,lang,field){

    const result=row.translations.translations
        .find(entry=>
            entry.iso_639_1===lang &&
            entry.data?.[field]?.trim()
        )?.data[field].trim();

    expect(result).toBeTruthy();

    return result;
}

for(const scenario of [

    {
        media:"ru",
        locale:"en",
        movieTitle:"Возвращение на Родину",
        movieOverviewLanguage:"ru",
        tvTitle:"Чёрная Луна",
        tvOverviewLanguage:"ru"
    },

    {
        media:"en",
        locale:"ru",
        movieTitle:"Swades",
        movieOverviewLanguage:"en",
        tvTitle:"Luna Nera",
        tvOverviewLanguage:"en"
    },

    {
        media:"original",
        locale:"ru",
        movieTitle:"स्वदेस",
        movieOverviewLanguage:"en",
        tvTitle:"Luna Nera",
        tvOverviewLanguage:"it"
    }

]){

    test(
        `Real editorial movie and TV localization ${scenario.media}`,
        async({page,context})=>{

            test.setTimeout(60000);

            const errors=[];

            page.on("pageerror",
                error=>errors.push(error.message)
            );

            const network=await installHttpMock(
                context
            );

            const day="2026-12-10";

            const movie=editorial.get("movie",day);
            const tv=editorial.get("tv",day);

            expect(movie.id).toBe(15774);
            expect(tv.id).toBe(96346);

            const movieOverview=acceptedTranslation(
                movie,
                scenario.movieOverviewLanguage,
                "overview"
            );

            const tvOverview=acceptedTranslation(
                tv,
                scenario.tvOverviewLanguage,
                "overview"
            );

            const hub=await openSeriesHub(page,{
                locale:scenario.locale,
                media:scenario.media,
                stayMovie:true
            });

            const feature=page.locator(
                "#kg-home-feature"
            );

            await expect(feature).toBeVisible();

            await expect(feature.locator(
                '[data-home-act="open"]'
            )).toHaveAttribute(
                "data-id","15774"
            );

            await expect(feature.locator(
                ".kg-moven-day-copy h3"
            )).toHaveText(
                scenario.movieTitle
            );

            await expect(feature.locator(
                ".kg-moven-day-synopsis"
            )).toHaveText(movieOverview);

            console.log(
                "PASS: Real editorial movie",
                scenario.media
            );

            await page.locator(
                "#kg-mode-series"
            ).click();

            await expect(hub.locator(
                "[data-sh-hero]"
            )).toBeVisible();

            await expect(hub.locator(
                "[data-sh-hero] .kg-sh-hero-card"
            )).toHaveAttribute(
                "data-sh-open",
                "1000000096346"
            );

            await expect(hub.locator(
                "[data-sh-hero] h2"
            )).toHaveText(
                scenario.tvTitle
            );

            await expect(
                heroDescription(hub)
            ).toHaveText(tvOverview);

            console.log(
                "PASS: Real editorial TV",
                scenario.media
            );

            await hub.locator(
                "[data-sh-hero] .kg-sh-primary"
            ).click();

            await expect(
                cardDescription(page)
            ).toHaveText(tvOverview);

            console.log(
                "PASS: Editorial TV card description",
                scenario.media
            );

            const detailRequests=network.getJournal()
                .filter(entry=>
                    /^\/3\/(?:movie|tv)\/\d+$/
                        .test(entry.pathname||"")
                );

            expect(detailRequests).toEqual([]);

            expect(errors).toEqual([]);

            console.log(
                "PASS: Offline language independence",
                scenario.media
            );

            console.log(
                "REAL_EDITORIAL_LOCALE_ACCEPTED:",
                scenario.media
            );
        }
    );
}
