{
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

test("FT-01.06 EXPLORE-02 empty result recovery",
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

        
        let recoveryPhase = "failure";
        let failedRequests = 0;

        await page.route(
            "https://api.themoviedb.org/3/**",
            async route => {
                const url = new URL(
                    route.request().url()
                );

                if (
                    recoveryPhase === "failure" &&
                    url.pathname === "/3/discover/movie" &&
                    url.searchParams.get(
                        "with_origin_country"
                    ) === "IT"
                ) {
                    failedRequests++;

                    await route.fulfill({
                        status: 200,
                        contentType: "application/json",
                        headers: {
                            "access-control-allow-origin": "*"
                        },
                        body: JSON.stringify({
                            page: 1,
                            results: [],
                            total_pages: 0,
                            total_results: 0
                        })
                    });

                    return;
                }

                await route.fallback();
            }
        );

        await button.click();

        await expect(
            page.locator("#err")
        ).toHaveText(
            "Подходящих фильмов не нашлось. Смягчите фильтры или сбросьте историю.",
            {timeout: 60000}
        );

        expect(failedRequests).toBe(2);
        expect(details.length).toBe(0);
        console.log("EMPTY_DISCOVER_REQUESTS:", failedRequests);

        pass("Empty result correctly displayed");

        await expect(button).toBeEnabled({
            timeout: 60000
        });

        await expect(engine).toBeEnabled();

        expect(errors).toEqual([]);

        pass("Interface recovered after failure");

        recoveryPhase = "restored";

        console.log(
            "NETWORK_RESTORED:",
            failedRequests
        );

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

        pass("Movie received after empty result recovery");

        expect(requests.length).toBe(2);

        console.log(
            "RECOVERY_DISCOVER_REQUESTS:",
            requests.length
        );

        pass("Empty cache did not prevent new requests");

        const cacheBefore = requests.length;

        await page.evaluate(() => {
            const engine = document.getElementById("go");

            window.__ftCacheCycles = {
                locks: 0,
                unlocks: 0
            };

            new MutationObserver(records => {
                for (const record of records) {
                    if (record.oldValue === null) {
                        window.__ftCacheCycles.locks++;
                    } else {
                        window.__ftCacheCycles.unlocks++;
                    }
                }
            }).observe(engine, {
                attributes: true,
                attributeFilter: ["disabled"],
                attributeOldValue: true
            });
        });

        await button.click();

        await expect.poll(
            () => page.evaluate(
                () => window.__ftCacheCycles.locks
            ),
            {timeout:30000}
        ).toBeGreaterThan(0);

        await expect.poll(
            () => page.evaluate(
                () => window.__ftCacheCycles.unlocks
            ),
            {timeout:60000}
        ).toBeGreaterThan(0);

        await expect(button).toBeEnabled();
        await expect(engine).toBeEnabled();

        await expect(card).toBeVisible({
            timeout:15000
        });

        await expect(
            page.locator("#err")
        ).toHaveText("");

        const cachedTitle = (
            await page.locator("#title").textContent()
        ).trim();

        expect(
            movies.some(m => m.title === cachedTitle)
        ).toBe(true);

        expect(requests.length).toBe(cacheBefore);

        console.log(
            "POSITIVE_CACHE_NEW_DISCOVER_REQUESTS:",
            requests.length - cacheBefore
        );

        pass("Positive pool reused without discover request");

        expect(errors).toEqual([]);

        pass("Cached search completed without page errors");
        expect(checks).toBe(18);

        console.log("CHECKS:",checks);
        console.log("EMPTY_CACHE_RECOVERY: PASS");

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

}
