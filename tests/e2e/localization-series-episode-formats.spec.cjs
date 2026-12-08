"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

test.use({timezoneId: "America/Los_Angeles"});

const date = "2024-01-02";
const movie = {
    id: 986521, title: "Movie Format Fixture", original_title: "Movie Format Fixture",
    adult: false, media_type: "movie", release_date: date, vote_average: 8.4, vote_count: 1250
};
const series = {
    id: 986522, name: "Series Format Fixture", original_name: "Series Format Fixture",
    adult: false, media_type: "tv", first_air_date: date, vote_average: 8.4, vote_count: 950,
    number_of_seasons: 21, number_of_episodes: 21, seasons: [{season_number: 1, episode_count: 2}]
};
const expected = {
    ru: {rating: "8,4 TMDB", votes: "(1,3 тыс.)", seasons: "21 сезон", episodes: "21 серия", globe: "★ 8,4 · 21 оценка"},
    en: {rating: "8.4 TMDB", votes: "(1.3K)", seasons: "21 seasons", episodes: "21 episodes", globe: "★ 8.4 · 21 votes"}
};

const reply = data => ({status: 200, headers: {"content-type": "application/json"}, body: JSON.stringify(data)});

async function boot(page, context, locale) {
    const base = createCatalogHttpMock();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const {pathname, searchParams} = new URL(input.url);
        if (pathname.startsWith("/3/search/") && [movie.title, series.name].includes(searchParams.get("query"))) {
            const results = pathname === "/3/search/movie" && searchParams.get("query") === movie.title ? [movie]
                : pathname === "/3/search/tv" && searchParams.get("query") === series.name ? [series] : [];
            return reply({page: 1, total_pages: 1, total_results: results.length, results});
        }
        if (pathname === `/3/movie/${movie.id}`) return reply({...movie, runtime: 92, credits: {cast: [], crew: []}});
        if (pathname === `/3/tv/${series.id}`) return reply({...series, credits: {cast: [], crew: []}});
        if (pathname === `/3/tv/${series.id}/season/1`) return reply({
            id: 986523, season_number: 1,
            episodes: [
                {id: 986524, season_number: 1, episode_number: 1, name: "First episode", air_date: date},
                {id: 986525, season_number: 1, episode_number: 2, name: "Second episode", air_date: "2024-02-31"}
            ]
        });
        if (pathname === `/3/tv/${series.id}/season/1/episode/1`) {
            return reply({
                id:986524,
                season_number:1,
                episode_number:1,
                name:"First episode",
                air_date:date,
                runtime:42,
                vote_average:8.4,
                vote_count:1250,
                overview:"Controlled episode synopsis.",
                credits:{cast:[],crew:[],guest_stars:[]}
            });
        }
        return base.dispatch(input);
    }}});
    await page.addInitScript(({origin, locale}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
        localStorage.setItem("kgFilmLanguage", JSON.stringify(locale === "en" ? "ru" : "en"));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, locale});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});

    const dialog = page.locator("dialog.kg-film-dialog[open]");
    async function openTitle(title) {
        const search = page.locator("#kg-global-search");
        if (!(await search.isVisible())) await page.locator("[data-kg-search-open]:visible").first().click();
        await search.locator('input[type="search"]').fill(title);
        await search.locator("[data-kgs-item]").filter({hasText: title}).click();
        await expect(dialog.locator("[data-kg-film-title]")).toHaveText(title);
    }

    return {errors, dialog, openTitle, close: () => dialog.locator("[data-kg-film-back]").click()};
}



const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

function readSource(name){
    return fs.readFileSync(
        path.resolve(__dirname,"../..",name),
        "utf8"
    );
}

// Execute the actual Series Hub formatting helpers
// in a small isolated runtime with the real dictionary
// and real interface localization engine.

function hubFormatters(locale){
    const source=readSource("series-hub.js");

    const names=["plural","seasons","episodes","badge"];

    const helpers=names.map(name=>{
        const prefix=`const ${name}=`;

        const matches=source.split("\n")
            .filter(line=>line.trim().startsWith(prefix));

        expect(matches).toHaveLength(1);

        return matches[0];
    });

    const sandbox={
        window:{},
        document:{documentElement:{}},
        localStorage:{
            getItem(key){
                return key==="kgInterfaceLanguage"
                    ?JSON.stringify(locale):null;
            }
        },
        icon:()=>"",
        esc:String
    };

    vm.createContext(sandbox);

    vm.runInContext(
        readSource("interface-en.js"),
        sandbox
    );

    vm.runInContext(
        readSource("interface-i18n.js"),
        sandbox
    );

    vm.runInContext(
        helpers.join("\n")+
        "\nwindow.formatters={seasons,episodes,badge};",
        sandbox
    );

    return sandbox.window.formatters;
}

for(const locale of ["ru","en"]){

    test(`Series and episode number formats ${locale}`,
        async({page,context})=>{

        const format=hubFormatters(locale);

        const counts=[
            1,2,4,5,11,12,14,21,22,25,101
        ];

        const russianSeasons=[
            "сезон","сезона","сезона","сезонов",
            "сезонов","сезонов","сезонов",
            "сезон","сезона","сезонов","сезон"
        ];

        const russianEpisodes=[
            "серия","серии","серии","серий",
            "серий","серий","серий",
            "серия","серии","серий","серия"
        ];

        for(let i=0;i<counts.length;i++){
            const n=counts[i];

            expect(format.seasons({
                number_of_seasons:n
            })).toBe(
                n+" "+(locale==="ru"
                    ?russianSeasons[i]
                    :n===1?"season":"seasons")
            );

            expect(format.episodes({
                number_of_episodes:n
            })).toBe(
                n+" "+(locale==="ru"
                    ?russianEpisodes[i]
                    :n===1?"episode":"episodes")
            );
        }

        expect(format.seasons({
            number_of_seasons:0
        })).toBe("—");

        expect(format.episodes({
            number_of_episodes:0
        })).toBe("—");

        const rating=locale==="ru"?"8,4":"8.4";

        expect(format.badge({
            vote_average:8.4
        })).toContain(rating);

        expect(format.badge({
            vote_average:0
        })).toContain("—");

        console.log("HUB_FORMAT_PASS:",
            JSON.stringify({locale,checks:26}));

        const ui=await boot(page,context,locale);

        await expect(page.locator("html"))
            .toHaveAttribute("lang",locale);

        await ui.openTitle(series.name);

        const opener=ui.dialog.locator(
            '[data-series-episode="1:1"]'
        );

        await expect(opener).toBeVisible();

        await opener.click();

        const card=page.locator(
            "dialog.kg-episode-page[open]"
        );

        await expect(card).toBeVisible();

        await expect(card.locator(".kg-ep-title h2"))
            .toContainText("First episode");

        const badge=card.locator(
            ".kg-ep-badges > span"
        ).first();

        const votes=locale==="ru"
            ?"1\u00a0250":"1,250";

        await expect(badge).toHaveText(
            `${rating} TMDB (${votes})`
        );

        await expect(card.locator(".kg-ep-badges"))
            .toContainText(
                locale==="ru"?"42 мин":"42 min"
            );

        expect(ui.errors).toEqual([]);

        console.log("EPISODE_FORMAT_PASS:",
            JSON.stringify({
                locale,rating,votes,
                episode:986524,
                pageErrors:ui.errors
            }));
    });
}
