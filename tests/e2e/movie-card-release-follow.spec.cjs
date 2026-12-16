"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

for (const future of [false,true]) {
test(
    "FT-05.01 Movie card direct release follow action - "+
    (future?"future premiere":"released movie"),
async ({page, context}) => {

    // The future-premiere flow verifies persistence across four full reloads.
    const readyTimeout = 15000;
    test.setTimeout(120000 + (future ? 4 * readyTimeout : 0));
    await page.emulateMedia({reducedMotion: "reduce"});

    const ID = future ? 910015 : 910001;
    const OTHER = 990032;

    const errors = [];
    let checks = 0;

    function pass(message) {
        checks++;
        console.log("PASS: " + message);
    }

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    const mock = createCatalogHttpMock();

    const url = new URL(
        `https://api.themoviedb.org/3/movie/${ID}`
    );

    url.search = new URLSearchParams({
        api_key: "moven-test-key",
        language: "ru-RU"
    });

    const response = await mock.dispatch({
        url: url.href,
        method: "GET",
        headers: {}
    });

    expect(response.status).toBe(200);

    const expected = typeof response.body === "string"
        ? JSON.parse(response.body)
        : response.body;

    expect(expected.id).toBe(ID);
    expect(expected.title).toBeTruthy();
    expect(expected.adult).toBe(false);

    expect(
        expected.production_countries.some(
            country => country.iso_3166_1 === "IT"
        )
    ).toBe(true);

    const film = {
        ...expected,
        id: ID,
        cc: "IT",
        _cc: "IT",
        countries: ["IT"],
        origin_country: ["IT"],
        productionCountries: ["IT"],
        year: Number(
            expected.release_date.slice(0, 4)
        ),
        genre_ids: expected.genres.map(
            genre => genre.id
        )
    };

    const other = {
        id: OTHER,
        adult: false,
        title: "FT05 Unrelated watched film",
        original_title: "FT05 Unrelated watched film",
        cc: "ES",
        _cc: "ES",
        countries: ["ES"],
        origin_country: ["ES"],
        productionCountries: ["ES"],
        production_countries: [
            {iso_3166_1: "ES", name: "Spain"}
        ],
        year: 2020,
        release_date: "2020-01-01",
        overview: "Independent existing viewing",
        vote_average: 7.5,
        vote_count: 100,
        watchedAt: "2026-01-01T12:00:00.000Z"
    };

    await installHttpMock(context, {mock});

    const releaseAt=Date.parse(
        expected.release_date+"T12:00:00Z"
    );

    expect(Number.isFinite(releaseAt)).toBe(true);

    const fixedNow=future
        ? releaseAt-10*86400000
        : Date.parse("2026-12-09T12:00:00Z");

    expect(releaseAt>fixedNow).toBe(future);

    await page.clock.setFixedTime(new Date(fixedNow));

    console.log("MOVIE_FIXTURE:",JSON.stringify({
        id:ID,
        title:expected.title,
        releaseDate:expected.release_date,
        future,
        now:new Date(fixedNow).toISOString()
    }));

    await page.addInitScript(
        ({origin, film, other}) => {

        if (location.origin !== origin) return;
        localStorage.setItem("kgGlobeQuality", "economy");

        if (localStorage.getItem(
            "ft0501552Initialized"
        )) return;

        const initial = {
            tmdbKey: "moven-test-key",
            watched: [other],
            seen: [other.id],
            visited: {ES: 1},
            lastCC: "ES",

            kgBookmarks: [film.id, other.id],

            kgBookmarkFilms: {
                [film.id]: {
                    ...film,
                    savedAt: "2026-01-01T12:00:00.000Z"
                },
                [other.id]: {
                    ...other,
                    savedAt: "2026-01-01T12:00:00.000Z"
                }
            },

            kgCinemaDiaryNotes: {
                [other.id]: {
                    date: "2026-01-01",
                    rating: 4,
                    text: "Existing independent viewing",
                    diary: true,
                    film: other
                }
            },

            kgCinemaDiaryDrafts: {}
        };

        for (const [key, value] of
            Object.entries(initial)) {
            localStorage.setItem(
                key, JSON.stringify(value)
            );
        }

        localStorage.setItem(
            "ft0501552Initialized", "1"
        );

    }, {
        origin: LOCAL_ORIGIN,
        film,
        other
    });

    const dialog = page.locator(
        "dialog.kg-film-dialog[open]"
    );

    const card = dialog.locator(
        `.kg-film-detail[data-selected-film="${ID}"]`
    );

    const watched = card.locator(
        `[data-film-watched="${ID}"]`
    );

    const bookmark = card.locator(
        `[data-kg-bookmark="${ID}"]`
    );

    const sheet = page.locator(
        "dialog[open]:has(#kg-vn-title)"
    );

    const removal = page.locator(
        "dialog.kg-confirm-dialog[open]"
    );

    const state = () => page.evaluate(() => {
        const read = (key, fallback) =>
            JSON.parse(
                localStorage.getItem(key) ??
                JSON.stringify(fallback)
            );

        return {
            watched: read("watched", []),
            seen: read("seen", []),
            visited: read("visited", {}),
            lastCC: read("lastCC", ""),
            bookmarks: read("kgBookmarks", []),
            details: read("kgBookmarkFilms", {}),
            diary: read("kgCinemaDiaryNotes", {})
        };
    });

    const ids = records =>
        records.map(record => Number(record.id))
            .sort((a,b) => a-b);

    const numbers = records =>
        records.map(Number).sort((a,b) => a-b);

    async function waitReady() {
        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0, {timeout: readyTimeout});

        await page.waitForFunction(() =>
            typeof window.KGFilmCard?.openDialog
                === "function" &&
            typeof window.KGToggleWatched
                === "function" &&
            typeof window.KGIsFilmWatched
                === "function"
        );
    }

    async function openCard() {
        await page.evaluate(film => {
            void window.KGFilmCard.openDialog(film);
        }, film);

        await expect(dialog).toHaveCount(1);

        await expect(card).toBeVisible();

        await expect.poll(
            () => card.evaluate(element =>
                window.KGFilmCard.modelFor(element)
                    ._detailsLoaded
            ),
            {timeout: 15000}
        ).toBe(true);

        await expect(card.locator(
            "[data-kg-film-title]"
        )).toHaveText(expected.title);

        await expect(watched).toBeVisible();
        await expect(watched).toBeEnabled();
        await expect(bookmark).toBeVisible();
    }

    let reloadNumber = 0;
    async function reloadCard() {
        await test.step("Reload movie card " + (++reloadNumber), async () => {
            const start = Date.now();
            await page.reload({waitUntil: "domcontentloaded"});
            await waitReady();
            const ready = Date.now();
            await openCard();
            console.log("CARD_RELOAD_MS", reloadNumber, {
                page: ready - start, card: Date.now() - ready
            });
        });
    }

    async function expectWatched(value) {
        await expect(watched).toHaveAttribute(
            "aria-pressed", String(value)
        );

        await expect(watched).toContainText(
            value ? "Просмотрено" : "Посмотрел"
        );

        expect(await page.evaluate(
            id => window.KGIsFilmWatched(id), ID
        )).toBe(value);
    }

    async function expectUnrelatedPreserved(before) {
        const current = await state();

        expect(current.watched.find(
            record => Number(record.id) === OTHER
        )).toEqual(before.watched.find(
            record => Number(record.id) === OTHER
        ));

        expect(current.seen.map(Number))
            .toContain(OTHER);

        expect(current.bookmarks.map(Number))
            .toContain(OTHER);

        expect(current.details[OTHER])
            .toEqual(before.details[OTHER]);

        expect(current.diary[OTHER])
            .toEqual(before.diary[OTHER]);
    }

    const KEY = `movie:${ID}`;

    const follow = card.locator(
        `[data-kg-follow="${KEY}"]`
    );

    const favorite = card.locator(
        `[data-kg-favorite="${ID}"]`
    );

    const settings = page.locator(
        "dialog.kg-release-settings[open]"
    );

    const submit = settings.locator(
        'button[type="submit"]'
    );

    const releases = settings.locator(
        'input[name="releases"]'
    );

    const trailers = settings.locator(
        'input[name="trailers"]'
    );

    const calendar = settings.locator(
        'input[name="calendar"]'
    );

    const bookmarkOption = settings.locator(
        'input[name="bookmark"]'
    );

    const subscriptions = () => page.evaluate(() =>
        JSON.parse(
            localStorage.getItem(
                "kg.releaseFollows.v1"
            ) || "{}"
        )
    );

    const favorites = () => page.evaluate(() =>
        window.KGFavorites.list()
    );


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

    async function expectFollow(active) {
        await expect(follow).toHaveCount(1);
        await expect(follow).toBeVisible();
        await expect(follow).toBeEnabled();

        await expect(follow).toHaveAttribute(
            "aria-pressed", String(active)
        );

        await expect(follow).toHaveAttribute(
            "aria-haspopup", "dialog"
        );

        await expect(follow).toHaveAttribute(
            "title",
            active
                ? "Отслеживаю"
                : future
                    ? "Следить за премьерой"
                    : "Следить за фильмом"
        );

        const current = await subscriptions();

        expect(Object.keys(current))
            .toEqual(active ? [KEY] : []);
    }

    async function setSwitch(name, enabled) {
        const input = settings.locator(
            `input[name="${name}"]`
        );

        await expect(input).toBeEnabled();

        if (await input.isChecked() !== enabled) {
            await input.locator("..").click();
        }

        if (enabled) {
            await expect(input).toBeChecked();
        } else {
            await expect(input).not.toBeChecked();
        }
    }

    async function chooseLead(option,time) {
        const choices=settings.locator(
            'input[name="reminder-option"]'
        );

        if (!future) {
            await expect(choices).toHaveCount(0);

            await expect(settings.locator(
                'input[name="reminder-clock"]'
            )).toBeHidden();

            return null;
        }

        await expect(choices).toHaveCount(3);

        expect(await choices.evaluateAll(inputs=>
            inputs.map(input=>input.value)
        )).toEqual([
            "release-day","previous-day","previous-week"
        ]);

        const input=settings.locator(
            `input[name="reminder-option"][value="${option}"]`
        );

        await input.locator("..").click();
        await expect(input).toBeChecked();

        const clock=settings.locator(
            'input[name="reminder-clock"]'
        );

        await clock.fill(time);
        await clock.dispatchEvent("change");

        return {
            mode:"date-relative",
            daysBefore:{
                "release-day":0,
                "previous-day":1,
                "previous-week":7
            }[option],
            time
        };
    }

    async function openSettings() {
        await follow.click();

        await expect(settings).toHaveCount(1);
        await expect(settings).toBeVisible();

        await expect(settings.locator(
            ".kg-rs-project h2"
        )).toHaveText(expected.title);

        await expect(settings.locator(
            "#kg-rs-title"
        )).toHaveText("Отслеживание релизов");
    }

    async function finishSavedReminder(time, edit=false) {
        const panel=settings.locator(".kg-rs-saved-reminder");

        await expect(panel).toBeVisible();

        await expect(panel).toContainText(
            "Напоминание установлено"
        );

        await expect(panel).toContainText(expected.title);
        await expect(panel).toContainText(time);

        const done=panel.locator("[data-rs-done]");
        const change=panel.locator("[data-rs-change-time]");

        for (const control of [done,change]) {
            await expect(control).toBeVisible();

            const dimensions=await control.evaluate(node=>{
                const rect=node.getBoundingClientRect();

                return {
                    width:rect.width,
                    height:rect.height
                };
            });

            expect(dimensions.width)
                .toBeGreaterThanOrEqual(200);

            expect(dimensions.height)
                .toBeGreaterThanOrEqual(44);
        }

        if (edit) {
            const before=await subscriptions();

            await change.click();

            await expect(settings).toBeVisible();

            await expect(settings.locator(
                'input[name="reminder-clock"]'
            )).toHaveValue(time);

            expect(await subscriptions()).toEqual(before);

            await closeSettings();

            console.log("PASS: Movie confirmation edit restores saved time");
        } else {
            await done.click();
            await expect(settings).toHaveCount(0);
        }

        console.log("PASS: Movie confirmation displays actual reminder time",time);
    }

    async function closeSettings() {
        await settings.locator(
            "[data-rs-close]"
        ).click();

        await expect(settings).toHaveCount(0);
        await expect(dialog).toHaveCount(1);
    }

    async function openRemoval() {
        await follow.click();

        await expect(removal).toBeVisible();

        await expect(removal).toContainText(
            "Перестать следить?"
        );

        await expect(removal).toContainText(
            expected.title
        );
    }

    async function expectSettings(options) {
        const current = (await subscriptions())[KEY];

        expect(current).toBeTruthy();
        expect(current.key).toBe(KEY);
        expect(current.kind).toBe("movie");
        expect(current.id).toBe(ID);
        expect(current.title).toBe(expected.title);

        expect(current.date).toBe(
            expected.release_date
        );

        expect(current.settings).toEqual(options);

        expect(Number.isFinite(
            current.followedAt
        )).toBe(true);

        expect(current.followedAt)
            .toBeGreaterThan(0);

        return current;
    }

    async function expectFormSettings(options) {
        await expect(settings).toBeVisible();

        expect(await releases.isChecked())
            .toBe(options.releases);

        expect(await trailers.isChecked())
            .toBe(options.trailers);

        expect(await calendar.isChecked())
            .toBe(options.includeCalendar);

        if (!future) {
            expect(options.reminder).toBeNull();

            await expect(settings.locator(
                'input[name="reminder-option"]'
            )).toHaveCount(0);

            await expect(settings.locator(
                'input[name="reminder-clock"]'
            )).toBeHidden();

            return;
        }

        const option={
            0:"release-day",
            1:"previous-day",
            7:"previous-week"
        }[options.reminder.daysBefore];

        await expect(settings.locator(
            'input[name="reminder-option"]:checked'
        )).toHaveValue(option);

        await expect(settings.locator(
            'input[name="reminder-clock"]'
        )).toHaveValue(options.reminder.time);
    }

    async function expectIndependent(before, fav) {
        expect(await state()).toEqual(before);
        expect(await favorites()).toEqual(fav);

        await expectWatched(false);

        await expect(favorite).toHaveAttribute(
            "aria-pressed", "true"
        );
    }

    async function expectCalendar(included) {
        const entries = await page.evaluate(() =>
            window.KGReleaseFollow.calendarItems()
                .map(item => item.key)
        );

        expect(entries)
            .toEqual(included ? [KEY] : []);
    }

    try {
        const pageResponse = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(pageResponse.status()).toBe(200);

        await waitReady();

        await page.waitForFunction(() =>
            typeof window.KGReleaseFollow?.calendarItems
                === "function" &&
            typeof window.KGReleaseSettings?.open
                === "function"
        );

        await openCard();

        if (!future) {
            await verifyActionStrip(
                dialog.locator("[data-kg-film-actions]").first(),
                3,
                "released-movie"
            );

            const initialState = await state();
            const initialFavorites = await favorites();

            await expect(dialog).toBeVisible();
            await expect(follow).toHaveCount(0);
            await expect(settings).toHaveCount(0);
            await expectCalendar(false);
            expect(await subscriptions()).toEqual({});

            console.log("PASS: Released movie has no follow button");

            await reloadCard();

            await expect(dialog).toBeVisible();
            await expect(follow).toHaveCount(0);
            await expect(settings).toHaveCount(0);
            await expectCalendar(false);

            expect(await subscriptions()).toEqual({});
            expect(await state()).toEqual(initialState);
            expect(await favorites()).toEqual(initialFavorites);

            await expect(bookmark).toBeVisible();
            await expect(favorite).toBeVisible();
            await expect(watched).toBeVisible();

            console.log("PASS: Released movie remains excluded after reload");
            console.log("PASS: Other movie actions remain available");
            console.log("PASS: No subscription created for released movie");

            expect(errors).toEqual([]);

            console.log("PASS: No JavaScript errors");
            console.log("RESULT: RELEASED_MOVIE_EXCLUDED_PASS");
            return;
        }

        await verifyActionStrip(
            dialog.locator("[data-kg-film-actions]").first(),
            4,
            "future-movie"
        );

        // Establish an independent favorite through
        // the real production button during setup.

        await expect(favorite).toHaveAttribute(
            "aria-pressed", "false"
        );

        await favorite.click();

        await expect(favorite).toHaveAttribute(
            "aria-pressed", "true"
        );

        const initial = await state();
        const protectedFavorites = await favorites();

        expect(protectedFavorites.map(
            item => Number(item.id)
        )).toEqual([ID]);

        expect(numbers(initial.bookmarks))
            .toEqual([ID, OTHER]);

        await expectFollow(false);
        await expectCalendar(false);
        await expectWatched(false);

        pass("Correct initial inactive follow state");

        await openSettings();

        await expect(bookmarkOption).toBeChecked();
        await expect(bookmarkOption).toBeDisabled();

        await expect(settings.locator(".kg-rs-state")).toHaveCount(0);

        expect(await subscriptions()).toEqual({});

        await expect(settings.locator(".kg-rs-leads"))
            .not.toContainText("Выберите время напоминания");

        await expect(settings).not.toContainText(
            "Премьеры и трейлеры этого проекта"
        );

        const typography=await settings.locator(
            ".kg-rs-leads strong"
        ).evaluateAll(nodes=>nodes.map(node=>({
            text:node.textContent,
            size:parseFloat(getComputedStyle(node).fontSize)
        })));

        expect(typography.length).toBe(3);

        for (const item of typography) {
            expect(item.size).toBeGreaterThanOrEqual(15);
        }

        console.log(
            "MOVIE_FOLLOW_TYPOGRAPHY:",
            JSON.stringify(typography)
        );

        const releaseMeta=settings.locator(".kg-rs-meta");

        if (future) {
            await expect(settings.locator(
                "[data-rs-reminders]"
            )).toContainText(
                "Точное время выхода неизвестно"
            );

            await expect(releaseMeta)
                .not.toContainText("Ждём дату");

        } else {
            await expect(releaseMeta)
                .toContainText("1968");

            await expect(settings.locator(
                "[data-rs-reminders]"
            )).toContainText(
                "Премьера уже состоялась"
            );

            await expect(settings)
                .not.toContainText("Ждём дату");
        }

        console.log("RELEASE_LABEL_CONTRACT: PASS");

        pass("Real follow button opens correct settings");

        await setSwitch("releases", true);
        await setSwitch("trailers", false);
        await chooseLead("previous-day","18:45");

        await closeSettings();

        await expectFollow(false);
        await expectIndependent(
            initial, protectedFavorites
        );

        pass("Closing unsaved settings leaves subscription unchanged");

        await openSettings();

        await setSwitch("releases", false);
        await setSwitch("trailers", false);

        await expect(calendar).toBeDisabled();

        const reminderFieldset=settings.locator(
            "fieldset[data-rs-reminders]"
        );

        await expect(reminderFieldset).toHaveCount(1);

        await expect(reminderFieldset)
            .toHaveJSProperty("disabled",true);

        await expect(reminderFieldset)
            .toHaveAttribute("disabled","");

        console.log("FIELDSET_DISABLED: true");

        if (future) {
            await expect(settings.locator(
                'input[name="reminder-option"]'
            )).toHaveCount(3);

            const disabledOptions=settings.locator(
                'input[name="reminder-option"]'
            );

            for (const option of await disabledOptions.all()) {
                await expect(option).toBeDisabled();

                expect(await option.evaluate(
                    element=>element.matches(":disabled")
                )).toBe(true);
            }

            await expect(settings.locator(
                '[data-rs-export]'
            )).toBeDisabled();

            console.log("DISABLED_REMINDER_OPTIONS: 3/3");
        } else {
            await expect(settings.locator(
                'input[name="reminder-option"]'
            )).toHaveCount(0);
        }

        await submit.click();

        await expect(settings).toBeVisible();

        await expect(settings.locator(
            ".kg-rs-error"
        )).toHaveText(
            "Выберите, что отслеживать."
        );

        expect(await subscriptions()).toEqual({});

        pass("Empty notification configuration is rejected");

        await setSwitch("releases", true);
        await setSwitch("trailers", false);
        await setSwitch("calendar", true);

        const firstReminder = await chooseLead(
            "previous-day","18:45"
        );

        const firstOptions = {
            releases: true,
            trailers: false,
            includeCalendar: true,
            lead: firstReminder
                ? firstReminder.daysBefore*1440 : 0,
            reminder:firstReminder
        };

        await submit.click();

        await finishSavedReminder("18:45",true);
        await expect(settings).toHaveCount(0);
        await expectFollow(true);

        pass("Saving settings activates real follow button");

        const first = await expectSettings(
            firstOptions
        );

        await expectCalendar(true);

        expect(first.trailerSince).toBeNull();

        const planned=await page.evaluate(key=>{
            const items=JSON.parse(
                localStorage.getItem("kg.releaseFollows.v1")
            );

            return window.KGReleaseAlerts.plannedEvents(
                [items[key]],Date.now()
            );
        },KEY);

        if (future) {
            expect(planned).toHaveLength(1);
            expect(planned[0].timeContract).toBe(2);
            expect(planned[0].reminder).toEqual(firstReminder);
            expect(planned[0]).not.toHaveProperty("hour");

            const local=await page.evaluate(
                timestamp=>{
                    const date=new Date(timestamp);

                    return {
                        hour:date.getHours(),
                        minute:date.getMinutes()
                    };
                },planned[0].at
            );

            expect(local).toEqual({hour:18,minute:45});

            expect(planned[0].id).toContain(":v2:");

        } else {
            expect(planned).toEqual([]);
        }

        console.log("PLANNED_RELEASE_EVENTS:",
            JSON.stringify(planned));

        pass("Correct movie settings and calendar integration saved");

        await expectIndependent(
            initial, protectedFavorites
        );

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        pass("Following preserves existing bookmarks favorites and history");

        await reloadCard();

        await expectFollow(true);

        const restored = await expectSettings(
            firstOptions
        );

        expect(restored.followedAt)
            .toBe(first.followedAt);

        await expectCalendar(true);

        await expectIndependent(
            initial, protectedFavorites
        );

        pass("Subscription and settings survive reload");

        await openSettings();
        await expect(removal).toHaveCount(0);
        await closeSettings();

        await expectFollow(true);

        expect((await expectSettings(
            firstOptions
        )).followedAt).toBe(first.followedAt);

        pass("Closing active settings preserves subscription");

        await openSettings();
        await expect(removal).toHaveCount(0);
        await expect(settings).toBeVisible();

        await expect(settings.locator(
            ".kg-rs-project h2"
        )).toHaveText(expected.title);

        await expectFormSettings(firstOptions);

        await expect(settings.locator(".kg-rs-state")).toHaveCount(0);

        pass("Active bell opens settings directly");

        await setSwitch("calendar", false);

        const editedReminder = await chooseLead(
            "previous-week","20:35"
        );

        if (future) {
            expect(editedReminder).not.toEqual(firstReminder);
        } else {
            expect(editedReminder).toBeNull();
            expect(firstReminder).toBeNull();
        }

        const editedOptions = {
            ...firstOptions,
            includeCalendar: false,
            lead: editedReminder
                ? editedReminder.daysBefore*1440 : 0,
            reminder:editedReminder
        };

        await submit.click();

        await finishSavedReminder("20:35",false);
        await expect(settings).toHaveCount(0);
        await expectFollow(true);

        const edited = await expectSettings(
            editedOptions
        );

        expect(edited.followedAt)
            .toBe(first.followedAt);

        await expectCalendar(false);

        const updatedEvents=await page.evaluate(key=>{
            const items=JSON.parse(
                localStorage.getItem("kg.releaseFollows.v1")
            );

            return window.KGReleaseAlerts.plannedEvents(
                [items[key]],Date.now()
            );
        },KEY);

        if (future) {
            expect(updatedEvents).toHaveLength(1);
            expect(updatedEvents[0].reminder)
                .toEqual(editedReminder);

            expect(updatedEvents[0].id)
                .not.toBe(planned[0].id);

            const local=await page.evaluate(
                timestamp=>{
                    const date=new Date(timestamp);

                    return {
                        hour:date.getHours(),
                        minute:date.getMinutes()
                    };
                },updatedEvents[0].at
            );

            expect(local).toEqual({hour:20,minute:35});

        } else {
            expect(updatedEvents).toEqual([]);
        }

        pass("Editing settings preserves subscription identity");

        await reloadCard();

        await expectFollow(true);

        expect((await expectSettings(
            editedOptions
        )).followedAt).toBe(first.followedAt);

        await expectCalendar(false);

        await expectIndependent(
            initial, protectedFavorites
        );

        pass("Edited settings survive reload independently");

        await openSettings();

        await settings.locator(
            "[data-rs-remove]"
        ).click();

        await expect(settings).toHaveCount(0);
        await expect(removal).toHaveCount(0);
        await expectFollow(false);
        await expectCalendar(false);

        expect(await subscriptions()).toEqual({});

        expect(await page.evaluate(()=>
            window.KGReleaseAlerts.plannedEvents(
                Object.values(JSON.parse(
                    localStorage.getItem("kg.releaseFollows.v1")
                    || "{}"
                )),
                Date.now()
            )
        )).toEqual([]);

        await expectIndependent(
            initial, protectedFavorites
        );

        pass("Explicit settings removal affects only release subscription");

        await reloadCard();

        await expectFollow(false);
        await expectCalendar(false);

        await expectIndependent(
            initial, protectedFavorites
        );

        pass("Removed subscription remains removed after reload");

        // Explicit bookmark integration.
        // Remove the existing bookmark using its
        // real button before testing the opt-in.

        await bookmark.click();

        await expect(removal).toBeVisible();

        await removal.locator(
            "[data-removal-confirm]"
        ).click();

        await expect(removal).toHaveCount(0);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        await expect.poll(async () =>
            numbers((await state()).bookmarks)
        ).toEqual([OTHER]);

        await openSettings();

        await expect(bookmarkOption).toBeEnabled();
        await expect(bookmarkOption).not.toBeChecked();

        await setSwitch("releases", true);
        await setSwitch("trailers", false);
        await setSwitch("calendar", true);
        await setSwitch("bookmark", true);
        await chooseLead("release-day","19:10");

        await submit.click();

        await finishSavedReminder("19:10",false);
        await expect(settings).toHaveCount(0);
        await expectFollow(true);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        const integrated = await state();

        expect(numbers(integrated.bookmarks))
            .toEqual([ID, OTHER]);

        expect(Number(
            integrated.details[ID].id
        )).toBe(ID);

        expect(integrated.details[ID].title)
            .toBe(expected.title);

        await expectUnrelatedPreserved(initial);

        pass("Explicit follow bookmark option saves selected movie");

        // The new subscription offers an undo action.
        // Undo removes the subscription, not the
        // separately requested bookmark.

        const undo = page.locator(
            ".kg-release-toast"
        ).getByRole("button", {
            name: "Отменить", exact: true
        });

        await expect(undo).toBeVisible();

        await undo.click();

        await expectFollow(false);
        await expectCalendar(false);

        expect(await state()).toEqual(integrated);

        pass("Undo removes subscription but preserves explicit bookmark");

        await reloadCard();

        await expectFollow(false);
        await expectCalendar(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        await expectIndependent(
            integrated, protectedFavorites
        );

        const final = await state();

        for (const key of [
            "watched", "seen", "visited",
            "lastCC", "diary"
        ]) {
            expect(final[key]).toEqual(initial[key]);
        }

        console.log(
            "RELEASE_FOLLOW_EVIDENCE:",
            JSON.stringify({
                target: ID,
                subscriptionKey: KEY,
                firstSettings: firstOptions,
                editedSettings: editedOptions,
                originalFollowedAt: first.followedAt,
                editedFollowedAt: edited.followedAt,
                initialBookmarks:
                    numbers(initial.bookmarks),
                finalBookmarks:
                    numbers(final.bookmarks),
                finalWatched: ids(final.watched),
                finalSubscriptions:
                    await subscriptions(),
                favoritesPreserved:
                    JSON.stringify(await favorites()) ===
                    JSON.stringify(protectedFavorites),
                diaryPreserved:
                    JSON.stringify(final.diary) ===
                    JSON.stringify(initial.diary)
            })
        );

        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);

        pass("Final independent states persist after reload");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(18);

        console.log(
            "MOVIE_CARD_RELEASE_FOLLOW_CHECKS: " +
            checks
        );

        console.log(
            "RESULT: MOVIE_CARD_RELEASE_FOLLOW_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
}
