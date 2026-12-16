"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie calendar cross-section synchronization",
async ({page, context}) => {

    test.setTimeout(120000);
    await page.emulateMedia({reducedMotion: "reduce"});

    const ID = 910001;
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


    const releaseDay = new Date();
    releaseDay.setDate(releaseDay.getDate() + 2);

    const RELEASE_DATE = [
        releaseDay.getFullYear(),
        String(releaseDay.getMonth()+1).padStart(2,"0"),
        String(releaseDay.getDate()).padStart(2,"0")
    ].join("-");

    const baseMock = createCatalogHttpMock();

    const mock = {
        ...baseMock,

        async dispatch(request) {
            const response = await baseMock.dispatch(request);

            const path = new URL(request.url).pathname;

            if (
                path !== `/3/movie/${ID}` ||
                response.status !== 200
            ) return response;

            const payload = typeof response.body === "string"
                ? JSON.parse(response.body)
                : response.body;

            if (Number(payload.id) !== ID) {
                throw new Error("Unexpected controlled movie identity");
            }

            const updated = {
                ...payload,
                release_date: RELEASE_DATE
            };

            const headers = {...response.headers};

            for (const key of Object.keys(headers)) {
                if (key.toLowerCase() === "content-length") {
                    delete headers[key];
                }
            }

            return {
                ...response,
                headers,
                body: typeof response.body === "string"
                    ? JSON.stringify(updated)
                    : updated
            };
        }
    };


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
        localStorage.setItem("kgGlobeQuality", "economy");

        if (localStorage.getItem(
            "ft0501652Initialized"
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
            "ft0501652Initialized", "1"
        );

    }, {
        origin: LOCAL_ORIGIN,
        film,
        other
    });

    const dialog = page.locator(
        "dialog.kg-film-dialog[open]:not(#kg-personal-calendar)"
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


    const profile = page.locator("#kg-profile[open]");

    const profileCount = profile.locator(
        '[data-profile-count="bookmarks"]'
    );

    const savedPage = page.locator(
        "#kg-bookmarks-page[open]"
    );

    const savedRows = savedPage.locator(
        "[data-bp-open]"
    );

    const targetRow = savedPage.locator(
        `[data-bp-open="${ID}"]`
    );

    const otherRow = savedPage.locator(
        `[data-bp-open="${OTHER}"]`
    );

    const savedButton = savedPage.locator(
        `[data-kg-bookmark="${ID}"]`
    );

    const savedQuery = savedPage.locator(
        'input[type="search"]'
    );

    const filmTab = savedPage.locator(
        '[data-bp-tab="film"]'
    );

    const allTab = savedPage.locator(
        '[data-bp-tab="all"]'
    );

    const queueCount = savedPage.locator(
        "[data-bp-queue]"
    );

    const search = page.locator("#kg-global-search");

    const searchInput = search.locator(
        'input[type="search"]'
    );

    const searchResult = search.locator(
        "[data-kgs-item]"
    ).and(search.getByRole("button", {
        name: "Открыть фильм " + expected.title,
        exact: true
    }));

    const searchBookmark = search.locator(
        `[data-kg-bookmark="${ID}"]`
    );

    const savedIds = () => savedRows.evaluateAll(
        nodes => nodes.map(node =>
            Number(node.dataset.bpOpen)
        ).sort((a,b) => a-b)
    );

    const events = () => page.evaluate(() =>
        window.__ft0501652Events
    );

    async function realClick(locator) {
        await expect(locator).toHaveCount(1);
        await expect(locator).toBeVisible();
        await expect(locator).toBeEnabled();

        await locator.scrollIntoViewIfNeeded();
        await locator.click();
    }

    async function verifyCard() {
        await expect(dialog).toHaveCount(1);
        await expect(card).toBeVisible();

        await expect.poll(() =>
            card.evaluate(element =>
                window.KGFilmCard.modelFor(element)
                    ._detailsLoaded
            )
        ).toBe(true);

        await expect(card.locator(
            "[data-kg-film-title]"
        )).toHaveText(expected.title);

        expect(await card.evaluate(element =>
            window.KGFilmCard.modelFor(element).id
        )).toBe(ID);
    }

    async function verifyBookmarks(records) {
        await expect.poll(async () =>
            numbers((await state()).bookmarks)
        ).toEqual(records);
    }

    async function verifySavedPage(records) {
        await expect(savedPage).toHaveCount(1);

        await expect.poll(savedIds)
            .toEqual(records);

        await expect(allTab.locator("small"))
            .toHaveText(String(records.length));

        await expect(queueCount)
            .toHaveText(String(records.length));

        await expect(profileCount)
            .toHaveText(String(records.length));
    }

    async function openSavedPage() {
        await realClick(profile.locator(
            '[data-profile-action="bookmarks"]'
        ));

        await expect(savedPage).toBeVisible();

        await expect(savedPage.locator(
            "#kg-bookmarks-title"
        )).toHaveText("Закладки");

        await expect(profile).toHaveCount(1);
    }

    async function closeSavedPage() {
        await realClick(savedPage.locator(
            "[data-bp-back]"
        ));

        await expect(savedPage).toHaveCount(0);
        await expect(profile).toBeVisible();
    }

    async function searchFromProfile() {
        await expect(profile).toBeVisible();

        // The mobile profile search control is hidden.
        // Return through the real bottom navigation.

        const home = profile.locator(
            '.kg-dialog-bottom-nav [data-view="home"]'
        );

        await page.evaluate(() => {
            window.__ft0501652RouteClicks = [];

            if (window.__ft0501652RouteInstalled) return;

            window.__ft0501652RouteInstalled = true;

            document.addEventListener(
                "click",
                event => {
                    const control = event.target.closest?.(
                        "[data-view], [data-kg-search-open]"
                    );

                    if (!control || !event.isTrusted) return;

                    if (
                        control.dataset.view === "home" &&
                        control.closest("#kg-profile")
                    ) {
                        window.__ft0501652RouteClicks.push({
                            action: "home",
                            trusted: true,
                            profileOpen: !!document.querySelector(
                                "#kg-profile[open]"
                            )
                        });
                    }

                    if (
                        control.hasAttribute(
                            "data-kg-search-open"
                        )
                    ) {
                        window.__ft0501652RouteClicks.push({
                            action: "search",
                            trusted: true,
                            profileOpen: !!document.querySelector(
                                "#kg-profile[open]"
                            )
                        });
                    }
                },
                {
                    capture: true,
                    passive: true
                }
            );
        });

        await realClick(home);

        await expect(profile).toHaveCount(0);

        await expect(page.locator(
            "#kg-bookmarks-page[open]"
        )).toHaveCount(0);

        const opener = page.locator(
            "body > .kg-main-header " +
            "[data-kg-search-open]:visible"
        );

        await realClick(opener);

        await expect(search).toBeVisible();

        const clicks = await page.evaluate(() =>
            window.__ft0501652RouteClicks
        );

        expect(clicks).toEqual([
            {
                action: "home",
                trusted: true,
                profileOpen: true
            },
            {
                action: "search",
                trusted: true,
                profileOpen: false
            }
        ]);

        console.log(
            "PROFILE_RETURN_ROUTE_EVIDENCE:",
            JSON.stringify(clicks)
        );

        await searchInput.fill(expected.title);

        await expect(searchResult).toHaveCount(1);
        await expect(searchResult).toBeVisible();
    }

    async function closeSearch() {
        await realClick(search.locator(
            "[data-kgs-close]"
        ));

        await expect(search).toBeHidden();
    }

    async function closeCard() {
        await realClick(dialog.locator(
            "[data-kg-film-back]"
        ));

        await expect(dialog).toHaveCount(0);
    }

    async function reopenProfile() {
        // Use the real header account control.
        await realClick(page.locator(
            "#kg-account-open"
        ));

        await expect(profile).toBeVisible();

        await expect(profile.locator(
            "[data-profile-name]"
        )).toHaveText("MOVEN FT05");
    }



    const KEY = `movie:${ID}`;

    const calendarPage = page.locator(
        "#kg-personal-calendar[open]"
    );

    const calendarCount = profile.locator(
        '[data-profile-count="calendar"]'
    );

    const trackedTab = calendarPage.locator(
        '[data-mc-scope="tracked"]'
    );

    const releaseDateButton = calendarPage.locator(
        `[data-mc-date="${RELEASE_DATE}"]`
    );

    const releaseRow = calendarPage.locator(
        "[data-mc-release]"
    ).filter({
        hasText: expected.title
    });

    const follow = card.locator(
        `[data-kg-follow="${KEY}"]`
    );

    const settings = page.locator(
        "dialog.kg-release-settings[open]"
    );

    const profileSequence = [];
    const calendarSequence = [];

    const subscriptions = () => page.evaluate(() =>
        JSON.parse(
            localStorage.getItem(
                "kg.releaseFollows.v1"
            ) || "{}"
        )
    );

    const calendarKeys = () => page.evaluate(() =>
        window.KGReleaseFollow.calendarItems()
            .map(item => item.key)
            .sort()
    );

    const trackedRows = () => page.evaluate(() =>
        window.KGPersonalCalendar.trackedRows().rows
    );

    const favorites = () => page.evaluate(() =>
        window.KGFavorites.list()
    );

    async function verifyFollow(active) {
        await expect(follow).toHaveCount(1);

        await expect(follow).toBeVisible();

        await expect(follow).toHaveAttribute(
            "aria-pressed", String(active)
        );

        await expect.poll(async () =>
            Object.keys(await subscriptions()).sort()
        ).toEqual(active ? [KEY] : []);
    }

    async function record() {
        const current = (await subscriptions())[KEY];

        expect(current).toBeTruthy();
        expect(current.id).toBe(ID);
        expect(current.key).toBe(KEY);
        expect(current.kind).toBe("movie");
        expect(current.title).toBe(expected.title);
        expect(current.date).toBe(RELEASE_DATE);

        return current;
    }

    async function verifyProfileCalendarCount(count) {
        await expect(calendarCount).toHaveText(
            String(count)
        );

        profileSequence.push(
            Number(await calendarCount.textContent())
        );

        await expect.poll(calendarKeys)
            .toEqual(count ? [KEY] : []);
    }

    async function setSwitch(name, enabled) {
        const input = settings.locator(
            `input[name="${name}"]`
        );

        await expect(input).toBeEnabled();

        if (await input.isChecked() !== enabled) {
            await realClick(input.locator(".."));
        }

        if (enabled) {
            await expect(input).toBeChecked();
        } else {
            await expect(input).not.toBeChecked();
        }
    }

    async function openFollowSettings(active) {
        await realClick(follow);
        await expect(settings).toBeVisible();
        await expect(settings.locator("[data-rs-remove]")).toHaveCount(active ? 1 : 0);

        await expect(settings.locator(
            ".kg-rs-project h2"
        )).toHaveText(expected.title);

        await expect(settings.locator(
            "#kg-rs-title"
        )).toHaveText("Отслеживание релизов");
    }

    async function saveFollowSettings() {
        const releases = await settings.locator('input[name="releases"]').isChecked();
        await realClick(settings.locator(
            'button[type="submit"]'
        ));

        if (releases) {
            const panel = settings.locator(".kg-rs-saved-reminder");
            await expect(panel).toContainText("09:00");
            await realClick(panel.locator("[data-rs-done]"));
        }
        await expect(settings).toHaveCount(0);
    }

    async function verifyCalendarRows(included) {
        await expect(calendarPage).toHaveCount(1);

        await expect(trackedTab).toHaveAttribute(
            "aria-pressed", "true"
        );

        await expect(
            trackedTab.locator("small")
        ).toHaveText(included ? "1" : "0");

        await expect(releaseDateButton).toHaveAttribute(
            "aria-pressed", "true"
        );

        await expect(releaseRow).toHaveCount(
            included ? 1 : 0
        );

        await expect(
            releaseDateButton.locator(".kg-mc-dots .is-movie")
        ).toHaveCount(included ? 1 : 0);

        await expect.poll(calendarKeys)
            .toEqual(included ? [KEY] : []);

        const rows = await trackedRows();

        expect(rows.map(row => row.key))
            .toEqual(included ? [KEY] : []);

        if (included) {
            expect(rows[0].id).toBe(ID);
            expect(rows[0].date).toBe(RELEASE_DATE);
            expect(rows[0].title).toBe(expected.title);
        }

        calendarSequence.push(
            Number(
                await trackedTab.locator("small")
                    .textContent()
            )
        );
    }

    try {
        const response = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await waitReady();

        await page.waitForFunction(() =>
            typeof window.KGStartDemoSession
                === "function" &&
            typeof window.KGPersonalCalendar?.trackedRows
                === "function" &&
            typeof window.KGReleaseFollow?.calendarItems
                === "function"
        );

        // Independent favorite fixture only.

        await page.evaluate(film => {
            window.KGFavorites.toggle(film);
        }, other);

        await page.evaluate(() =>
            window.KGStartDemoSession("", "MOVEN FT05")
        );

        await expect(profile).toBeVisible();

        await expect(profile.locator(
            "[data-profile-name]"
        )).toHaveText("MOVEN FT05");

        const initial = await state();
        const initialFavorites = await favorites();

        expect(expected.release_date).toBe(RELEASE_DATE);

        expect(await subscriptions()).toEqual({});

        await verifyProfileCalendarCount(0);

        await page.evaluate(key => {
            window.__ft0501652Document =
                "original-calendar-document";

            window.__ft0501652Events = [];

            document.addEventListener(
                "kg:release-follows-change",
                () => {
                    const records = JSON.parse(
                        localStorage.getItem(
                            "kg.releaseFollows.v1"
                        ) || "{}"
                    );

                    window.__ft0501652Events.push({
                        active: Boolean(records[key]),
                        included:
                            window.KGReleaseFollow.calendarItems()
                                .some(item => item.key === key),
                        profileOpen:
                            !!document.querySelector(
                                "#kg-profile[open]"
                            ),
                        calendarOpen:
                            !!document.querySelector(
                                "#kg-personal-calendar[open]"
                            )
                    });
                }
            );
        }, KEY);

        pass("Initial profile calendar is empty with independent user records preserved");

        await searchFromProfile();

        await realClick(searchResult);
        await verifyCard();

        await verifyFollow(false);

        const modelDate = await card.evaluate(element =>
            window.KGFilmCard.modelFor(element).release_date
        );

        expect(modelDate).toBe(RELEASE_DATE);

        pass("Global search opens exact movie with controlled future release date");

        await openFollowSettings(false);

        await setSwitch("releases", true);
        await setSwitch("trailers", false);
        await setSwitch("calendar", true);

        await realClick(settings.locator('input[value="release-day"]').locator(".."));
        const clock = settings.locator('input[name="reminder-clock"]');
        await clock.fill("09:00");
        await clock.dispatchEvent("change");
        await saveFollowSettings();

        await verifyFollow(true);

        const first = await record();

        expect(first.settings.releases).toBe(true);
        expect(first.settings.trailers).toBe(false);
        expect(first.settings.includeCalendar).toBe(true);

        expect(await calendarKeys()).toEqual([KEY]);

        pass("Real follow settings create one calendar eligible subscription");

        await closeCard();
        await closeSearch();

        await reopenProfile();

        await verifyProfileCalendarCount(1);

        await expect(profile.locator(
            "[data-profile-releases]"
        )).toContainText(expected.title);

        pass("Reopened profile shows calendar count and upcoming movie without reload");

        await realClick(profile.locator(
            '.kg-pf-quick button[data-profile-action="calendar"][data-profile-calendar]'
        ));

        await expect(calendarPage).toBeVisible();

        await expect(calendarPage.locator(
            "#kg-personal-calendar-title"
        )).toHaveText("Мой календарь");

        await expect(profile).toHaveCount(1);

        // Handle a controlled release crossing
        // the end of the current calendar month.

        if (await releaseDateButton.count() === 0) {
            await realClick(calendarPage.locator(
                '[data-mc-move="1"]'
            ));
        }

        await realClick(releaseDateButton);

        await verifyCalendarRows(true);
        await expect(releaseRow).toBeVisible();

        pass("Real personal calendar shows correct date marker and exact movie");

        await realClick(releaseRow);

        await verifyCard();
        await verifyFollow(true);

        await expect(calendarPage).toHaveCount(1);
        await expect(profile).toHaveCount(1);

        expect((await record()).followedAt)
            .toBe(first.followedAt);

        pass("Calendar movie opens correct active follow card over original personal sections");

        const beforeCancel = await record();

        await openFollowSettings(true);
        await realClick(settings.locator("[data-rs-close]"));
        await expect(settings).toHaveCount(0);

        await verifyFollow(true);

        expect(await record()).toEqual(beforeCancel);

        await expect(calendarCount).toHaveText("1");

        await expect(releaseRow).toHaveCount(1);

        pass("Closing settings without unfollowing preserves subscription and open calendar row");

        // Disable calendar inclusion only.
        // The subscription itself must stay active.

        await openFollowSettings(true);

        await setSwitch("calendar", false);

        await saveFollowSettings();

        await verifyFollow(true);

        const excluded = await record();

        expect(excluded.settings.releases).toBe(true);

        expect(excluded.settings.includeCalendar)
            .toBe(false);

        expect(excluded.followedAt)
            .toBe(first.followedAt);

        await verifyProfileCalendarCount(0);

        await verifyCalendarRows(false);

        await expect(profile.locator(
            "[data-profile-releases]"
        )).not.toContainText(expected.title);

        pass("Disabling calendar integration refreshes both open sections without unfollowing");

        // Trailer-only tracking must not be
        // included in the release calendar.

        await openFollowSettings(true);

        await setSwitch("trailers", true);
        await setSwitch("releases", false);

        await expect(settings.locator(
            'input[name="calendar"]'
        )).toBeDisabled();

        await saveFollowSettings();

        await verifyFollow(true);

        const trailerOnly = await record();

        expect(trailerOnly.settings.releases)
            .toBe(false);

        expect(trailerOnly.settings.trailers)
            .toBe(true);

        expect(trailerOnly.followedAt)
            .toBe(first.followedAt);

        await expect(calendarCount).toHaveText("0");

        await verifyCalendarRows(false);

        pass("Trailer only tracking stays active but remains outside release calendar");

        // Restore the same subscription and date.

        await openFollowSettings(true);

        await setSwitch("releases", true);
        await setSwitch("trailers", false);
        await setSwitch("calendar", true);

        await saveFollowSettings();

        await verifyFollow(true);

        const restored = await record();

        expect(restored.settings)
            .toEqual(first.settings);

        expect(restored.followedAt)
            .toBe(first.followedAt);

        await verifyProfileCalendarCount(1);

        await verifyCalendarRows(true);

        await expect(profile.locator(
            "[data-profile-releases]"
        )).toContainText(expected.title);

        pass("Restoring calendar integration restores date and row without duplicate subscription");

        // Remove the subscription completely.

        await openFollowSettings(true);
        await realClick(settings.locator("[data-rs-remove]"));
        await expect(settings).toHaveCount(0);

        await verifyFollow(false);

        await verifyProfileCalendarCount(0);

        await verifyCalendarRows(false);

        expect(await subscriptions()).toEqual({});

        expect(profileSequence)
            .toEqual([0,1,0,1,0]);

        expect(calendarSequence)
            .toEqual([1,0,0,1,0]);

        pass("Confirmed unfollow clears calendar marker row and profile counter immediately");

        await closeCard();

        await expect(calendarPage).toBeVisible();

        await expect(releaseDateButton).toHaveAttribute(
            "aria-pressed", "true"
        );

        await realClick(calendarPage.locator(
            "[data-mc-back]"
        ));

        await expect(calendarPage).toHaveCount(0);

        await expect(profile).toBeVisible();

        await searchFromProfile();

        await realClick(searchResult);

        await verifyCard();

        await verifyFollow(false);

        await expectWatched(false);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "true"
        );

        const finalState = await state();

        expect(finalState).toEqual(initial);
        expect(await favorites()).toEqual(initialFavorites);

        expect(await subscriptions()).toEqual({});

        expect(await calendarKeys()).toEqual([]);

        const events = await page.evaluate(() =>
            window.__ft0501652Events
        );

        // Metadata refresh can emit additional
        // events. Check actual state transitions,
        // not an artificial fixed event count.

        const transitions = [];

        for (const event of events) {
            const pair = [
                event.active,
                event.included
            ];

            if (
                JSON.stringify(transitions.at(-1)) !==
                JSON.stringify(pair)
            ) transitions.push(pair);
        }

        expect(transitions).toEqual([
            [true,true],
            [true,false],
            [true,true],
            [false,false]
        ]);

        expect(events.some(event =>
            event.active &&
            !event.included &&
            event.calendarOpen &&
            event.profileOpen
        )).toBe(true);

        expect(events.some(event =>
            !event.active &&
            !event.included &&
            event.calendarOpen &&
            event.profileOpen
        )).toBe(true);

        const sameDocument = await page.evaluate(() =>
            window.__ft0501652Document ===
                "original-calendar-document"
        );

        expect(sameDocument).toBe(true);
        expect(errors).toEqual([]);

        await closeCard();
        await closeSearch();

        await expect(calendarPage).toHaveCount(0);
        await expect(dialog).toHaveCount(0);
        await expect(settings).toHaveCount(0);

        console.log(
            "CROSS_SECTION_CALENDAR_EVIDENCE:",
            JSON.stringify({
                target: ID,
                releaseDate: RELEASE_DATE,
                profileCounterSequence: profileSequence,
                calendarCounterSequence: calendarSequence,
                stateTransitions: transitions,
                events,
                firstFollowedAt: first.followedAt,
                restoredFollowedAt: restored.followedAt,
                trailerOnlyExcluded:
                    !trailerOnly.settings.releases &&
                    trailerOnly.settings.trailers,
                finalSubscriptions: await subscriptions(),
                finalCalendarKeys: await calendarKeys(),
                finalBookmarks: numbers(finalState.bookmarks),
                finalWatched: ids(finalState.watched),
                sameDocument,
                userStatePreserved:
                    JSON.stringify(finalState) ===
                    JSON.stringify(initial),
                favoritesPreserved:
                    JSON.stringify(await favorites()) ===
                    JSON.stringify(initialFavorites)
            })
        );

        pass("Final search reflects unfollow while independent user data and document remain intact");

        expect(checks).toBe(12);

        console.log(
            "MOVIE_CARD_CROSS_SECTION_CALENDAR_CHECKS: " +
            checks
        );

        console.log(
            "RESULT: MOVIE_CARD_CROSS_SECTION_CALENDAR_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
