"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie diary integration synchronization",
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

    await page.addInitScript(
        ({origin, film, other}) => {

        if (location.origin !== origin) return;
        localStorage.setItem("kgGlobeQuality", "economy");

        if (localStorage.getItem(
            "ft0501662Initialized"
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
            "ft0501662Initialized", "1"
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
        window.__ft0501662Events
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
            window.__ft0501662RouteClicks = [];

            if (window.__ft0501662RouteInstalled) return;

            window.__ft0501662RouteInstalled = true;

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
                        window.__ft0501662RouteClicks.push({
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
                        window.__ft0501662RouteClicks.push({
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
            window.__ft0501662RouteClicks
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



    const KEY = `film:${ID}`;

    const FIRST_TITLE = "Рецензия MOVEN FT05";

    const FIRST_TEXT =
        "Выразительная режиссура и атмосфера фильма.";

    const EDITED_TITLE =
        "Обновлённая рецензия MOVEN FT05";

    const EDITED_TEXT =
        "Выразительная режиссура и атмосфера фильма. " +
        "Дополненный анализ после просмотра.";

    const reviewsPage = page.locator(
        "#kg-reviews[open]"
    );

    const reader = page.locator(
        "dialog[open]:has(#kg-review-reader-title)"
    );

    const editor = page.locator(
        "#kg-review-editor[open]"
    );

    const diaryPage = page.locator(
        "#kg-diary[open]"
    );

    const diaryEntries = diaryPage.locator(
        "[data-entries]"
    );

    const notesCount = profile.locator(
        '[data-profile-count="notes"]'
    );

    const reviewTotal = reviewsPage.locator(
        "[data-rv-total]"
    );

    const reviewAction = card.locator(
        "[data-review-action]"
    );

    const targetReview = reviewsPage.getByRole(
        "button", {
            name: "Читать рецензию: " + expected.title,
            exact: true
        }
    );

    const otherReview = reviewsPage.getByRole(
        "button", {
            name: "Читать рецензию: " + other.title,
            exact: true
        }
    );

    const readerContent = reader.locator(
        "[data-rv-reader-content]"
    );

    const headingField = editor.locator(
        '[name="heading"]'
    );

    const bodyField = editor.locator(
        '[name="body"]'
    );

    const diarySwitch = editor.locator(
        'input[name="diary"]'
    );

    const profileSequence = [];

    const reviewState = () => page.evaluate(() =>
        JSON.parse(
            localStorage.getItem("kgReviews.v1") ||
            '{"reviews":{},"drafts":{}}'
        )
    );

    const reviewEntries = () => page.evaluate(() =>
        window.KGReviews.entries()
    );

    const reviewIds = async () =>
        (await reviewEntries())
            .map(row => Number(row.film.id))
            .sort((a,b) => a-b);

    const reviewDiaryEntries = () => page.evaluate(() =>
        window.KGReviews.diaryEntries()
    );

    const favorites = () => page.evaluate(() =>
        window.KGFavorites.list()
    );

    const subscriptions = () => page.evaluate(() =>
        JSON.parse(
            localStorage.getItem(
                "kg.releaseFollows.v1"
            ) || "{}"
        )
    );

    async function verifyProfileNotes(count) {
        await expect(notesCount)
            .toHaveText(String(count));

        profileSequence.push(
            Number(await notesCount.textContent())
        );
    }

    async function verifyEditor() {
        await expect(editor).toHaveCount(1);

        await expect(editor).toBeVisible();

        await expect(editor.locator(
            ".kg-re-film-info strong"
        )).toHaveText(expected.title);
    }

    async function verifySavedReview(title,text) {
        await expect.poll(async () =>
            (await reviewState()).reviews?.[KEY]?.note?.text
        ).toBe(text);

        const data = await reviewState();
        const saved = data.reviews[KEY];

        expect(Number(saved.film.id)).toBe(ID);
        expect(saved.film.title).toBe(expected.title);

        expect(saved.note.title).toBe(title);
        expect(saved.note.text).toBe(text);
        expect(saved.note.diary).toBe(true);
        expect(saved.note.spoiler).toBe(false);

        expect(data.drafts?.[KEY]).toBeUndefined();

        const rows = await reviewEntries();

        const matches = rows.filter(row =>
            Number(row.film.id) === ID
        );

        expect(matches).toHaveLength(1);
        expect(matches[0].note.text).toBe(text);

        const diaryRows = (
            await reviewDiaryEntries()
        ).filter(row =>
            Number(row.film.id) === ID
        );

        expect(diaryRows).toHaveLength(1);
        expect(diaryRows[0].review).toBe(true);
        expect(diaryRows[0].note.text).toBe(text);

        return saved;
    }

    async function saveReview(title,text) {
        await verifyEditor();

        await headingField.fill(title);
        await bodyField.fill(text);

        if (!(await diarySwitch.isChecked())) {
            await realClick(diarySwitch.locator(".."));
        }

        await expect(diarySwitch).toBeChecked();

        // Use the footer save control rather than
        // the second submit button in the header.

        await realClick(editor.locator(
            '.kg-re-footer button[type="submit"]'
        ));

        await expect(editor).toHaveCount(0);

        return verifySavedReview(title,text);
    }

    async function openReviews() {
        await realClick(profile.locator(
            '.kg-pf-quick [data-profile-action="notes"]'
        ));

        await expect(reviewsPage).toBeVisible();

        await expect(reviewsPage.locator(
            "#kg-rv-title"
        )).toHaveText("Мои рецензии");

        await expect(profile).toHaveCount(1);
    }

    async function openDiary() {
        await realClick(profile.locator(
            '.kg-pf-quick [data-profile-action="diary"]'
        ));

        await expect(diaryPage).toBeVisible();

        await expect(profile).toHaveCount(1);

        await realClick(diaryPage.locator(
            '[data-source="notes"]'
        ));

        await expect(diaryPage.locator(
            '[data-source="notes"]'
        )).toHaveAttribute("aria-pressed","true");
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
            typeof window.KGReviews?.entries
                === "function" &&
            typeof window.KGReviews?.diaryEntries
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

        const initialSubscriptions =
            await subscriptions();

        expect(await reviewIds()).toEqual([OTHER]);

        const independentReview = (
            await reviewEntries()
        )[0];

        expect(Number(independentReview.film.id))
            .toBe(OTHER);

        expect((await reviewState()).reviews?.[KEY])
            .toBeUndefined();

        await verifyProfileNotes(1);

        await page.evaluate(key => {
            window.__ft0501662Document =
                "original-review-document";

            window.__ft0501662Events = [];

            document.addEventListener(
                "kg:review-change",
                event => {
                    if (event.detail?.id !== key) return;

                    const data = JSON.parse(
                        localStorage.getItem("kgReviews.v1") ||
                        '{"reviews":{},"drafts":{}}'
                    );

                    window.__ft0501662Events.push({
                        key,
                        text: data.reviews?.[key]?.note?.text || "",
                        reviewsOpen:
                            !!document.querySelector(
                                "#kg-reviews[open]"
                            ),
                        readerOpen: [
                            ...document.querySelectorAll(
                                "dialog[open]"
                            )
                        ].some(node =>
                            node.querySelector(
                                "#kg-review-reader-title"
                            )
                        ),
                        profileOpen:
                            !!document.querySelector(
                                "#kg-profile[open]"
                            )
                    });
                }
            );
        }, KEY);

        console.log("SETUP: Initial profile review count matches independent legacy review");

        // Real viewing confirmation through search.

        await searchFromProfile();

        await realClick(searchResult);
        await verifyCard();

        await expectWatched(false);
        await expect(reviewAction).toBeHidden();

        await realClick(watched);
        await expect(sheet).toBeVisible();

        await realClick(sheet.locator(
            '[data-date-preset="today"]'
        ));

        await realClick(sheet.locator(
            'button[type="submit"]'
        ));

        await expect(sheet).toHaveCount(0);
        await expectWatched(true);

        await expect(reviewAction).toBeVisible();

        await expect(reviewAction).toContainText(
            "Написать рецензию"
        );

        const afterViewing = await state();

        expect(ids(afterViewing.watched))
            .toEqual([ID,OTHER]);

        expect(numbers(afterViewing.bookmarks))
            .toEqual([OTHER]);

        expect(afterViewing.diary[ID].film.id)
            .toBe(ID);

        console.log("SETUP: Real viewing confirmation enables review editor");

        // First review saved from the actual movie card.

        await realClick(reviewAction);

        const first = await saveReview(
            FIRST_TITLE,FIRST_TEXT
        );

        await expect(reviewAction).toContainText(
            "Редактировать рецензию"
        );

        await expect.poll(reviewIds)
            .toEqual([ID,OTHER]);

        expect(await state()).toEqual(afterViewing);

        console.log("SETUP: Movie card saves exactly one review without replacing viewing note");

        await closeCard();
        await closeSearch();

        await reopenProfile();

        await verifyProfileNotes(2);

        console.log("SETUP: Reopened profile reflects new review count without reload");


        // The accepted setup has created a viewed
        // movie and its first saved review.

        await openDiary();

        const diaryTab = diaryPage.locator(
            '[data-source="notes"]'
        );

        const diaryTitle = title => diaryEntries.locator(
            "[data-note-title]"
        ).and(
            diaryEntries.getByText(title, {exact:true})
        );

        const diarySequence = [];
        const savedCountSequence = [];

        const initialDiaryNode = await diaryPage.elementHandle();

        expect(initialDiaryNode).toBeTruthy();

        await page.evaluate(key => {
            window.__ft0501662DiaryNode =
                document.querySelector("#kg-diary[open]");

            window.__ft0501662DiaryEvents = [];

            document.addEventListener(
                "kg:review-change",
                event => {
                    if (event.detail?.id !== key) return;

                    const state = JSON.parse(
                        localStorage.getItem("kgReviews.v1") ||
                        '{"reviews":{},"drafts":{}}'
                    );

                    const saved = state.reviews?.[key];

                    window.__ft0501662DiaryEvents.push({
                        key,
                        included: saved?.note?.diary,
                        text: saved?.note?.text,
                        diaryOpen:
                            !!document.querySelector(
                                "#kg-diary[open]"
                            ),
                        sameDiary:
                            window.__ft0501662DiaryNode ===
                            document.querySelector(
                                "#kg-diary[open]"
                            ),
                        movieOpen:
                            !!document.querySelector(
                                "dialog.kg-film-dialog[open]"
                            ),
                        profileOpen:
                            !!document.querySelector(
                                "#kg-profile[open]"
                            )
                    });
                }
            );
        }, KEY);

        async function verifyOpenDiary() {
            await expect(diaryPage).toHaveCount(1);

            await expect(diaryTab).toHaveAttribute(
                "aria-pressed","true"
            );

            expect(await page.evaluate(() =>
                window.__ft0501662DiaryNode ===
                    document.querySelector(
                        "#kg-diary[open]"
                    )
            )).toBe(true);
        }

        async function verifyIntegration(
            included,title,text
        ) {
            await verifyOpenDiary();

            await expect.poll(async () =>
                (await reviewState()).reviews?.[KEY]?.note?.diary
            ).toBe(included);

            const data = await reviewState();
            const saved = data.reviews[KEY];

            expect(Number(saved.film.id)).toBe(ID);
            expect(saved.film.title).toBe(expected.title);

            expect(saved.note.title).toBe(title);
            expect(saved.note.text).toBe(text);
            expect(saved.note.diary).toBe(included);

            expect(
                Object.keys(data.reviews || {})
            ).toEqual([KEY]);

            expect(
                Object.keys(data.drafts || {})
            ).toEqual([]);

            expect(await reviewIds())
                .toEqual([ID,OTHER]);

            const integrated = (
                await reviewDiaryEntries()
            ).filter(row =>
                Number(row.film.id) === ID
            );

            expect(integrated).toHaveLength(
                included ? 1 : 0
            );

            if (included) {
                expect(integrated[0].note.text)
                    .toBe(text);

                await expect(diaryTitle(title))
                    .toHaveCount(1);

                await expect(diaryEntries)
                    .toContainText(text);
            } else {
                await expect(diaryTitle(title))
                    .toHaveCount(0);

                await expect(diaryEntries)
                    .not.toContainText(text);
            }

            // The profile counts saved reviews,
            // not their inclusion in the diary.

            await expect(notesCount).toHaveText("2");

            diarySequence.push(integrated.length);

            savedCountSequence.push(
                Number(await notesCount.textContent())
            );

            expect(await state())
                .toEqual(afterViewing);

            return saved;
        }

        async function saveInclusion(included) {
            await verifyEditor();

            await expect(headingField).toHaveValue(
                EDITED_TITLE
            );

            await expect(bodyField).toHaveValue(
                EDITED_TEXT
            );

            if (
                await diarySwitch.isChecked() !== included
            ) {
                await realClick(
                    diarySwitch.locator("..")
                );
            }

            if (included) {
                await expect(diarySwitch)
                    .toBeChecked();
            } else {
                await expect(diarySwitch)
                    .not.toBeChecked();
            }

            await realClick(editor.locator(
                '.kg-re-footer button[type="submit"]'
            ));

            await expect(editor).toHaveCount(0);

            await expect(card).toBeVisible();

            await verifyOpenDiary();
        }

        await verifyIntegration(
            true,FIRST_TITLE,FIRST_TEXT
        );

        await expect(diaryTitle(FIRST_TITLE))
            .toBeVisible();

        pass("Open diary contains exact initial integrated review");

        // Open the movie using the actual diary
        // film entry. Keep the diary dialog open.

        const movieEntry = diaryEntries.locator(
            `button[data-film-select="${ID}"]:visible`
        );

        await realClick(movieEntry);

        await verifyCard();
        await expectWatched(true);
        await verifyOpenDiary();

        await expect(reviewAction).toContainText(
            "Редактировать рецензию"
        );

        pass("Real diary movie entry opens active card over original diary");

        await realClick(reviewAction);
        await verifyEditor();

        await expect(headingField)
            .toHaveValue(FIRST_TITLE);

        await expect(bodyField)
            .toHaveValue(FIRST_TEXT);

        const updated = await saveReview(
            EDITED_TITLE,EDITED_TEXT
        );

        await verifyIntegration(
            true,EDITED_TITLE,EDITED_TEXT
        );

        await expect(diaryEntries.getByText(
            FIRST_TEXT, {exact:true}
        )).toHaveCount(0);

        await expect(diaryTitle(FIRST_TITLE))
            .toHaveCount(0);

        pass("Editing movie review refreshes already open diary without reopening");

        // Disable integration through the real
        // review editor. Do not remove the review.

        await realClick(reviewAction);

        await saveInclusion(false);

        const excluded = await verifyIntegration(
            false,EDITED_TITLE,EDITED_TEXT
        );

        expect(excluded.note).toEqual({
            ...updated.note,
            diary: false
        });

        pass("Disabling diary integration removes review text from open diary");

        await expect(reviewAction).toContainText(
            "Редактировать рецензию"
        );

        await expectWatched(true);

        expect((await state()).diary[ID])
            .toEqual(afterViewing.diary[ID]);

        expect((await state()).watched)
            .toEqual(afterViewing.watched);

        await realClick(reviewAction);
        await verifyEditor();

        await expect(headingField).toHaveValue(
            EDITED_TITLE
        );

        await expect(bodyField).toHaveValue(
            EDITED_TEXT
        );

        await expect(diarySwitch)
            .not.toBeChecked();

        pass("Excluded review remains saved and editable with original viewing record intact");

        // Change the checkbox and return to the
        // original value without saving.

        await realClick(diarySwitch.locator(".."));

        await expect(diarySwitch).toBeChecked();

        await realClick(diarySwitch.locator(".."));

        await expect(diarySwitch)
            .not.toBeChecked();

        await realClick(editor.locator(
            "[data-re-back]"
        ));

        await expect(editor).toHaveCount(0);

        expect((await reviewState()).reviews[KEY])
            .toEqual(excluded);

        expect((await reviewState()).drafts?.[KEY])
            .toBeUndefined();

        await expect(diaryTitle(EDITED_TITLE))
            .toHaveCount(0);

        pass("Reverted unsaved inclusion change preserves excluded state without draft");

        // Restore integration while the same
        // original diary is still open.

        await realClick(reviewAction);

        await saveInclusion(true);

        const restored = await verifyIntegration(
            true,EDITED_TITLE,EDITED_TEXT
        );

        expect(restored.note)
            .toEqual(updated.note);

        expect(restored.film.id).toBe(first.film.id);

        await closeCard();

        await expect(diaryPage).toBeVisible();

        await verifyOpenDiary();

        await expect(diaryTitle(EDITED_TITLE))
            .toBeVisible();

        pass("Restoring integration restores exact review in same open diary");

        await realClick(diaryPage.locator(
            '[data-source="watched"]'
        ));

        await expect(diaryPage.locator(
            '[data-source="watched"]'
        )).toHaveAttribute("aria-pressed","true");

        await expect(diaryEntries.locator(
            `button[data-film-select="${ID}"]:visible`
        )).toHaveCount(1);

        await expect(diaryEntries).toContainText(
            expected.title
        );

        expect(await state()).toEqual(afterViewing);

        await realClick(diaryTab);

        await verifyOpenDiary();

        await expect(diaryTitle(EDITED_TITLE))
            .toHaveCount(1);

        pass("Watched and notes tabs preserve independent viewing and review records");

        await realClick(diaryPage.locator(
            ".kg-diary-header [data-back]"
        ));

        await expect(diaryPage).toHaveCount(0);

        await expect(profile).toBeVisible();

        await openReviews();

        await expect(reviewTotal).toHaveText("2");

        await expect(targetReview).toHaveCount(1);
        await expect(targetReview).toContainText(
            EDITED_TITLE
        );

        await expect(otherReview).toBeVisible();

        await realClick(targetReview);

        await expect(reader).toBeVisible();

        await expect(readerContent).toContainText(
            EDITED_TEXT
        );

        await realClick(reader.locator(
            "[data-rv-reader-back]"
        ));

        await expect(reader).toHaveCount(0);

        await realClick(reviewsPage.locator(
            "[data-rv-back]"
        ));

        await expect(reviewsPage).toHaveCount(0);

        pass("Personal review collection retains exact restored review and independent entry");

        const finalState = await state();

        expect(finalState).toEqual(afterViewing);

        expect(await favorites())
            .toEqual(initialFavorites);

        expect(await subscriptions())
            .toEqual(initialSubscriptions);

        await expectUnrelatedPreserved(initial);

        const independentFinal = (
            await reviewEntries()
        ).find(row =>
            Number(row.film.id) === OTHER
        );

        expect(independentFinal)
            .toEqual(independentReview);

        expect(diarySequence)
            .toEqual([1,1,0,1]);

        expect(savedCountSequence)
            .toEqual([2,2,2,2]);

        const eventLog = await page.evaluate(() =>
            window.__ft0501662DiaryEvents
        );

        expect(eventLog.length)
            .toBeGreaterThanOrEqual(3);

        expect(eventLog.every(event =>
            event.key === KEY &&
            event.diaryOpen &&
            event.sameDiary &&
            event.movieOpen &&
            event.profileOpen
        )).toBe(true);

        const transitions = [];

        for (const event of eventLog) {
            if (
                transitions.at(-1) !== event.included
            ) {
                transitions.push(event.included);
            }
        }

        expect(transitions)
            .toEqual([true,false,true]);

        const sameDocument = await page.evaluate(() =>
            window.__ft0501662Document ===
                "original-review-document"
        );

        expect(sameDocument).toBe(true);

        expect(errors).toEqual([]);

        const finalReviewState = await reviewState();

        console.log(
            "CROSS_SECTION_DIARY_EVIDENCE:",
            JSON.stringify({
                target: ID,
                unrelated: OTHER,
                reviewKey: KEY,
                diarySequence,
                savedCountSequence,
                stateTransitions: transitions,
                events: eventLog,
                finalReviewIds: await reviewIds(),
                finalReviewKeys: Object.keys(
                    finalReviewState.reviews
                ),
                finalDraftKeys: Object.keys(
                    finalReviewState.drafts || {}
                ),
                finalDiaryIncluded:
                    restored.note.diary,
                finalWatched:
                    ids(finalState.watched),
                finalBookmarks:
                    numbers(finalState.bookmarks),
                sameDocument,
                sameOpenDiary:
                    eventLog.every(event =>
                        event.sameDiary
                    ),
                userStatePreserved:
                    JSON.stringify(finalState) ===
                    JSON.stringify(afterViewing),
                independentReviewPreserved:
                    JSON.stringify(independentFinal) ===
                    JSON.stringify(independentReview),
                favoritesPreserved:
                    JSON.stringify(await favorites()) ===
                    JSON.stringify(initialFavorites),
                subscriptionsPreserved:
                    JSON.stringify(await subscriptions()) ===
                    JSON.stringify(initialSubscriptions)
            })
        );

        pass("Diary integration lifecycle preserves all independent data without reload or JavaScript errors");

        expect(checks).toBe(10);

        console.log(
            "MOVIE_CARD_CROSS_SECTION_DIARY_CHECKS: " +
            checks
        );

        console.log(
            "RESULT: MOVIE_CARD_CROSS_SECTION_DIARY_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
