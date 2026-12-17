"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 993041;
const TV_ID = 1000000000000 + ID;
const TITLE = "Залив фонарей";
const NAME = "Первая серия";
const STORAGE = "kg.releaseFollows.v1";
const SERIES = `series:${ID}`;
const EPISODE = `episode:${ID}:1:1`;
const ROOT = `/3/tv/${ID}`;
const DATE = "2026-12-10";
const MOVED = "2026-12-14";
const NOW = new Date("2026-12-07T12:00:00+01:00");

function json(body, status = 200) {
    return {status, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}


async function verifyActionStrip(strip, expected, kind) {
    await expect(strip).toBeVisible();

    const geometry = await strip.evaluate(node => {
        const rect = node.getBoundingClientRect();
        const css = getComputedStyle(node);
        const parent = node.parentElement.getBoundingClientRect();

        const buttons = Array.from(node.children)
            .filter(child => child.tagName === "BUTTON")
            .filter(child => {
                const r = child.getBoundingClientRect();
                return r.width > 0 && r.height > 0;
            })
            .map(child => {
                const r = child.getBoundingClientRect();
                return {
                    left:r.left,
                    right:r.right,
                    top:r.top,
                    width:r.width,
                    height:r.height,
                    follow:child.hasAttribute("data-kg-follow")
                };
            });

        return {
            width:rect.width,
            height:rect.height,
            left:rect.left,
            right:rect.right,
            display:css.display,
            columns:css.gridTemplateColumns,
            centerOffset:Math.abs(
                rect.left + rect.width/2 -
                parent.left - parent.width/2
            ),
            buttons
        };
    });

    console.log("ACTION_STRIP_GEOMETRY:",
        JSON.stringify({kind,expected,...geometry})
    );

    expect(geometry.buttons.length).toBe(expected);

    expect(
        geometry.buttons.filter(b=>b.follow).length
    ).toBe(expected === 4 ? 1 : 0);

    const first = geometry.buttons[0];
    const last = geometry.buttons.at(-1);

    const leftSpace = first.left - geometry.left;
    const rightSpace = geometry.right - last.right;

    expect(Math.abs(leftSpace-rightSpace))
        .toBeLessThanOrEqual(4);

    expect(rightSpace).toBeLessThanOrEqual(8);

    for (const button of geometry.buttons) {
        expect(button.width).toBeGreaterThan(0);
        expect(button.height).toBeGreaterThan(0);
        expect(Math.abs(button.top-first.top))
            .toBeLessThanOrEqual(2);
    }

    if (kind === "episode") {
        expect(geometry.centerOffset)
            .toBeLessThanOrEqual(2);

        expect(geometry.columns.trim().split(/\s+/).length)
            .toBe(expected);

        expect(Math.abs(
            geometry.width-(expected===4 ? 208 : 156)
        )).toBeLessThanOrEqual(2);

        for (const button of geometry.buttons) {
            expect(button.height)
                .toBeGreaterThanOrEqual(44);
        }
    }



    const themes = [
        "midnight",
        "steel",
        "cinematic",
        "oled",
        "golden-age",
        "cinema-amber"
    ];

    const initialTheme = await strip.evaluate(
        () => document.documentElement.dataset.kgTheme
    );

    try {
        for (const theme of themes) {
            await strip.evaluate((node,theme) => {
                document.documentElement.dataset.kgTheme = theme;
            },theme);

            await strip.evaluate(async node => {
                await new Promise(resolve =>
                    requestAnimationFrame(() =>
                        requestAnimationFrame(resolve)
                    )
                );
            });

    const paint = await strip.evaluate(node => {
        const panel = getComputedStyle(node);
        const beforeStorage = JSON.stringify(localStorage);
        const buttons = Array.from(node.children)
            .filter(b => b.tagName === "BUTTON");

        const states = [];

        for (const button of buttons) {
            const originalAttributes =
                Array.from(button.attributes)
                    .map(a => [a.name, a.value]);

            const originalHTML = button.innerHTML;

            const kind = button.hasAttribute("data-kg-follow")
                ? "follow"
                : button.hasAttribute("data-kg-favorite")
                ? "favorite"
                : button.hasAttribute("data-kg-bookmark")
                ? "bookmark"
                : "watched";

            try {
                // Inspect settled visual states without
                // measuring intermediate CSS transition colors.
                button.style.setProperty(
                    "transition","none","important"
                );

                void button.offsetWidth;
                void getComputedStyle(button).color;

                for (const active of [false,true]) {
                    if (kind === "watched") {
                        window.KGPaintWatchedButton(button,active);
                    } else {
                        button.setAttribute(
                            "aria-pressed",String(active)
                        );
                    }

                    const css = getComputedStyle(button);
                    const svg = button.querySelector("svg");

                    const material = button.querySelector(
                        ".material-symbols-outlined"
                    );

                    const ring = kind === "watched"
                        ? svg?.firstElementChild
                        : null;

                    const check = kind === "watched"
                        ? svg?.lastElementChild
                        : null;

                    const r = button.getBoundingClientRect();

                    states.push({
                        kind,
                        active,
                        background:css.backgroundColor,
                        gradient:css.backgroundImage,
                        shadow:css.boxShadow,
                        color:css.color,
                        fill:svg
                            ? getComputedStyle(svg).fill
                            : null,
                        iconColor:svg
                            ? getComputedStyle(svg).color
                            : material
                            ? getComputedStyle(material).color
                            : null,
                        variation:material
                            ? getComputedStyle(material)
                                .fontVariationSettings
                            : null,
                        ringFill:ring
                            ? getComputedStyle(ring).fill
                            : null,
                        checkStroke:check
                            ? getComputedStyle(check).stroke
                            : null,
                        ringGeometry:ring ? {
                            x:ring.getBBox().x,
                            y:ring.getBBox().y,
                            width:ring.getBBox().width,
                            height:ring.getBBox().height,
                            length:ring.getTotalLength()
                        } : null,
                        checkGeometry:check ? {
                            x:check.getBBox().x,
                            y:check.getBBox().y,
                            width:check.getBBox().width,
                            height:check.getBBox().height,
                            length:check.getTotalLength(),
                            strokeWidth:parseFloat(
                                getComputedStyle(check).strokeWidth
                            )
                        } : null,
                        width:r.width,
                        height:r.height
                    });
                }
            } finally {
                for (const a of Array.from(button.attributes)) {
                    button.removeAttribute(a.name);
                }

                for (const [name,value] of originalAttributes) {
                    button.setAttribute(name,value);
                }

                button.innerHTML = originalHTML;
            }
        }

        return {
            panelBackground:panel.backgroundColor,
            panelImage:panel.backgroundImage,
            states,
            storagePreserved:
                beforeStorage === JSON.stringify(localStorage)
        };
    });

    console.log("ACTION_STRIP_PAINT:",
        JSON.stringify({kind,theme,...paint})
    );

    expect(paint.storagePreserved).toBe(true);
    expect(paint.states.length).toBe(expected*2);

    const inactive = paint.states.filter(s=>!s.active);
    const active = paint.states.filter(s=>s.active);

    expect(new Set(inactive.map(s=>s.color)).size).toBe(1);
    expect(new Set(active.map(s=>s.color)).size).toBe(1);
    expect(inactive[0].color).not.toBe(active[0].color);

    for (const state of paint.states) {
        expect(state.background).toBe("rgba(0, 0, 0, 0)");
        expect(state.gradient).toBe("none");
        expect(state.shadow).toBe("none");
        expect(state.height).toBeGreaterThanOrEqual(44);
        expect(state.width).toBeGreaterThan(0);
        expect(state.iconColor).toBe(state.color);

        if (state.kind === "watched") {
            expect(state.ringGeometry.x).toBeCloseTo(2,1);
            expect(state.ringGeometry.y).toBeCloseTo(2,1);
            expect(state.ringGeometry.width).toBeCloseTo(20,1);
            expect(state.ringGeometry.height).toBeCloseTo(20,1);
            expect(
                Math.abs(state.ringGeometry.length - 2*Math.PI*10)
            ).toBeLessThan(0.5);

            expect(state.checkGeometry.x).toBeCloseTo(6.5,1);
            expect(state.checkGeometry.y).toBeCloseTo(8.5,1);
            expect(state.checkGeometry.width).toBeCloseTo(11,1);
            expect(state.checkGeometry.height).toBeCloseTo(7.5,1);

            expect(
                Math.abs(
                    state.checkGeometry.length -
                    (Math.hypot(4,4)+Math.hypot(7,7.5))
                )
            ).toBeLessThan(0.1);

            expect(state.checkGeometry.strokeWidth).toBeCloseTo(1.8,1);

            if (state.active) {
                expect(state.ringFill).toBe(state.color);
                expect(state.checkStroke).not.toBe(state.color);
            } else {
                expect(state.ringFill).toBe("none");
            }
        } else if (state.fill !== null) {
            expect(state.fill).toBe(
                state.active ? state.color : "none"
            );
        } else {
            expect(state.variation).toContain(
                state.active ? "1" : "0"
            );
        }
    }

    console.log(
        "PASS: UNIFORM_STRIP_PAINT",
        kind,expected,paint.states.length
    );


        }
    } finally {
        await strip.evaluate((node,theme) => {
            if (theme === undefined) {
                delete document.documentElement.dataset.kgTheme;
            } else {
                document.documentElement.dataset.kgTheme = theme;
            }
        },initialTheme);
    }

    expect(await strip.evaluate(
        () => document.documentElement.dataset.kgTheme
    )).toBe(initialTheme);


    // FT-12.06.15.17: measure actual rendered icon pixels.
    const opticalPage = strip.page();
    // WebKit captures both states of every action after the theme checks.
    // Keep individual action deadlines unchanged for a stalled control.
    if (test.info().project.use.browserName === "webkit") test.setTimeout(180000);

    await opticalPage.evaluate(async () => {
        await document.fonts.ready;
    });

    await opticalPage.mouse.move(0,0);

    const opticalButtons = strip.locator(
        ":scope > button[aria-pressed]"
    );

    const opticalResults = [];

    for (let i=0;i<expected;i++) {
        const button = opticalButtons.nth(i);

        const original = await button.evaluate(b => ({
            attributes: Array.from(b.attributes)
                .map(a=>[a.name,a.value]),
            html:b.innerHTML
        }));

        try {
            for (const active of [false,true]) {
                const state = await button.evaluate(
                    (b,active) => {
                        b.style.setProperty(
                            "transition","none","important"
                        );

                        if (
                            b.classList.contains(
                                "kg-watched-button"
                            )
                        ) {
                            window.KGPaintWatchedButton(b,active);
                        } else {
                            b.setAttribute(
                                "aria-pressed",String(active)
                            );
                        }

                        const icon = b.querySelector(
                            "svg, .material-symbols-outlined"
                        );

                        if (!icon) {
                            throw new Error("Missing action icon");
                        }

                        const r = icon.getBoundingClientRect();
                        const br = b.getBoundingClientRect();
                        const css = getComputedStyle(icon);

                        return {
                            control:b.hasAttribute("data-kg-follow")
                                ? "follow"
                                : b.hasAttribute("data-kg-favorite")
                                ? "favorite"
                                : b.hasAttribute("data-kg-bookmark")
                                ? "bookmark"
                                : "watched",
                            active,
                            color:getComputedStyle(b).color,
                            viewportWidth:r.width,
                            viewportHeight:r.height,
                            buttonHeight:br.height,
                            strokeWidth:css.strokeWidth,
                            fontSize:css.fontSize
                        };
                    },active
                );

                const name = [
                    kind,
                    Date.now(),
                    i,
                    state.control,
                    active ? "active" : "inactive"
                ].join("-")+".png";

                const image = await button.screenshot({
                    animations:"disabled",
                    scale:"css",
                    path:(process.env.MOVEN_ICON_REPORT ? require("path").join(
                        process.env.MOVEN_ICON_REPORT,name
                    ) : test.info().outputPath(name))
                });

                const pixels = await opticalPage.evaluate(
                    async ({png,color}) => {
                        const bytes = Uint8Array.from(
                            atob(png),c=>c.charCodeAt(0)
                        );

                        const bitmap = await createImageBitmap(
                            new Blob([bytes],{type:"image/png"})
                        );

                        const canvas = document.createElement(
                            "canvas"
                        );

                        canvas.width = bitmap.width;
                        canvas.height = bitmap.height;

                        const ctx = canvas.getContext("2d");

                        ctx.drawImage(bitmap,0,0);

                        const w = canvas.width;
                        const h = canvas.height;

                        const data = ctx.getImageData(
                            0,0,w,h
                        ).data;

                        const target = color.match(
                            /[\d.]+/g
                        ).slice(0,3).map(Number);

                        let minX=w,minY=h,maxX=-1,maxY=-1;
                        let count=0;

                        for (let y=0;y<h;y++) {
                            for (let x=0;x<w;x++) {
                                const k=(y*w+x)*4;

                                const matches = target.every(
                                    (v,j) =>
                                        Math.abs(data[k+j]-v)<=24
                                );

                                if (!matches) continue;

                                minX=Math.min(minX,x);
                                minY=Math.min(minY,y);
                                maxX=Math.max(maxX,x);
                                maxY=Math.max(maxY,y);

                                count++;
                            }
                        }

                        bitmap.close();

                        if (!count) {
                            return {count:0};
                        }

                        return {
                            count,
                            inkWidth:maxX-minX+1,
                            inkHeight:maxY-minY+1,
                            centerX:(minX+maxX+1)/2-w/2,
                            centerY:(minY+maxY+1)/2-h/2
                        };
                    },{
                        png:image.toString("base64"),
                        color:state.color
                    }
                );

                opticalResults.push({
                    ...state,...pixels
                });
            }
        } finally {
            await button.evaluate((b,original)=>{
                for (const a of Array.from(b.attributes)) {
                    b.removeAttribute(a.name);
                }

                for (const [name,value] of original.attributes) {
                    b.setAttribute(name,value);
                }

                b.innerHTML=original.html;
            },original);
        }
    }

    console.log(
        "OPTICAL_ICON_MEASUREMENTS:",
        JSON.stringify({kind,states:opticalResults})
    );

    expect(opticalResults.length).toBe(expected*2);

    for (const s of opticalResults) {
        expect(s.viewportWidth).toBeCloseTo(26,0);
        expect(s.viewportHeight).toBeCloseTo(26,0);
        expect(s.buttonHeight).toBeGreaterThanOrEqual(44);

        expect(s.count).toBeGreaterThan(0);

        const size=Math.max(s.inkWidth,s.inkHeight);

        expect(size).toBeGreaterThanOrEqual(20);
        expect(size).toBeLessThanOrEqual(28);

        expect(Math.abs(s.centerX)).toBeLessThanOrEqual(2.5);
        expect(Math.abs(s.centerY)).toBeLessThanOrEqual(2.5);
    }

    for (const active of [false,true]) {
        const sizes=opticalResults
            .filter(s=>s.active===active)
            .map(s=>Math.max(s.inkWidth,s.inkHeight));

        expect(
            Math.max(...sizes)-Math.min(...sizes)
        ).toBeLessThanOrEqual(4);
    }

    for (const control of new Set(
        opticalResults.map(s=>s.control)
    )) {
        const states=opticalResults.filter(
            s=>s.control===control
        );

        expect(states.length).toBe(2);

        const sizes=states.map(
            s=>Math.max(s.inkWidth,s.inkHeight)
        );

        expect(
            Math.abs(sizes[0]-sizes[1])
        ).toBeLessThanOrEqual(3);
    }

    console.log(
        "PASS: OPTICAL_ICON_GROUP",
        kind,expected,opticalResults.length
    );

    console.log("PASS: ACTION_STRIP",kind,expected);
}

test("FT-12.06 Series status Returning Series upcoming=True", async ({page, context}) => {
    test.setTimeout(90000);
    await page.emulateMedia({reducedMotion: "reduce"});
    const episode = date => ({
        id: 993042, episode_number: 1, season_number: 1, name: NAME,
        runtime: 46, air_date: date, overview: "История о старом маяке."
    });
    const show = {
        id: ID, name: TITLE, original_name: TITLE, adult: false, first_air_date: "2026-12-01",
        overview: "История о жителях залива.", number_of_episodes: 1, status: "Returning Series",
        seasons: [{season_number: 1, air_date: "2026-12-01", episode_count: 1}]
    };
    const base = createCatalogHttpMock();
    let phase = "initial";
    const failedRequests = [], errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const url = new URL(input.url);
        if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === TITLE) {
            return json({page: 1, total_pages: 1, total_results: 1, results: [show]});
        }
        if ([ROOT, ROOT + "/season/1", ROOT + "/season/1/episode/1"].includes(url.pathname)) {
            if (phase === "unavailable") {
                failedRequests.push(url.pathname);
                return json({status_message: "Test schedule unavailable"}, 503);
            }
            const entry = episode(DATE);
            if (url.pathname === ROOT) return json({...show, next_episode_to_air: entry});
            if (url.pathname === ROOT + "/season/1") return json({season_number: 1, episodes: [entry]});
            return json(entry);
        }
        if (url.pathname === ROOT + "/videos") return json({results: []});
        return base.dispatch(input);
    }}});
    await page.clock.setFixedTime(NOW);
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const card = page.locator(`[data-selected-film="${TV_ID}"]:visible`);
    const details = page.locator("dialog.kg-episode-page[open]");
    const settings = page.locator("dialog.kg-release-settings[open]");
    const confirm = page.locator("dialog.kg-confirm-dialog[open]");
    const seriesButton = card.locator(`[data-kg-follow="${SERIES}"]`);
    const episodeButton = details.locator(`[data-kg-follow="${EPISODE}"]`);
    const records = () => page.evaluate(storage => JSON.parse(localStorage.getItem(storage)) ?? {}, STORAGE);

    async function openSeries() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.locator("[data-kg-search-open]:visible").first().click();
        const search = page.locator("#kg-global-search");
        await search.locator('input[type="search"]').fill(TITLE);
        await search.locator("[data-kgs-item]").and(
            search.getByRole("button", {name: "Открыть сериал " + TITLE, exact: true})
        ).click({timeout: 15000});
        await expect(card.locator('[data-series-episode="1:1"]')).toBeVisible();
    }


    expect((await page.goto("/", {
        waitUntil:"domcontentloaded"
    })).status()).toBe(200);

    await openSeries();

    await expect(seriesButton).toHaveCount(1);
    await verifyActionStrip(
        card.locator(".kg-film-detail-actions").first(),
        4,
        "series"
    );


    if (1) {
        await expect(seriesButton).toBeVisible();

        await expect(seriesButton).toHaveAttribute(
            "aria-pressed","false"
        );
    }

    expect(await records()).toEqual({});

    console.log("PASS: Real series card availability");

    await card.locator(
        '[data-series-episode="1:1"]'
    ).click();

    await expect(details).toBeVisible();

    await expect(episodeButton).toHaveCount(1);
    await verifyActionStrip(
        details.locator(".kg-ep-actions"),
        4,
        "episode"
    );


    if (1) {
        await expect(episodeButton).toBeVisible();

        await expect(episodeButton).toHaveAttribute(
            "aria-pressed","false"
        );
    }

    expect(await records()).toEqual({});

    console.log("PASS: Real episode card availability");

    await page.reload({
        waitUntil:"domcontentloaded"
    });

    await openSeries();

    await expect(seriesButton).toHaveCount(1);
    await verifyActionStrip(
        card.locator(".kg-film-detail-actions").first(),
        4,
        "series"
    );


    expect(await records()).toEqual({});
    expect(errors).toEqual([]);

    console.log("PASS: Availability survives reload");
    console.log("PASS: No unexpected subscriptions or JavaScript errors");
    console.log("RESULT: SERIES_STATUS_SCENARIO_PASS");
});


test("FT-12.06 Series status Ended upcoming=False", async ({page, context}) => {
    test.setTimeout(90000);
    await page.emulateMedia({reducedMotion: "reduce"});
    const episode = date => ({
        id: 993042, episode_number: 1, season_number: 1, name: NAME,
        runtime: 46, air_date: date, overview: "История о старом маяке."
    });
    const show = {
        id: ID, name: TITLE, original_name: TITLE, adult: false, first_air_date: "2026-12-01",
        overview: "История о жителях залива.", number_of_episodes: 1, status: "Ended",
        seasons: [{season_number: 1, air_date: "2026-12-01", episode_count: 1}]
    };
    const base = createCatalogHttpMock();
    let phase = "initial";
    const failedRequests = [], errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const url = new URL(input.url);
        if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === TITLE) {
            return json({page: 1, total_pages: 1, total_results: 1, results: [show]});
        }
        if ([ROOT, ROOT + "/season/1", ROOT + "/season/1/episode/1"].includes(url.pathname)) {
            if (phase === "unavailable") {
                failedRequests.push(url.pathname);
                return json({status_message: "Test schedule unavailable"}, 503);
            }
            const entry = episode("2026-12-01");
            if (url.pathname === ROOT) return json({...show, next_episode_to_air: null});
            if (url.pathname === ROOT + "/season/1") return json({season_number: 1, episodes: [entry]});
            return json(entry);
        }
        if (url.pathname === ROOT + "/videos") return json({results: []});
        return base.dispatch(input);
    }}});
    await page.clock.setFixedTime(NOW);
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const card = page.locator(`[data-selected-film="${TV_ID}"]:visible`);
    const details = page.locator("dialog.kg-episode-page[open]");
    const settings = page.locator("dialog.kg-release-settings[open]");
    const confirm = page.locator("dialog.kg-confirm-dialog[open]");
    const seriesButton = card.locator(`[data-kg-follow="${SERIES}"]`);
    const episodeButton = details.locator(`[data-kg-follow="${EPISODE}"]`);
    const records = () => page.evaluate(storage => JSON.parse(localStorage.getItem(storage)) ?? {}, STORAGE);

    async function openSeries() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.locator("[data-kg-search-open]:visible").first().click();
        const search = page.locator("#kg-global-search");
        await search.locator('input[type="search"]').fill(TITLE);
        await search.locator("[data-kgs-item]").and(
            search.getByRole("button", {name: "Открыть сериал " + TITLE, exact: true})
        ).click({timeout: 15000});
        await expect(card.locator('[data-series-episode="1:1"]')).toBeVisible();
    }


    expect((await page.goto("/", {
        waitUntil:"domcontentloaded"
    })).status()).toBe(200);

    await openSeries();

    await expect(seriesButton).toHaveCount(0);
    await verifyActionStrip(
        card.locator(".kg-film-detail-actions").first(),
        3,
        "series"
    );


    if (0) {
        await expect(seriesButton).toBeVisible();

        await expect(seriesButton).toHaveAttribute(
            "aria-pressed","false"
        );
    }

    expect(await records()).toEqual({});

    console.log("PASS: Real series card availability");

    await card.locator(
        '[data-series-episode="1:1"]'
    ).click();

    await expect(details).toBeVisible();

    await expect(episodeButton).toHaveCount(0);
    await verifyActionStrip(
        details.locator(".kg-ep-actions"),
        3,
        "episode"
    );


    if (0) {
        await expect(episodeButton).toBeVisible();

        await expect(episodeButton).toHaveAttribute(
            "aria-pressed","false"
        );
    }

    expect(await records()).toEqual({});

    console.log("PASS: Real episode card availability");

    await page.reload({
        waitUntil:"domcontentloaded"
    });

    await openSeries();

    await expect(seriesButton).toHaveCount(0);
    await verifyActionStrip(
        card.locator(".kg-film-detail-actions").first(),
        3,
        "series"
    );


    expect(await records()).toEqual({});
    expect(errors).toEqual([]);

    console.log("PASS: Availability survives reload");
    console.log("PASS: No unexpected subscriptions or JavaScript errors");
    console.log("RESULT: SERIES_STATUS_SCENARIO_PASS");
});


test("FT-12.06 Series status Canceled upcoming=False", async ({page, context}) => {
    test.setTimeout(90000);
    await page.emulateMedia({reducedMotion: "reduce"});
    const episode = date => ({
        id: 993042, episode_number: 1, season_number: 1, name: NAME,
        runtime: 46, air_date: date, overview: "История о старом маяке."
    });
    const show = {
        id: ID, name: TITLE, original_name: TITLE, adult: false, first_air_date: "2026-12-01",
        overview: "История о жителях залива.", number_of_episodes: 1, status: "Canceled",
        seasons: [{season_number: 1, air_date: "2026-12-01", episode_count: 1}]
    };
    const base = createCatalogHttpMock();
    let phase = "initial";
    const failedRequests = [], errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const url = new URL(input.url);
        if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === TITLE) {
            return json({page: 1, total_pages: 1, total_results: 1, results: [show]});
        }
        if ([ROOT, ROOT + "/season/1", ROOT + "/season/1/episode/1"].includes(url.pathname)) {
            if (phase === "unavailable") {
                failedRequests.push(url.pathname);
                return json({status_message: "Test schedule unavailable"}, 503);
            }
            const entry = episode("2026-12-01");
            if (url.pathname === ROOT) return json({...show, next_episode_to_air: null});
            if (url.pathname === ROOT + "/season/1") return json({season_number: 1, episodes: [entry]});
            return json(entry);
        }
        if (url.pathname === ROOT + "/videos") return json({results: []});
        return base.dispatch(input);
    }}});
    await page.clock.setFixedTime(NOW);
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const card = page.locator(`[data-selected-film="${TV_ID}"]:visible`);
    const details = page.locator("dialog.kg-episode-page[open]");
    const settings = page.locator("dialog.kg-release-settings[open]");
    const confirm = page.locator("dialog.kg-confirm-dialog[open]");
    const seriesButton = card.locator(`[data-kg-follow="${SERIES}"]`);
    const episodeButton = details.locator(`[data-kg-follow="${EPISODE}"]`);
    const records = () => page.evaluate(storage => JSON.parse(localStorage.getItem(storage)) ?? {}, STORAGE);

    async function openSeries() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.locator("[data-kg-search-open]:visible").first().click();
        const search = page.locator("#kg-global-search");
        await search.locator('input[type="search"]').fill(TITLE);
        await search.locator("[data-kgs-item]").and(
            search.getByRole("button", {name: "Открыть сериал " + TITLE, exact: true})
        ).click({timeout: 15000});
        await expect(card.locator('[data-series-episode="1:1"]')).toBeVisible();
    }


    expect((await page.goto("/", {
        waitUntil:"domcontentloaded"
    })).status()).toBe(200);

    await openSeries();

    await expect(seriesButton).toHaveCount(0);
    await verifyActionStrip(
        card.locator(".kg-film-detail-actions").first(),
        3,
        "series"
    );


    if (0) {
        await expect(seriesButton).toBeVisible();

        await expect(seriesButton).toHaveAttribute(
            "aria-pressed","false"
        );
    }

    expect(await records()).toEqual({});

    console.log("PASS: Real series card availability");

    await card.locator(
        '[data-series-episode="1:1"]'
    ).click();

    await expect(details).toBeVisible();

    await expect(episodeButton).toHaveCount(0);
    await verifyActionStrip(
        details.locator(".kg-ep-actions"),
        3,
        "episode"
    );


    if (0) {
        await expect(episodeButton).toBeVisible();

        await expect(episodeButton).toHaveAttribute(
            "aria-pressed","false"
        );
    }

    expect(await records()).toEqual({});

    console.log("PASS: Real episode card availability");

    await page.reload({
        waitUntil:"domcontentloaded"
    });

    await openSeries();

    await expect(seriesButton).toHaveCount(0);
    await verifyActionStrip(
        card.locator(".kg-film-detail-actions").first(),
        3,
        "series"
    );


    expect(await records()).toEqual({});
    expect(errors).toEqual([]);

    console.log("PASS: Availability survives reload");
    console.log("PASS: No unexpected subscriptions or JavaScript errors");
    console.log("RESULT: SERIES_STATUS_SCENARIO_PASS");
});


test("FT-12.06 Series status Ended upcoming=True", async ({page, context}) => {
    test.setTimeout(90000);
    await page.emulateMedia({reducedMotion: "reduce"});
    const episode = date => ({
        id: 993042, episode_number: 1, season_number: 1, name: NAME,
        runtime: 46, air_date: date, overview: "История о старом маяке."
    });
    const show = {
        id: ID, name: TITLE, original_name: TITLE, adult: false, first_air_date: "2026-12-01",
        overview: "История о жителях залива.", number_of_episodes: 1, status: "Ended",
        seasons: [{season_number: 1, air_date: "2026-12-01", episode_count: 1}]
    };
    const base = createCatalogHttpMock();
    let phase = "initial";
    const failedRequests = [], errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const url = new URL(input.url);
        if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === TITLE) {
            return json({page: 1, total_pages: 1, total_results: 1, results: [show]});
        }
        if ([ROOT, ROOT + "/season/1", ROOT + "/season/1/episode/1"].includes(url.pathname)) {
            if (phase === "unavailable") {
                failedRequests.push(url.pathname);
                return json({status_message: "Test schedule unavailable"}, 503);
            }
            const entry = episode(DATE);
            if (url.pathname === ROOT) return json({...show, next_episode_to_air: entry});
            if (url.pathname === ROOT + "/season/1") return json({season_number: 1, episodes: [entry]});
            return json(entry);
        }
        if (url.pathname === ROOT + "/videos") return json({results: []});
        return base.dispatch(input);
    }}});
    await page.clock.setFixedTime(NOW);
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const card = page.locator(`[data-selected-film="${TV_ID}"]:visible`);
    const details = page.locator("dialog.kg-episode-page[open]");
    const settings = page.locator("dialog.kg-release-settings[open]");
    const confirm = page.locator("dialog.kg-confirm-dialog[open]");
    const seriesButton = card.locator(`[data-kg-follow="${SERIES}"]`);
    const episodeButton = details.locator(`[data-kg-follow="${EPISODE}"]`);
    const records = () => page.evaluate(storage => JSON.parse(localStorage.getItem(storage)) ?? {}, STORAGE);

    async function openSeries() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await page.locator("[data-kg-search-open]:visible").first().click();
        const search = page.locator("#kg-global-search");
        await search.locator('input[type="search"]').fill(TITLE);
        await search.locator("[data-kgs-item]").and(
            search.getByRole("button", {name: "Открыть сериал " + TITLE, exact: true})
        ).click({timeout: 15000});
        await expect(card.locator('[data-series-episode="1:1"]')).toBeVisible();
    }


    expect((await page.goto("/", {
        waitUntil:"domcontentloaded"
    })).status()).toBe(200);

    await openSeries();

    await expect(seriesButton).toHaveCount(1);
    await verifyActionStrip(
        card.locator(".kg-film-detail-actions").first(),
        4,
        "series"
    );


    if (1) {
        await expect(seriesButton).toBeVisible();

        await expect(seriesButton).toHaveAttribute(
            "aria-pressed","false"
        );
    }

    expect(await records()).toEqual({});

    console.log("PASS: Real series card availability");

    await card.locator(
        '[data-series-episode="1:1"]'
    ).click();

    await expect(details).toBeVisible();

    await expect(episodeButton).toHaveCount(1);
    await verifyActionStrip(
        details.locator(".kg-ep-actions"),
        4,
        "episode"
    );


    if (1) {
        await expect(episodeButton).toBeVisible();

        await expect(episodeButton).toHaveAttribute(
            "aria-pressed","false"
        );
    }

    expect(await records()).toEqual({});

    console.log("PASS: Real episode card availability");

    await page.reload({
        waitUntil:"domcontentloaded"
    });

    await openSeries();

    await expect(seriesButton).toHaveCount(1);
    await verifyActionStrip(
        card.locator(".kg-film-detail-actions").first(),
        4,
        "series"
    );


    expect(await records()).toEqual({});
    expect(errors).toEqual([]);

    console.log("PASS: Availability survives reload");
    console.log("PASS: No unexpected subscriptions or JavaScript errors");
    console.log("RESULT: SERIES_STATUS_SCENARIO_PASS");
});
