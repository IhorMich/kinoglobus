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

test("FT-01.06 controlled Explore search and lock",
async ({page,context}) => {

    test.setTimeout(180000);

    const errors = [];
    const requests = [];
    const details = [];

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
                url.searchParams.get(
                    "with_origin_country"
                ) === "IT"
            ) {

                const params = Object.fromEntries(
                    url.searchParams
                );

                delete params.api_key;

                const rows = movies.filter(m =>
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

                requests.push({
                    params,
                    total:rows.length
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
                        page:1,
                        total_pages:rows.length ? 1 : 0,
                        total_results:rows.length,
                        results:rows
                    })
                });

                return;
            }

            const match = url.pathname.match(
                /^\/3\/movie\/(\d+)$/
            );

            const film = match
                ? movies.find(
                    m => m.id === Number(match[1])
                )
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

        await page.locator("#explore-filter-toggle").click();
        {
const diagnosticFilter =
            page.locator("#country-filter-button");

        const filterGeometry = () =>
            diagnosticFilter.evaluate(el => {
                const r = el.getBoundingClientRect();
                const x = r.left + r.width / 2;
                const y = r.top + r.height / 2;
                const hit = document.elementFromPoint(x, y);

                return {
                    top: r.top,
                    bottom: r.bottom,
                    x,
                    y,
                    viewport: {
                        width: innerWidth,
                        height: innerHeight
                    },
                    scrollY,
                    hitTag: hit?.tagName,
                    hitId: hit?.id,
                    hitInside: !!hit && el.contains(hit),
                    htmlClass: document.documentElement.className
                };
            });

        console.log(
            "FILTER_BEFORE:",
            JSON.stringify(await filterGeometry())
        );

        await diagnosticFilter.evaluate(el => {
            el.scrollIntoView({
                block: "center",
                inline: "nearest",
                behavior: "instant"
            });
        });

        await expect.poll(
            async () => (await filterGeometry()).hitInside,
            {timeout: 10000}
        ).toBe(true);

        console.log(
            "FILTER_AFTER:",
            JSON.stringify(await filterGeometry())
        );

        await diagnosticFilter.click();

        console.log("CENTERED_FILTER_CLICK: PASS");
}

        const italy = page.locator(
            "#country-filter-chips button"
        ).filter({
            hasText:/^Италия$/
        });

        await expect(italy).toHaveCount(1);
        await italy.click();

        await expect(italy).toHaveAttribute(
            "aria-pressed","true"
        );

        pass("Italy selected through real UI");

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

        expect(requests.length).toBe(1);

        expect(
            requests[0].params.with_origin_country
        ).toBe("IT");

        expect(requests[0].total).toBe(12);

        pass("Correct country and controlled pool");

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

        const selected = movies.find(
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

        expect(checks).toBe(12);

        console.log("CHECKS:",checks);
        console.log("CONTROLLED_LOCK_SEARCH: PASS");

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

test("Explore scans only the selected countries before showing a movie",
async ({page,context}) => {
    test.setTimeout(60000);

    const requestedCountries = [];
    let releaseDiscover;
    const discoverGate = new Promise(resolve => { releaseDiscover = resolve; });

    await installHttpMock(context);
    await page.route("https://api.themoviedb.org/3/**", async route => {
        const url = new URL(route.request().url());
        if (url.pathname === "/3/discover/movie" &&
            url.searchParams.get("primary_release_date.gte") === "2020-01-01") {
            const country = url.searchParams.get("with_origin_country");
            requestedCountries.push(country);
            await discoverGate;
            const results = country === "IT" ? movies : [];
            await route.fulfill({json:{
                page:1,
                total_pages:results.length ? 1 : 0,
                total_results:results.length,
                results
            }});
            return;
        }

        const film = movies.find(item => url.pathname === `/3/movie/${item.id}`);
        if (film) {
            await route.fulfill({json:film});
            return;
        }
        await route.fallback();
    });

    await page.addInitScript(origin => {
        if (location.origin === origin) {
            localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
            localStorage.setItem("year", JSON.stringify("2020"));
        }
    }, LOCAL_ORIGIN);

    try {
        await page.goto("/", {waitUntil:"domcontentloaded"});
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout:15000});
        await page.evaluate(() => {
            const globe = window.MovenGlobe;
            window.__countrySearchTrace = { scans:0, beacons:[], flags:[], winners:[] };
            const trace = window.__countrySearchTrace;
            const beginScan = globe.beginScan;
            const flashBeacon = globe.flashBeacon;
            const celebrate = globe.triggerWinnerCelebration;
            globe.beginScan = function (...args) {
                trace.scans++;
                return beginScan.apply(this,args);
            };
            globe.flashBeacon = function (country) {
                trace.beacons.push(country.id);
                const flag = document.querySelector("#hero-country-flag img");
                if (flag?.checkVisibility({checkVisibilityCSS:true})) {
                    trace.flags.push(flag.dataset.flagCode);
                }
                return flashBeacon.call(this,country);
            };
            globe.triggerWinnerCelebration = function (country) {
                trace.winners.push(country.id);
                return celebrate.call(this,country);
            };
        });

        await page.locator("#explore-filter-toggle").click();
        const filter = page.locator("#country-filter-button");
        await filter.evaluate(el => el.scrollIntoView({block:"center", behavior:"instant"}));
        await filter.click();
        for (const country of ["IT","FR"]) {
            const chip = page.locator(`#country-filter-chips [data-country-code="${country}"]`);
            await chip.click();
            await expect(chip).toHaveAttribute("aria-pressed","true");
        }

        const button = page.locator("#btn-spin-roulette");
        const trace = () => page.evaluate(() => window.__countrySearchTrace);
        await button.click();
        await expect.poll(() => [...new Set(requestedCountries)].sort()).toEqual(["FR","IT"]);
        await expect(button).toContainText("Ищем страну");
        await expect(page.locator("#film-details")).toBeHidden();
        await expect.poll(async () => [...new Set((await trace()).beacons)].sort()).toEqual(["FR","IT"]);
        expect((await trace()).scans).toBe(1);
        await expect.poll(async () => [...new Set((await trace()).flags)].sort()).toEqual(["FR","IT"]);

        releaseDiscover();

        await expect.poll(async () => (await trace()).winners, {timeout:20000}).toEqual(["IT"]);
        const winnerFlag = page.locator('#hero-country-flag img[data-flag-code="IT"]');
        await expect(winnerFlag).toBeVisible();
        await expect(winnerFlag).toBeInViewport({ratio:0.9});
        expect(await winnerFlag.evaluate(image => image.decode().then(() => image.naturalWidth))).toBeGreaterThan(0);
        await expect(page.locator("#title")).toContainText("FT0106 Italy Film", {timeout:25000});
        await expect(button).toBeEnabled();
        const completed = await trace();
        expect([...new Set(completed.beacons)].sort()).toEqual(["FR","IT"]);
        expect(completed.winners).toEqual(["IT"]);
        expect([...new Set(requestedCountries)].sort()).toEqual(["FR","IT"]);
    } finally {
        releaseDiscover();
    }
});
