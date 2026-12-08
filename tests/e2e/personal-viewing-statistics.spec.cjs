"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

const FIXED_NOW = "2026-06-17T12:00:00+02:00";

const stats = page =>
    page.locator("#kg-viewing-statistics[open]");

function pass(text) {
    console.log("PASS: " + text);
}

async function setup(page, context, initial = {}) {
    test.setTimeout(120000);

    const errors = [];

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    await page.clock.setFixedTime(new Date(FIXED_NOW));

    await installHttpMock(context, {
        mock: createCatalogHttpMock()
    });

    await page.addInitScript(
        ({origin, initial}) => {
            if (location.origin !== origin) return;

            if (localStorage.getItem("ft0612Initialized")) {
                return;
            }

            const records = {
                tmdbKey: "moven-test-key",
                watched: [],
                seen: [],
                visited: {},
                kgCinemaDiaryNotes: {},
                kgCinemaDiaryDrafts: {},
                ...initial
            };

            for (const [key,value] of
                Object.entries(records)) {
                localStorage.setItem(
                    key, JSON.stringify(value)
                );
            }

            localStorage.setItem(
                "ft0612Initialized", "1"
            );
        },
        {origin:LOCAL_ORIGIN, initial}
    );

    await ready(page);

    return errors;
}

async function ready(page, reload = false) {
    const response = reload
        ? await page.reload({
            waitUntil:"domcontentloaded"
        })
        : await page.goto("/", {
            waitUntil:"domcontentloaded"
        });

    expect(response.status()).toBe(200);

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, {timeout:15000});

    await page.waitForFunction(() =>
        typeof window.KGViewingStatistics?.open
            === "function" &&
        typeof window.KGViewingHistory?.open
            === "function"
    );
}

async function openControlled(page, rows) {
    await page.evaluate(rows => {
        window.__ft0612Rows = rows.map(row => ({
            ...row,
            date:row.date
                ? new Date(row.date+"T12:00:00")
                : null
        }));

        window.KGViewingStatistics.open({
            readRows:() => window.__ft0612Rows,
            showNotes:() => {}
        });
    }, rows);

    await expect(stats(page)).toBeVisible();

    await expect(
        stats(page).locator("#kg-vs-title")
    ).toHaveText("Статистика просмотров");
}

async function expectMetrics(page, values) {
    const metrics = stats(page).locator(
        ".kg-vs-metrics > div > strong"
    );

    await expect(metrics).toHaveCount(4);
    await expect(metrics).toHaveText(values);
}

async function choosePeriod(page, key) {
    const buttons = stats(page).locator(
        "[data-vs-period]"
    );

    const target = stats(page).locator(
        `[data-vs-period="${key}"]`
    );

    await expect(buttons).toHaveCount(4);

    await target.click();

    await expect(target).toHaveAttribute(
        "aria-pressed","true"
    );

    await expect(
        stats(page).locator(
            '[data-vs-period][aria-pressed="true"]'
        )
    ).toHaveCount(1);

    await expect(target).toBeFocused();
}

async function finish(errors) {
    console.log("PAGE_ERRORS:",JSON.stringify(errors));
    expect(errors).toEqual([]);
}

function fixture(
    id, kind, date, runtime, rating, time = ""
) {
    return {
        kind,
        date,
        runtime,
        episode:kind==="episode" ? {} : null,
        film:{
            id,
            title:"Statistics fixture "+id,
            genres:[],
            genre_ids:[],
            runtime
        },
        note:{
            rating,
            time,
            timeKnown:!!time
        }
    };
}

test("FT-06.12 Empty personal statistics has no fabricated metrics",
async ({page,context}) => {
    const errors = await setup(page,context);

    await openControlled(page,[]);

    await expectMetrics(page,[
        "—","0","—","—"
    ]);

    pass("Empty history shows zero records and unknown metrics");

    await expect(stats(page)).toContainText(
        "Пока нет просмотров с датой."
    );

    await expect(stats(page)).toContainText(
        "В записях пока нет жанров."
    );

    await expect(stats(page)).toContainText(
        "Пока нет личных оценок."
    );

    await expect(
        stats(page).locator(".kg-vs-bars")
    ).toHaveCount(0);

    pass("Empty activity genre and rating sections contain no fabricated charts");

    for (const key of ["week","month","year","all"]) {
        await choosePeriod(page,key);

        await expectMetrics(page,[
            "—","0","—","—"
        ]);
    }

    pass("All four periods preserve the empty state and selection");

    await expect(
        stats(page).locator("[data-vs-share]")
    ).toBeHidden();

    await expect(
        stats(page).locator("[data-vs-people]")
    ).toBeHidden();

    pass("Intentionally hidden controls remain hidden");

    await stats(page).locator(
        ".kg-vh-header [data-vs-close]"
    ).click();

    await expect(stats(page)).toHaveCount(0);

    pass("Back closes the statistics dialog");

    await finish(errors);
});

test("FT-06.12 Statistics computes exact periods ratings activity and record counts",
async ({page,context}) => {
    const errors = await setup(page,context);

    const rows = [
        fixture(1,"film","2026-06-17",120,5,"20:30"),
        fixture(2,"episode","2026-06-16",45,3.5,"20:15"),
        fixture(3,"episode","2026-06-15",30,0),
        fixture(4,"film","2026-06-11",90,4,"21:00"),
        fixture(5,"film","2026-06-10",60,2),
        fixture(6,"series","2026-06-01",0,0),
        fixture(7,"film","2026-05-31",120,3),
        fixture(8,"film","2025-12-31",60,4.5),
        fixture(9,"film",null,30,0)
    ];

    await openControlled(page,rows);

    await expectMetrics(page,[
        "9,3 ч","9","7,3","Дней подряд: 3"
    ]);

    await expect(
        stats(page).locator(".kg-vs-metrics > div").nth(1)
    ).toContainText(
        "Фильмы: 6 · Эпизоды: 2 · Сериалы: 1"
    );

    pass("All-time totals match nine independent fixture records");

    await choosePeriod(page,"week");

    await expectMetrics(page,[
        "4,8 ч","4","8,3","Дней подряд: 3"
    ]);

    await expect(
        stats(page).locator(".kg-vs-metrics > div").nth(0)
    ).toContainText("+375% к прошлому периоду");

    await expect(
        stats(page).locator(".kg-vs-metrics > div").nth(1)
    ).toContainText("Фильмы: 2 · Эпизоды: 2");

    await expect(
        stats(page).locator(".kg-vs-metrics > div").nth(2)
    ).toContainText("Личные оценки: 3");

    pass("Seven-day boundaries exclude the previous period and compare exact runtime");

    await expect(
        stats(page).locator(
            "[data-vs-sections] .kg-vs-bars li small"
        )
    ).toHaveText([
        "30 мин",
        "45 мин",
        "2 ч",
        "1,5 ч",
        "0 мин",
        "0 мин",
        "0 мин"
    ]);

    pass("Weekday chart distributes runtime across the correct seven days");

    await expect(
        stats(page).locator(".kg-vs-insight strong")
    ).toHaveText("20:00–21:00");

    await expect(
        stats(page).locator(".kg-vs-insight b")
    ).toHaveText("67%");

    pass("Peak viewing completion hour uses only known viewing times");

    await expect(
        stats(page).locator(
            "[data-vs-ratings] .kg-vs-bars li small"
        )
    ).toHaveText([
        "0","0","0","0","0",
        "0","1","1","0","1"
    ]);

    pass("Five-star personal ratings map to exact ten-point histogram buckets");

    await choosePeriod(page,"month");

    await expectMetrics(page,[
        "5,8 ч","6","7,3","Дней подряд: 3"
    ]);

    await expect(
        stats(page).locator(".kg-vs-metrics > div").nth(0)
    ).toContainText("+188% к прошлому периоду");

    await expect(
        stats(page).locator(".kg-vs-metrics > div").nth(1)
    ).toContainText(
        "Фильмы: 3 · Эпизоды: 2 · Сериалы: 1"
    );

    pass("Month includes earlier current-month records but excludes May");

    await choosePeriod(page,"year");

    await expectMetrics(page,[
        "7,8 ч","7","7","Дней подряд: 3"
    ]);

    await expect(
        stats(page).locator(".kg-vs-metrics > div").nth(0)
    ).toContainText("+675% к прошлому периоду");

    pass("Year excludes previous-year and unknown-date records");

    await choosePeriod(page,"all");

    await expectMetrics(page,[
        "9,3 ч","9","7,3","Дней подряд: 3"
    ]);

    pass("All-time restores undated records without affecting dated streaks");

    await choosePeriod(page,"week");

    await page.evaluate(() => {
        window.__ft0612Rows.push({
            kind:"film",
            date:new Date("2026-06-17T12:00:00"),
            runtime:60,
            film:{
                id:10,
                title:"New viewing",
                genres:[],
                genre_ids:[]
            },
            note:{rating:5}
        });

        document.dispatchEvent(
            new CustomEvent("kg:watched-change")
        );
    });

    await expectMetrics(page,[
        "5,8 ч","5","8,8","Дней подряд: 3"
    ]);

    await expect(
        stats(page).locator('[data-vs-period="week"]')
    ).toHaveAttribute("aria-pressed","true");

    pass("An open statistics dialog updates after a viewing change without resetting the period");

    await page.evaluate(() => {
        window.__ft0612Rows.pop();

        document.dispatchEvent(
            new CustomEvent("kg:diary-note-change")
        );
    });

    await expectMetrics(page,[
        "4,8 ч","4","8,3","Дней подряд: 3"
    ]);

    pass("A subsequent data change restores exact original statistics");

    await finish(errors);
});

test("FT-06.12 Real viewing history feeds statistics and preserves data on return and reload",
async ({page,context}) => {
    const ID = 910001;

    const film = {
        id:ID,
        title:"Итальянский фронтир",
        original_title:"Italian Frontier",
        adult:false,
        runtime:120,
        year:1968,
        release_date:"1968-05-10",
        genre_ids:[37],
        genres:[{id:37,name:"вестерн"}],
        cc:"IT",
        _cc:"IT",
        countries:["IT"],
        watchedAt:"2026-06-17T10:00:00.000Z",
        watchDate:"2026-06-17",
        watchDateUnknown:false,
        watchTime:"12:00",
        watchTimeKnown:true
    };

    const errors = await setup(page,context,{
        watched:[film],
        seen:[ID],
        visited:{IT:1},
        kgCinemaDiaryNotes:{
            [ID]:{
                date:"2026-06-17",
                dateUnknown:false,
                time:"12:00",
                timeKnown:true,
                rating:4.5,
                text:"Statistics integration fixture",
                diary:true,
                film
            }
        }
    });

    const history = page.locator(
        "#kg-viewing-history[open]"
    );

    const readStorage = () => page.evaluate(() => ({
        watched:localStorage.getItem("watched"),
        seen:localStorage.getItem("seen"),
        notes:localStorage.getItem("kgCinemaDiaryNotes"),
        rewatches:localStorage.getItem("kgFilmRewatches.v1")
    }));

    async function openHistory() {
        await page.evaluate(() => {
            window.KGViewingHistory.open({
                filter:"all",
                avatar:"",
                closeParent:() => {}
            });
        });

        await expect(history).toBeVisible();

        await expect(
            history.locator("[data-vh-stats]")
        ).toBeVisible();
    }

    async function openStatistics() {
        await history.locator("[data-vh-stats]").click();

        await expect(stats(page)).toBeVisible();

        await expectMetrics(page,[
            "2 ч","1","9","Дней подряд: 1"
        ]);

        await expect(
            stats(page).locator(".kg-vs-metrics > div").nth(1)
        ).toContainText("Фильмы: 1");
    }

    await openHistory();

    const before = await readStorage();

    await openStatistics();

    pass("Real history analytics button supplies saved viewing data and personal rating");

    await choosePeriod(page,"week");

    await expectMetrics(page,[
        "2 ч","1","9","Дней подряд: 1"
    ]);

    pass("Saved viewing belongs to the correct seven-day period");

    await stats(page).locator(
        ".kg-vh-header [data-vs-close]"
    ).click();

    await expect(stats(page)).toHaveCount(0);
    await expect(history).toBeVisible();

    expect(await readStorage()).toEqual(before);

    pass("Returning to chronology preserves all viewing and note records");

    await openStatistics();

    await expect(
        stats(page).locator('[data-vs-period="all"]')
    ).toHaveAttribute("aria-pressed","true");

    await stats(page).locator("[data-vs-notes]").click();

    await expect(stats(page)).toHaveCount(0);
    await expect(history).toBeVisible();

    await expect(
        history.locator('[data-vh-filter="notes"]')
    ).toBeFocused();

    expect(await readStorage()).toEqual(before);

    pass("Notes tab returns to the real history notes filter without modifying storage");

    await ready(page,true);

    await openHistory();
    await openStatistics();

    expect(await readStorage()).toEqual(before);

    pass("Reload reconstructs identical statistics from persistent personal records");

    await finish(errors);
});

test("FT-06.12.3 Genre profile uses exact counts and period boundaries",
async ({page,context}) => {
    const errors = await setup(page,context);

    const rows = [
        fixture(1,"film","2026-06-17",120,5),
        fixture(2,"episode","2026-06-16",45,4),
        fixture(3,"series","2026-06-01",0,0),
        fixture(4,"film","2026-05-31",60,3)
    ];

    const genres = [
        [
            {id:18,name:"драма"},
            {id:37,name:"вестерн"},
            {id:18,name:"драма"}
        ],
        [{id:18,name:"драма"}],
        [{id:18,name:"драма"}],
        [{id:37,name:"вестерн"}]
    ];

    for (let i=0;i<rows.length;i++) {
        rows[i].film.genres=genres[i];
        rows[i].film.genre_ids=
            genres[i].map(genre=>genre.id);
    }

    await openControlled(page,rows);

    async function verifyGenres(
        drama,western,total,dramaShare,westernShare
    ) {
        const panel = stats(page).locator(
            ".kg-vs-genres"
        );

        await expect(panel).toBeVisible();

        const result = await panel.locator(
            "ul li"
        ).evaluateAll(nodes=>nodes.map(node=>({
            name:node.querySelector("span")
                .textContent.trim()
                .toLocaleLowerCase("ru-RU"),
            percent:node.querySelector("b")
                .textContent.trim(),
            value:Number(node.querySelector("progress").value),
            max:Number(node.querySelector("progress").max)
        })));

        expect(result).toEqual([
            {
                name:"драма",
                percent:dramaShare+"%",
                value:drama,
                max:total
            },
            {
                name:"вестерн",
                percent:westernShare+"%",
                value:western,
                max:total
            }
        ]);

        await expect(
            panel.locator(".kg-vs-donut strong")
        ).toHaveText(dramaShare+"%");

        console.log(
            "GENRE_PROFILE:",
            JSON.stringify(result)
        );
    }

    await verifyGenres(3,2,5,60,40);

    pass("All-time genre profile counts each genre once per viewing record");

    await choosePeriod(page,"week");

    await verifyGenres(2,1,3,67,33);

    pass("Seven-day genre profile excludes records outside the selected period");

    await choosePeriod(page,"month");

    await verifyGenres(3,1,4,75,25);

    pass("Monthly genre distribution uses exact independent counts");

    await choosePeriod(page,"all");

    await verifyGenres(3,2,5,60,40);

    pass("Returning to all-time restores the exact original genre distribution");

    await finish(errors);
});


test("FT-06.12.3 Real rewatch storage and analytics observation",
async ({page,context}) => {
    const ID = 990031;

    const film = {
        id:ID,
        adult:false,
        title:"Statistics rewatch fixture",
        original_title:"Statistics rewatch fixture",
        original:"Statistics rewatch fixture",
        year:2020,
        release_date:"2020-01-01",
        runtime:120,
        genre_ids:[18],
        genres:[{id:18,name:"драма"}],
        cc:"ES",
        _cc:"ES",
        countries:["ES"],
        origin_country:["ES"],
        productionCountries:["ES"],
        production_countries:[
            {iso_3166_1:"ES",name:"Spain"}
        ],
        watchedAt:"2026-06-11T12:00:00.000Z",
        watchDate:"2026-06-11",
        watchDateUnknown:false
    };

    const errors = await setup(page,context,{
        watched:[film],
        seen:[ID],
        visited:{ES:1},
        lastCC:"ES",
        kgBookmarks:[ID],
        kgBookmarkFilms:{
            [ID]:{
                ...film,
                savedAt:"2026-06-12T12:00:00.000Z"
            }
        },
        kgCinemaDiaryNotes:{
            [ID]:{
                date:"2026-06-11",
                dateUnknown:false,
                rating:4,
                text:"Original independent viewing",
                diary:true,
                film
            }
        }
    });

    const history=page.locator(
        "#kg-viewing-history[open]"
    );

    const sheet=page.locator(
        "dialog[open]:has(#kg-vn-title)"
    );

    const originalState=()=>page.evaluate(()=>({
        watched:localStorage.getItem("watched"),
        seen:localStorage.getItem("seen"),
        visited:localStorage.getItem("visited"),
        notes:localStorage.getItem("kgCinemaDiaryNotes")
    }));

    const repeatSessions=()=>page.evaluate(id=>
        window.KGRewatchStorage.list(id),ID
    );

    const original=await originalState();

    await page.waitForFunction(()=>
        typeof window.KGConfirmFilmRewatch==="function" &&
        typeof window.KGRewatchStorage?.list==="function"
    );

    async function openStatistics() {
        await page.evaluate(()=>{
            window.KGViewingHistory.open({
                filter:"all",
                avatar:"",
                closeParent:()=>{}
            });
        });

        await expect(history).toBeVisible();

        await history.locator("[data-vh-stats]").click();

        await expect(stats(page)).toBeVisible();
    }

    async function closeStatistics() {
        await stats(page).locator(
            ".kg-vh-header [data-vs-close]"
        ).click();

        await expect(stats(page)).toHaveCount(0);

        await history.locator(
            "[data-vh-close]"
        ).click();

        await expect(history).toHaveCount(0);
    }

    async function readMetrics() {
        const values=await stats(page).locator(
            ".kg-vs-metrics > div > strong"
        ).allTextContents();

        expect(values).toHaveLength(4);

        return values;
    }

    expect(await repeatSessions()).toEqual([]);

    await openStatistics();

    await expectMetrics(page,[
        "2 ч","1","8","Дней подряд: 1"
    ]);

    const before=await readMetrics();

    await closeStatistics();

    pass("Original viewing has one real history record and exact statistics");

    await page.evaluate(film=>{
        void window.KGConfirmFilmRewatch(film);
    },film);

    await expect(sheet).toBeVisible();

    await sheet.locator(
        '[data-date-preset="today"]'
    ).click();

    await sheet.locator(
        'button[type="submit"]'
    ).click();

    await expect(sheet).toHaveCount(0);

    await expect.poll(async()=>
        (await repeatSessions()).length
    ).toBe(1);

    const sessions=await repeatSessions();

    expect(await originalState()).toEqual(original);

    expect(await page.evaluate(id=>
        window.KGIsFilmWatched(id),ID
    )).toBe(true);

    pass("Real rewatch confirmation creates a separate session without replacing original viewing");

    await openStatistics();

    const after=await readMetrics();

    const observation={
        originalMetrics:before,
        afterRewatchMetrics:after,
        storedSessions:sessions.length,
        originalRecordsPreserved:true,
        repeatIncludedInRecordCount:after[1]==="2",
        repeatIncludedInRuntime:after[0]==="4 ч"
    };

    console.log(
        "REWATCH_STATISTICS_OBSERVATION:",
        JSON.stringify(observation)
    );

    expect(after).toEqual(before);
    expect(after).toEqual([
        "2 ч","1","8","Дней подряд: 1"
    ]);
    expect(observation.repeatIncludedInRecordCount).toBe(false);
    expect(observation.repeatIncludedInRuntime).toBe(false);

    expect(await originalState()).toEqual(original);

    pass("Confirmed rewatch preserves exact primary statistics under the approved counting contract");

    await ready(page,true);

    expect(await repeatSessions()).toEqual(sessions);
    expect(await originalState()).toEqual(original);

    await openStatistics();

    await expectMetrics(page,after);

    pass("Reload preserves the independent rewatch session and reproduces the observed statistics");

    await finish(errors);
});

test("FT-06.12.4 Real mixed viewing history and live episode statistics",
async ({page,context}) => {

    const RAW=910001;
    const TV=1e12+RAW;

    const movie={
        id:RAW,
        title:"Statistics movie fixture",
        original_title:"Statistics movie fixture",
        adult:false,
        runtime:120,
        year:2020,
        release_date:"2020-01-01",
        genre_ids:[18],
        genres:[{id:18,name:"драма"}],
        cc:"IT",
        _cc:"IT",
        countries:["IT"],
        watchedAt:"2026-06-17T10:00:00.000Z",
        watchDate:"2026-06-17",
        watchDateUnknown:false
    };

    const series={
        id:TV,
        title:"Statistics TV fixture",
        name:"Statistics TV fixture",
        original_title:"Statistics TV fixture",
        adult:false,
        media_type:"tv",
        runtime:600,
        year:2020,
        release_date:"2020-01-01",
        first_air_date:"2020-01-01",
        genre_ids:[18],
        genres:[{id:18,name:"драма"}],
        cc:"IT",
        _cc:"IT",
        countries:["IT"],
        origin_country:["IT"],
        number_of_seasons:1,
        number_of_episodes:3,
        seasons:[
            {season_number:1,episode_count:3}
        ]
    };

    const first={
        id:991001,
        episode_number:1,
        season_number:1,
        name:"Statistics episode one",
        runtime:45,
        air_date:"2020-01-01"
    };

    const second={
        id:991002,
        episode_number:2,
        season_number:1,
        name:"Statistics episode two",
        runtime:30,
        air_date:"2020-01-08"
    };

    const errors=await setup(page,context,{
        watched:[movie],
        seen:[RAW],
        visited:{IT:1},
        kgCinemaDiaryNotes:{
            [RAW]:{
                date:"2026-06-17",
                dateUnknown:false,
                rating:4.5,
                text:"Independent original movie",
                diary:true,
                film:movie
            }
        }
    });

    const history=page.locator(
        "#kg-viewing-history[open]"
    );

    const sheet=page.locator(
        "dialog[open]:has(#kg-vn-title)"
    );

    const movieState=()=>page.evaluate(id=>({
        watched:JSON.parse(
            localStorage.getItem("watched")||"[]"
        ),
        seen:JSON.parse(
            localStorage.getItem("seen")||"[]"
        ),
        note:JSON.parse(
            localStorage.getItem("kgCinemaDiaryNotes")||"{}"
        )[id]
    }),RAW);

    const marks=()=>page.evaluate(id=>
        [...window.KGSeriesDetail.readMarks(id)].sort(),
        TV
    );

    const notes=()=>page.evaluate(id=>
        window.KGSeriesDetail.readEpisodeNotes(id),
        TV
    );

    const ids=()=>history.locator(
        "[data-vh-open]"
    ).evaluateAll(nodes=>
        nodes.map(node=>node.dataset.vhOpen).sort()
    );

    await page.waitForFunction(()=>
        typeof window.KGSeriesDetail?.persistEpisode==="function" &&
        typeof window.KGSeriesDetail?.unmarkEpisode==="function" &&
        typeof window.KGSeries?.watchedList==="function" &&
        typeof window.KGToggleWatched==="function"
    );

    const originalMovie=await movieState();

    await page.evaluate(film=>{
        void window.KGToggleWatched(film);
    },series);

    // Support the actual series confirmation route,
    // whether it immediately saves or opens a note.

    await page.waitForFunction(id=>
        window.KGIsFilmWatched(id) ||
        !!document.querySelector(
            "dialog[open]:has(#kg-vn-title)"
        ),TV
    );

    if (await sheet.isVisible()) {
        await sheet.locator(
            '[data-date-preset="today"]'
        ).click();

        await sheet.locator(
            'button[type="submit"]'
        ).click();

        await expect(sheet).toHaveCount(0);
    }

    await expect.poll(()=>page.evaluate(id=>
        window.KGIsFilmWatched(id),TV
    )).toBe(true);

    expect(await page.evaluate(()=>
        window.KGSeries.watchedList()
            .map(film=>Number(film.id))
    )).toEqual([TV]);

    expect(await movieState()).toEqual(originalMovie);

    pass("Whole series and movie with equal raw TMDB IDs retain independent watched records");

    await page.evaluate(
        ({series,first,second})=>{

        const save=(episode,date,rating,diary)=>{

            window.KGSeriesDetail.persistEpisode(
                series,
                episode,
                1,
                {
                    series,
                    episode,
                    season:1,
                    date,
                    dateUnknown:false,
                    rating,
                    diary,
                    text:"Statistics episode note"
                }
            );
        };

        save(first,"2026-06-16",3.5,true);
        save(second,"2026-06-15",5,false);

    },{series,first,second});

    expect(await marks()).toEqual(["1:1","1:2"]);

    const originalNotes=await notes();

    expect(originalNotes["1:1"].rating).toBe(3.5);
    expect(originalNotes["1:2"].rating).toBe(5);
    expect(originalNotes["1:2"].diary).toBe(false);

    expect(await page.evaluate(()=>({
        public:window.KGSeriesDetail.diaryEntries().length,
        all:window.KGSeriesDetail.diaryEntries({
            includePrivate:true
        }).length
    }))).toEqual({public:1,all:2});

    pass("Actual episode storage retains two marks and distinguishes private diary entries");

    async function openHistory() {
        await page.evaluate(()=>{
            window.KGViewingHistory.open({
                filter:"all",
                avatar:"",
                closeParent:()=>{}
            });
        });

        await expect(history).toBeVisible();
    }

    async function openAnalytics() {
        await history.locator("[data-vh-stats]").click();
        await expect(stats(page)).toBeVisible();
    }

    async function verifyBreakdown(value) {
        await expect(
            stats(page).locator(".kg-vs-metrics > div").nth(1)
        ).toContainText(value);
    }

    const initialIds=[
        String(RAW),
        String(TV),
        `${TV}:1:1`,
        `${TV}:1:2`
    ].sort();

    await openHistory();

    await expect.poll(ids).toEqual(initialIds);

    await expect(
        history.locator("[data-vh-total]")
    ).toHaveText("4");

    await expect(
        history.locator("[data-vh-runtime]")
    ).toHaveText("3 ч 15 мин");

    pass("Real history contains four distinct records including the private episode");

    await openAnalytics();

    await expectMetrics(page,[
        "3,3 ч","4","8,7","Дней подряд: 3"
    ]);

    await verifyBreakdown(
        "Фильмы: 1 · Эпизоды: 2 · Сериалы: 1"
    );

    await expect(
        stats(page).locator(".kg-vs-metrics > div").nth(2)
    ).toContainText("Личные оценки: 3");

    pass("Mixed analytics counts exact episode durations without adding the whole-series runtime");

    await choosePeriod(page,"week");

    await expectMetrics(page,[
        "3,3 ч","4","8,7","Дней подряд: 3"
    ]);

    await page.evaluate(series=>{
        window.KGSeriesDetail.unmarkEpisode(
            series,1,2
        );
    },series);

    expect(await marks()).toEqual(["1:1"]);
    expect(await notes()).toEqual(originalNotes);

    await expectMetrics(page,[
        "2,8 ч","3","8","Дней подряд: 2"
    ]);

    await verifyBreakdown(
        "Фильмы: 1 · Эпизоды: 1 · Сериалы: 1"
    );

    await expect(
        stats(page).locator('[data-vs-period="week"]')
    ).toHaveAttribute("aria-pressed","true");

    pass("Removing one episode mark refreshes open analytics without deleting its saved note");

    await stats(page).locator(
        ".kg-vh-header [data-vs-close]"
    ).click();

    await expect(stats(page)).toHaveCount(0);
    await expect(history).toBeVisible();

    const finalIds=[
        String(RAW),
        String(TV),
        `${TV}:1:1`
    ].sort();

    await expect.poll(ids).toEqual(finalIds);

    await expect(
        history.locator("[data-vh-runtime]")
    ).toHaveText("2 ч 45 мин");

    expect(await movieState()).toEqual(originalMovie);

    pass("Timeline updates consistently and preserves the independent movie viewing");

    await ready(page,true);
    await openHistory();

    await expect.poll(ids).toEqual(finalIds);

    await openAnalytics();

    await expectMetrics(page,[
        "2,8 ч","3","8","Дней подряд: 2"
    ]);

    expect(await notes()).toEqual(originalNotes);
    expect(await marks()).toEqual(["1:1"]);
    expect(await movieState()).toEqual(originalMovie);

    console.log("TV_STATISTICS_EVIDENCE:",JSON.stringify({
        initialIds,
        finalIds,
        initialMinutes:195,
        finalMinutes:165,
        originalMoviePreserved:true,
        removedEpisodeNotePreserved:true,
        remainingMarks:await marks()
    }));

    pass("Reload reconstructs exact mixed statistics and preserves independent records");

    await finish(errors);
});
