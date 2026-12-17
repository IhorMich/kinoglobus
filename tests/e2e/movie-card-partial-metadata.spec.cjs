"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card partial metadata resilience",
async ({page, context}) => {

    test.setTimeout(120000);

    const ID = 991512;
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


    const REFERENCE_ID = 910001;

    let partialMode = false;

    const requests = [];
    const deliveredResponses = [];
    const failedNetworkRequests = [];

    page.on("requestfailed", request => {
        const url = new URL(request.url());

        if (
            url.hostname === "api.themoviedb.org" &&
            url.pathname === `/3/movie/${ID}`
        ) {
            failedNetworkRequests.push({
                id: ID,
                method: request.method(),
                error: request.failure()?.errorText || ""
            });
        }
    });

    const baseMock = createCatalogHttpMock();

    const mock = {
        ...baseMock,

        async dispatch(request) {
            const url = new URL(request.url);

            const path = `/3/movie/${ID}`;

            if (
                url.pathname !== path &&
                !url.pathname.startsWith(path + "/")
            ) {
                return baseMock.dispatch(request);
            }

            const isDetails = url.pathname === path;

            if (isDetails && partialMode) {
                requests.push({
                    phase: "partial",
                    status: 200,
                    id: ID
                });

                return {
                    status: 200,
                    headers: {
                        "content-type": "application/json"
                    },
                    body: JSON.stringify({
                        id: ID,
                        adult: false,
                        title: "Итальянский фронтир",
                        original_title: "Italian Frontier",
                        original_language: "it",
                        runtime: 110,
                        vote_average: 8.2,
                        vote_count: 1200
                    })
                };
            }

            url.pathname = url.pathname.replace(
                path,
                `/3/movie/${REFERENCE_ID}`
            );

            const response = await baseMock.dispatch({
                ...request,
                url: url.href
            });

            if (!isDetails || response.status !== 200) {
                return response;
            }

            const body =
                typeof response.body === "string"
                    ? JSON.parse(response.body)
                    : response.body;

            if (Number(body.id) !== REFERENCE_ID) {
                throw new Error(
                    "Incorrect reference movie"
                );
            }

            const headers = {...response.headers};

            for (const key of Object.keys(headers)) {
                if (key.toLowerCase() === "content-length") {
                    delete headers[key];
                }
            }

            requests.push({
                phase: "available",
                status: 200,
                id: ID
            });

            return {
                ...response,
                headers,
                body: typeof response.body === "string"
                    ? JSON.stringify({...body,id:ID})
                    : {...body,id:ID}
            };
        }
    };

    page.on("response", response => {
        const url = new URL(response.url());

        if (
            url.hostname === "api.themoviedb.org" &&
            url.pathname === `/3/movie/${ID}`
        ) {
            deliveredResponses.push(
                response.status()
            );
        }
    });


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

    await page.addInitScript(
        ({origin, film, other}) => {

        if (location.origin !== origin) return;

        if (localStorage.getItem(
            "ft0501731Initialized"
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
            "ft0501731Initialized", "1"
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
        ).toHaveCount(0, {timeout: 15000});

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

    async function reloadCard() {
        await page.reload({
            waitUntil: "domcontentloaded"
        });

        await waitReady();
        await openCard();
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



    const PRELIMINARY_TEXT =
        "Доступное исходное описание фильма.";

    const preliminary = {
        ...film,
        title: "Предварительное название FT05 Partial",
        overview: PRELIMINARY_TEXT,
        release_date: "1968-05-10",
        year: 1968,
        runtime: 60,
        vote_average: 4.1,
        vote_count: 21
    };

    const missingFields = [
        "overview","credits","genres",
        "release_date","release_dates",
        "poster_path","backdrop_path",
        "images","translations",
        "production_countries",
        "production_companies",
        "budget","revenue","tagline"
    ];

    const emptyArrays = [
        "cast","castFull","castAll",
        "dirs","producers","writers",
        "genres","companies","countries"
    ];

    const description = card.locator(
        "[data-kg-film-description] p"
    );

    const favorite = card.locator(
        `[data-kg-favorite="${ID}"]`
    );

    const model = () => card.evaluate(element => {
        const m = window.KGFilmCard.modelFor(element);
        return {
            id:Number(m.id),
            title:m.title,
            originalTitle:m.originalTitle,
            overview:m.overview,
            release_date:m.release_date,
            poster_path:m.poster_path,
            country:m._cc,
            runtime:m.runtime,
            average:m.average,
            votes:m.votes,
            budget:m.budget,
            revenue:m.revenue,
            cast:m.cast,
            castFull:m.castFull,
            castAll:m.castAll,
            dirs:m.dirs,
            producers:m.producers,
            writers:m.writers,
            genres:m.genres,
            companies:m.companies,
            countries:m.countries,
            cert:m.cert,
            loaded:m._detailsLoaded,
            trailerStatus:m._trailerStatus
        };
    });

    async function openMovie(item) {
        await expect(dialog).toHaveCount(0);
        await page.evaluate(movie => {
            void window.KGFilmCard.openDialog(movie);
        },item);
        await expect(dialog).toHaveCount(1);
        await expect(card).toBeVisible();
        expect((await model()).id).toBe(ID);
    }

    async function closeMovie() {
        const back=dialog.locator("[data-kg-film-back]");
        await expect(back).toHaveCount(1);
        await expect(back).toBeEnabled();
        await back.scrollIntoViewIfNeeded();
        await back.click();
        await expect(dialog).toHaveCount(0);
    }

    async function settled() {
        await expect.poll(async () => {
            const m=await model();
            return m.loaded===true &&
                ["ready","missing"].includes(m.trailerStatus);
        },{timeout:15000}).toBe(true);
    }

    async function verifyControls() {
        for(const button of [watched,bookmark,favorite]){
            await expect(button).toBeVisible();
            await expect(button).toBeEnabled();
        }
        await expectWatched(false);
        await expect(bookmark).toHaveAttribute(
            "aria-pressed","true"
        );
        await expect(favorite).toHaveAttribute(
            "aria-pressed","false"
        );
    }

    try {
        const response=await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);
        await waitReady();

        const initial=await state();
        const initialFavorites=await page.evaluate(
            ()=>window.KGFavorites.list()
        );

        expect(preliminary.poster_path).toBeTruthy();

        await page.evaluate(()=>{
            window.__ft0501731Document="original";
        });

        requests.length=0;
        partialMode=true;

        const pending=page.waitForResponse(response=>{
            const url=new URL(response.url());
            return url.hostname==="api.themoviedb.org" &&
                url.pathname===`/3/movie/${ID}`;
        });

        await openMovie(preliminary);

        const partial=await pending;
        expect(partial.status()).toBe(200);

        const actualBody=await partial.json();

        expect(actualBody.id).toBe(ID);

        for(const field of missingFields){
            expect(Object.hasOwn(actualBody,field)).toBe(false);
        }

        expect(deliveredResponses).toEqual([200]);
        expect(failedNetworkRequests).toEqual([]);

        pass("Actual HTTP 200 omits fourteen metadata fields");

        await settled();

        const current=await model();

        expect(current.id).toBe(ID);
        expect(current.loaded).toBe(true);
        expect(current.title).toBe(expected.title);
        expect(current.originalTitle).toBe(expected.original_title);

        await expect(card.locator("[data-kg-film-title]"))
            .toHaveText(expected.title);

        pass("Partial response hydrates correct movie identity");

        expect(current.runtime).toBe(110);
        expect(current.average).toBe(8.2);
        expect(current.votes).toBe(1200);

        await expect(card.locator('[data-film-part="summary"]'))
            .toContainText("110 мин");

        pass("Available runtime rating and votes are exact");

        expect(current.overview).toBe(PRELIMINARY_TEXT);
        await expect(description).toHaveText(PRELIMINARY_TEXT);
        await expect(description).toBeVisible();

        pass("Missing API overview preserves source description");

        expect(current.release_date).toBe(preliminary.release_date);
        expect(current.poster_path).toBe(preliminary.poster_path);
        expect(current.country).toBe("IT");

        await expect(card.locator(".kg-film-detail-poster"))
            .toBeVisible();

        pass("Source date poster and country references preserved");

        for(const field of emptyArrays){
            expect(current[field]).toEqual([]);
        }

        expect(current.cert).toBe("");

        await expect(card.getByText(
            "Сведения об актёрах недоступны.",
            {exact:true}
        )).toBeVisible();

        await expect(card.locator(
            '[data-film-part="cast"] [data-kg-person-id]'
        )).toHaveCount(0);

        pass("Missing credits and genres normalize safely");

        expect(current.budget).toBe(0);
        expect(current.revenue).toBe(0);

        const facts=card.locator('[data-film-part="facts"]');

        await expect(facts).toBeVisible();
        await expect(facts).toContainText("Бюджет");
        await expect(facts).toContainText("Мировые сборы");

        expect(await facts.getByText(
            "Нет данных",{exact:true}
        ).count()).toBeGreaterThanOrEqual(2);

        expect(await card.innerText()).not.toMatch(
            /\b(?:undefined|NaN)\b|\[object Object\]/
        );

        pass("Missing financial metadata uses safe visible fallbacks");

        await verifyControls();
        expect(await state()).toEqual(initial);

        const firstNode=await card.elementHandle();

        await closeMovie();
        await expect.poll(() => firstNode.evaluate(el=>el.isConnected))
            .toBe(false);

        pass("Partial card keeps user controls and closes normally");

        await openMovie({...preliminary,overview:""});
        await settled();

        const second=await model();

        expect(second.id).toBe(ID);
        expect(second.loaded).toBe(true);
        expect(second.overview).toBe("Описание пока недоступно.");

        await expect(description)
            .toHaveText("Описание пока недоступно.");

        await expect(description).toBeVisible();

        await expect(card.getByText(
            "Не удалось загрузить описание.",
            {exact:true}
        )).toHaveCount(0);

        await verifyControls();

        pass("Absent description uses content fallback not HTTP error");

        await closeMovie();

        expect(await state()).toEqual(initial);
        await expectUnrelatedPreserved(initial);

        expect(await page.evaluate(
            ()=>window.KGFavorites.list()
        )).toEqual(initialFavorites);

        expect(failedNetworkRequests).toEqual([]);
        expect(requests.length).toBeGreaterThanOrEqual(1);

        expect(requests.every(item=>
            item.id===ID &&
            item.phase==="partial" &&
            item.status===200
        )).toBe(true);

        const sameDocument=await page.evaluate(
            ()=>window.__ft0501731Document==="original"
        );

        expect(sameDocument).toBe(true);
        expect(errors).toEqual([]);

        console.log("PARTIAL_METADATA_EVIDENCE:",JSON.stringify({
            target:ID,
            actualBody,
            missingFields,
            requests,
            deliveredResponses,
            failedNetworkRequests,
            sourcePoster:preliminary.poster_path,
            firstModel:current,
            secondModel:second,
            sameDocument,
            userStatePreserved:
                JSON.stringify(await state())===JSON.stringify(initial),
            finalOpenDialogs:await dialog.count()
        }));

        pass("Partial metadata preserves independent data and document");

        expect(checks).toBe(10);

        console.log("MOVIE_CARD_PARTIAL_METADATA_CHECKS: "+checks);
        console.log("RESULT: MOVIE_CARD_PARTIAL_METADATA_PASS");

    } finally {
        console.log("PAGE_ERRORS:",JSON.stringify(errors));
    }
});
