"use strict";

const fs = require("node:fs");
const assert = require("node:assert/strict");

const {test,expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const data = JSON.parse(
    fs.readFileSync(
        "tests/fixtures/tmdb/movies.json",
        "utf8"
    )
);

const templates = [];

function walk(value) {
    if (!value || typeof value !== "object") return;

    if (
        value.adult === false &&
        value.title &&
        Array.isArray(value.production_countries) &&
        value.production_countries.some(
            c => c.iso_3166_1 === "IT"
        )
    ) {
        templates.push(value);
    }

    for (const child of Object.values(value)) {
        walk(child);
    }
}

walk(data);

assert.ok(templates.length > 0);

const template = templates.sort(
    (a,b) =>
        Object.keys(b).length -
        Object.keys(a).length
)[0];

const movies = Array.from(
    {length:12},
    (_,i) => ({
        ...template,
        id:990100+i,
        adult:false,
        title:`FT0106 Italy Film ${i+1}`,
        original_title:`FT0106 Italy Film ${i+1}`,
        original_language:"it",
        origin_country:["IT"],
        production_countries:[
            {iso_3166_1:"IT",name:"Italy"}
        ],
        vote_average:8,
        vote_count:500,
        popularity:50-i,
        release_date:"2020-06-15",
        overview:"Controlled Explore test fixture",
        genre_ids:[18],
        genres:[{id:18,name:"Драма"}],
        runtime:110
    })
);

test("FT-01.06 Global Explore without country filter",
async ({page,context}) => {

    test.setTimeout(180000);

    const errors = [];
    const requests = [];
    const details = [];
    const countryPools = new Map();
    const globalMovies = new Map();

    function getCountryPool(code) {
        if (countryPools.has(code)) {
            return countryPools.get(code);
        }

        const countryNumber =
            (code.charCodeAt(0)-65)*26 +
            (code.charCodeAt(1)-65);

        const pool = movies.map((film,i) => ({
            ...film,
            id:991000 + countryNumber*20 + i,
            title:`FT0106 Global ${code} Film ${i+1}`,
            original_title:
                `FT0106 Global ${code} Film ${i+1}`,
            origin_country:[code],
            original_language:({
                IT:"it", FR:"fr", DE:"de",
                ES:"es", JP:"ja", KR:"ko",
                CN:"zh", IN:"hi", PL:"pl",
                RU:"ru", IR:"fa", KZ:"kk",
                EG:"ar", MA:"ar", TN:"ar",
                DZ:"ar", LB:"ar", BR:"pt",
                PT:"pt", TR:"tr"
            })[code] || "en",
            genre_ids:[
                18,80,27,878,35,16,
                10402,10749,9648,28,12,
                14,36,53,10752,37,10751
            ],
            production_countries:[
                {iso_3166_1:code,name:code}
            ]
        }));

        for (const film of pool) {
            globalMovies.set(film.id,film);
        }

        countryPools.set(code,pool);

        return pool;
    }

    let armed = false;
    let held = false;
    let released = false;
    let checks = 0;

    let releaseResponse;

    const gate = new Promise(resolve => {
        releaseResponse = resolve;
    });

    function release() {
        if (!released) {
            released = true;
            releaseResponse();
        }
    }

    function pass(message) {
        checks++;
        console.log("PASS:",message);
    }

    page.on("pageerror",error => {
        errors.push(error.message);
    });

    await installHttpMock(context);

    await page.route(
        "https://api.themoviedb.org/3/**",
        async route => {

            const url = new URL(
                route.request().url()
            );

            if (
                armed &&
                url.pathname === "/3/discover/movie" &&
                /^[A-Z]{2}$/.test(
                    url.searchParams.get(
                        "with_origin_country"
                    ) || ""
                )
            ) {

                const params = Object.fromEntries(
                    url.searchParams
                );

                delete params.api_key;

                const country =
                    params.with_origin_country;

                const rows = getCountryPool(country).filter(m =>
                    m.vote_count >= Number(
                        params["vote_count.gte"] || 0
                    ) &&
                    m.vote_count <= Number(
                        params["vote_count.lte"] ||
                        Infinity
                    ) &&
                    m.vote_average >= Number(
                        params["vote_average.gte"] || 0
                    ) &&
                    m.vote_average <= Number(
                        params["vote_average.lte"] ||
                        Infinity
                    )
                );

                const requestedGenres =
                    params.with_genres || "";

                const matchesGenre = film => {
                    if (!requestedGenres) return true;

                    return requestedGenres
                        .split(",")
                        .every(group =>
                            group.split("|").some(id =>
                                film.genre_ids.includes(
                                    Number(id)
                                )
                            )
                        );
                };

                const matching = rows.filter(matchesGenre);

                const requestedPage =
                    Number(params.page || 1);

                const pageRows = matching.slice(
                    (requestedPage-1)*20,
                    requestedPage*20
                );

                requests.push({
                    params,
                    total:matching.length,
                    returned:pageRows.length,
                    page:requestedPage
                });

                if (!held) {
                    held = true;

                    console.log(
                        "FIRST_DISCOVER_RESPONSE: HELD"
                    );

                    await gate;
                }

                await route.fulfill({
                    status:200,
                    contentType:"application/json",
                    body:JSON.stringify({
                        page:requestedPage,
                        total_pages:Math.ceil(
                            matching.length/20
                        ),
                        total_results:matching.length,
                        results:pageRows
                    })
                });

                return;
            }

            const match = url.pathname.match(
                /^\/3\/movie\/(\d+)$/
            );

            const film = match
                ? globalMovies.get(Number(match[1]))
                : null;

            if (film) {
                details.push(film.id);

                await route.fulfill({
                    status:200,
                    contentType:"application/json",
                    body:JSON.stringify(film)
                });

                return;
            }

            await route.fallback();
        }
    );

    await page.addInitScript(origin => {
        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );
    },LOCAL_ORIGIN);

    const button = page.locator(
        "#btn-spin-roulette"
    );

    const engine = page.locator("#go");

    try {
        const response = await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0, {timeout:15000});

        await expect(
            page.locator("html")
        ).not.toHaveClass(/kg-launch-pending/);

        console.log("STARTUP_READINESS: PASS");
        pass("Application loaded");

        expect(movies.length).toBe(12);

        expect(
            new Set(movies.map(m => m.id)).size
        ).toBe(12);

        expect(
            movies.every(m => m.adult === false)
        ).toBe(true);

        pass("12 unique safe movie fixtures");

        await expect(
            page.locator("#btn-spin-text")
        ).toHaveText("Исследовать");

        expect(
            await page.evaluate(() =>
                document.querySelectorAll(
                    '#country-filter-chips [aria-pressed="true"]'
                ).length
            )
        ).toBe(0);

        pass("Explore mode without selected country");

        await expect(button).toBeEnabled();
        await expect(engine).toBeEnabled();

        armed = true;

        await button.click();

        await expect.poll(
            () => held,
            {timeout:30000}
        ).toBe(true);

        expect(released).toBe(false);
        expect(details.length).toBe(0);

        pass("Search request active and response held");

        const locked = await page.evaluate(() => ({
            exploreDisabled:
                document.getElementById(
                    "btn-spin-roulette"
                ).disabled,

            engineDisabled:
                document.getElementById(
                    "go"
                ).disabled,

            error:
                document.getElementById(
                    "err"
                ).textContent
        }));

        console.log(
            "ACTIVE_REQUEST_LOCK:",
            JSON.stringify(locked)
        );

        expect(locked.exploreDisabled).toBe(true);
        expect(locked.engineDisabled).toBe(true);

        pass("Both controls locked during active request");

        expect(requests.length).toBeGreaterThan(0);

        expect(
            requests.every(r =>
                /^[A-Z]{2}$/.test(
                    r.params.with_origin_country
                ) &&
                r.total === 12
            )
        ).toBe(true);

        expect(countryPools.size).toBeGreaterThan(0);

        pass("Automatic country selection and controlled pools");

        expect(
            await page.evaluate(
                () => window.MovenGlobe?.isSpinning
            )
        ).toBe(true);

        pass("Globe spinning during active Explore request");

        const country = page.locator("#hero-country-name");
        const flag = page.locator("#hero-country-flag img[data-flag-code]");
        await expect(country).toBeVisible();
        await expect(country).toBeInViewport({ratio:0.9});
        await expect(flag).toBeInViewport({ratio:0.9});
        await expect.poll(() => flag.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
        const firstCountry = await country.textContent();
        await expect(country).not.toHaveText(firstCountry);
        expect(details.length).toBe(0);

        release();

        console.log(
            "FIRST_DISCOVER_RESPONSE: RELEASED"
        );

        await expect.poll(
            () => details.length,
            {timeout:120000}
        ).toBeGreaterThan(0);

        pass("Movie details requested");

        await expect(button).toBeEnabled({
            timeout:120000
        });

        await expect(engine).toBeEnabled();

        pass("Both controls unlocked after search");

        await expect(
            page.locator("#err")
        ).toHaveText("");

        pass("No search error");

        const card = page.locator("#film-details");

        await expect(card).toBeVisible({
            timeout:15000
        });

        const selectedTitle = await page.locator(
            "#title"
        ).textContent();

        const selected = Array.from(
            globalMovies.values()
        ).find(
            m => m.title === selectedTitle?.trim()
        );

        expect(selected).toBeTruthy();
        expect(details).toContain(selected.id);

        await expect(card).toContainText(
            selected.title
        );

        console.log("SELECTED_ID:",selected.id);
        console.log("SELECTED_TITLE:",selected.title);

        pass("Visible result matches requested movie");

        await expect.poll(
            () => page.evaluate(
                () => window.MovenGlobe?.isSpinning
            ),
            {timeout:15000}
        ).toBe(false);

        pass("Globe stopped");

        expect(errors).toEqual([]);

        pass("No page errors");

        const selectedCountry =
            selected.origin_country[0];

        expect(
            requests.some(
                r => r.params.with_origin_country ===
                    selectedCountry
            )
        ).toBe(true);

        pass("Selected movie belongs to requested country");

        expect(details.length).toBe(1);

        pass("Exactly one selected movie details request");

        console.log(
            "GLOBAL_COUNTRIES:",
            JSON.stringify([...countryPools.keys()])
        );

        console.log(
            "SELECTED_COUNTRY:",
            selectedCountry
        );

        expect(
            requests.every(r =>
                r.page >= 1 &&
                r.returned >= 0 &&
                r.returned <= 20 &&
                r.returned <= r.total
            )
        ).toBe(true);

        pass("Mock pagination contract preserved");

        expect(
            requests.filter(
                r => r.page > Math.ceil(r.total/20)
            ).every(
                r => r.returned === 0
            )
        ).toBe(true);

        pass("Out-of-range pages contain no duplicate films");

        expect(checks).toBe(17);

        console.log("CHECKS:",checks);
        console.log("GLOBAL_EXPLORE: PASS");

    } finally {

        release();

        console.log(
            "DISCOVER_REQUESTS:",
            JSON.stringify(requests,null,2)
        );

        console.log(
            "DETAIL_IDS:",
            JSON.stringify(details)
        );

        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );

        console.log(
            "FINAL_DOM:",
            JSON.stringify(
                await page.evaluate(() => ({
                    error:document.getElementById(
                        "err"
                    )?.textContent,
                    title:document.getElementById(
                        "title"
                    )?.textContent,
                    exploreDisabled:
                        document.getElementById(
                            "btn-spin-roulette"
                        )?.disabled,
                    engineDisabled:
                        document.getElementById(
                            "go"
                        )?.disabled
                })).catch(() => null)
            )
        );
    }
});
