"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card auxiliary API recovery",
async ({page, context}) => {

    test.setTimeout(120000);

    const ID = 991514;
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

    let auxiliaryFailure = false;
    let secondAttempt = false;
    const auxiliaryResponses = [];

    page.on("response",response=>{
        const url=new URL(response.url());
        const path=`/3/movie/${ID}/`;

        if(url.hostname==="api.themoviedb.org" &&
            url.pathname.startsWith(path)){
            auxiliaryResponses.push({
                endpoint:url.pathname.slice(path.length),
                status:response.status(),
                attempt:secondAttempt?2:1
            });
        }
    });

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


            const endpoint=url.pathname.slice(path.length+1);


            if(auxiliaryFailure && !isDetails && secondAttempt){
                let body=null;

                if(endpoint==="recommendations"){
                    body={results:[]};
                }

                if(endpoint==="similar"){
                    body={results:[{
                        ...expected,
                        id:REFERENCE_ID,
                        adult:false,
                        genre_ids:[37]
                    }]};
                }

                if(endpoint==="watch/providers"){
                    const regions={};

                    for(const x of "ABCDEFGHIJKLMNOPQRSTUVWXYZ"){
                        for(const y of "ABCDEFGHIJKLMNOPQRSTUVWXYZ"){
                            regions[x+y]={
                                link:"https://www.themoviedb.org/movie/910001/watch",
                                flatrate:[{
                                    provider_id:8,
                                    provider_name:"Netflix",
                                    logo_path:null
                                }]
                            };
                        }
                    }

                    body={id:ID,results:regions};
                }

                if(body){
                    return {
                        status:200,
                        headers:{"content-type":"application/json"},
                        body:JSON.stringify(body)
                    };
                }
            }

            if(auxiliaryFailure && !isDetails && !secondAttempt){

                const status={
                    videos:503,
                    recommendations:secondAttempt?200:502,
                    similar:503,
                    "watch/providers":503
                }[endpoint];

                if(status){
                    return {
                        status,
                        headers:{"content-type":"application/json"},
                        body:JSON.stringify(status===200
                            ? {results:[]}
                            : {success:false,status_message:"Controlled failure"})
                    };
                }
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
            "ft0501751Initialized"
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
            "ft0501751Initialized", "1"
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




    const trailer=card.locator("[data-kg-film-trailer]");
    const related=card.locator("[data-kg-related-list]");
    const providers=card.locator('[data-film-part="providers"]');

    async function openMovie(){
        await expect(dialog).toHaveCount(0);
        await page.evaluate(item=>{
            void window.KGFilmCard.openDialog(item);
        },film);

        await expect(card).toBeVisible();

        await expect.poll(()=>card.evaluate(el=>
            window.KGFilmCard.modelFor(el)._detailsLoaded
        )).toBe(true);
    }

    async function closeMovie(){
        const back=dialog.locator("[data-kg-film-back]");
        await back.scrollIntoViewIfNeeded();
        await back.click();
        await expect(dialog).toHaveCount(0);
    }

    async function responseSeen(endpoint,status,attempt){
        await expect.poll(()=>auxiliaryResponses.some(
            r=>r.endpoint===endpoint &&
                r.status===status &&
                r.attempt===attempt
        ),{timeout:15000}).toBe(true);
    }

    async function verifyMetadata(){
        await expect(card.locator("[data-kg-film-title]"))
            .toHaveText(expected.title);

        await expect(card.locator("[data-kg-film-description] p"))
            .toHaveText(expected.overview);

        const model=await card.evaluate(el=>{
            const m=window.KGFilmCard.modelFor(el);
            return {
                id:Number(m.id),
                release:m.release_date,
                runtime:m.runtime,
                average:m.average,
                votes:m.votes
            };
        });

        expect(model).toEqual({
            id:ID,
            release:expected.release_date,
            runtime:expected.runtime,
            average:expected.vote_average,
            votes:expected.vote_count
        });

        return model;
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

        await page.evaluate(()=>{
            window.__ft0501751Document="original";
        });

        requests.length=0;
        auxiliaryFailure=true;

        await openMovie();

        expect(deliveredResponses).toEqual([200]);
        const metadata=await verifyMetadata();

        console.log("SETUP: Core metadata loads successfully despite auxiliary API outage");

        await responseSeen("videos",503,1);

        await expect.poll(()=>card.evaluate(el=>
            window.KGFilmCard.modelFor(el)._trailerStatus
        )).toBe("missing");

        await expect(trailer.getByText(
            "Трейлер не найден",{exact:true}
        )).toBeVisible();

        await expect(trailer.locator("iframe")).toHaveCount(0);

        await expect(trailer.locator(
            '[data-trailer-action="play"]'
        )).toHaveCount(0);

        console.log("SETUP: Video API failure settles trailer without broken player");

        await responseSeen("recommendations",502,1);

        await expect(related).toHaveText(
            "Не удалось загрузить похожие фильмы."
        );

        console.log("SETUP: Recommendation API failure displays explicit fallback");

        await providers.scrollIntoViewIfNeeded().catch(()=>{});
        await responseSeen("watch/providers",503,1);

        await expect(providers).toBeHidden();

        await expect(providers.locator(
            ".kgw-service:visible"
        )).toHaveCount(0);

        console.log("SETUP: Provider API failure leaves no false availability links");

        expect(await verifyMetadata()).toEqual(metadata);

        console.log("SETUP: Auxiliary failures preserve exact hydrated movie metadata");

        for(const button of [
            watched,
            bookmark,
            card.locator(`[data-kg-favorite="${ID}"]`)
        ]){
            await expect(button).toBeVisible();
            await expect(button).toBeEnabled();
        }

        await expectWatched(false);
        await expect(bookmark).toHaveAttribute("aria-pressed","true");

        expect(await state()).toEqual(initial);

        console.log("SETUP: User controls remain available during auxiliary failures");

        const oldNode=await card.elementHandle();

        await closeMovie();

        await expect.poll(() => oldNode.evaluate(el=>el.isConnected))
            .toBe(false);

        console.log("SETUP: Failed auxiliary sections do not prevent normal card closing");


        secondAttempt=true;

        await openMovie();

        await responseSeen("recommendations",200,2);
        await responseSeen("similar",200,2);

        await expect(related.locator(
            '[data-kg-related-open="910001"]'
        )).toBeVisible();

        await expect(related.getByText(
            "Не удалось загрузить похожие фильмы.",
            {exact:true}
        )).toHaveCount(0);

        pass("Recovered recommendations and similar API restore related movie");

        await responseSeen("watch/providers",200,2);

        await expect(providers).toBeVisible();

        await expect(providers.locator(
            '.kgw-service[title="Netflix"]'
        )).toBeVisible();

        pass("Recovered provider API restores available service");

        expect(await verifyMetadata()).toEqual(metadata);
        expect(deliveredResponses).toEqual([200]);

        pass("Successful core metadata cache survives auxiliary recovery");

        await expect.poll(()=>card.evaluate(el=>
            window.KGFilmCard.modelFor(el)._trailerStatus
        )).toMatch(/^(ready|missing)$/);

        const video=await card.evaluate(el=>{
            const m=window.KGFilmCard.modelFor(el);

            return {
                status:m._trailerStatus,
                key:m._trailer?.key || null
            };
        });

        const playVisible=await trailer.locator(
            '[data-trailer-action="play"]'
        ).isVisible();

        const stageKey=await trailer.getAttribute(
            "data-video-key"
        );

        await expectWatched(false);
        await expect(bookmark).toHaveAttribute(
            "aria-pressed","true"
        );

        await closeMovie();

        expect(await state()).toEqual(initial);
        await expectUnrelatedPreserved(initial);

        expect(await page.evaluate(
            ()=>window.KGFavorites.list()
        )).toEqual(initialFavorites);

        expect(errors).toEqual([]);

        const sameDocument=await page.evaluate(
            ()=>window.__ft0501751Document==="original"
        );

        expect(sameDocument).toBe(true);

        pass("Auxiliary recovery preserves user state and original document");

        const retryVideo=auxiliaryResponses.filter(
            r=>r.endpoint==="videos" && r.attempt===2
        );

        console.log("AUXILIARY_RECOVERY_EVIDENCE:",JSON.stringify({
            target:ID,
            metadata,
            auxiliaryResponses,
            deliveredResponses,
            retryVideo,
            video,
            playVisible,
            stageKey,
            sameDocument,
            userStatePreserved:
                JSON.stringify(await state())===JSON.stringify(initial),
            finalOpenDialogs:await dialog.count()
        }));

        expect(retryVideo.some(
            r=>r.status===200
        ),"Trailer API must retry after transient outage").toBe(true);

        pass("Trailer API retries after transient failure and receives HTTP 200");

        expect(video.status).toBe("ready");
        expect(video.key).toBeTruthy();
        expect(stageKey).toBe(video.key);
        expect(playVisible).toBe(true);

        pass("Recovered trailer becomes ready with correct visible play control");

        expect(checks).toBe(6);

        console.log("MOVIE_CARD_AUXILIARY_RECOVERY_CHECKS: "+checks);
        console.log("RESULT: MOVIE_CARD_AUXILIARY_RECOVERY_PASS");

    } finally {
        console.log("PAGE_ERRORS:",JSON.stringify(errors));
    }
});
