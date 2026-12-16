"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card direct review action",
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
            "ft0501561Initialized"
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
            "ft0501561Initialized", "1"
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

    const KEY = `film:${ID}`;
    const OTHER_KEY = `film:${OTHER}`;

    const review = card.locator(
        "[data-review-action]"
    );

    const editor = page.locator(
        "#kg-review-editor[open]"
    );

    const heading = editor.locator(
        "#kg-re-heading"
    );

    const text = editor.locator(
        "#kg-re-body"
    );

    const rating = editor.locator(
        "#kg-re-rating"
    );

    const spoiler = editor.locator(
        'input[name="spoiler"]'
    );

    const diaryOption = editor.locator(
        'input[name="diary"]'
    );

    const shareOption = editor.locator(
        'input[name="shareCard"]'
    );

    const saveButton = editor.locator(
        'header button[type="submit"]'
    );

    const TAG = "Визуальный восторг";
    const TITLE = "Тестовая рецензия MOVEN";
    const TEXT = "Выразительная режиссура и сильная атмосфера.";
    const DRAFT_TEXT = TEXT + " Продолжение черновика.";
    const EDITED_TITLE = "Обновлённая рецензия MOVEN";
    const EDITED_TEXT = TEXT + " Итоговая редакция.";

    const records = () => page.evaluate(() => {
        const data = JSON.parse(
            localStorage.getItem("kgReviews.v1") || "{}"
        );

        return {
            reviews: data.reviews || {},
            drafts: data.drafts || {}
        };
    });

    const favorite = card.locator(
        `[data-kg-favorite="${ID}"]`
    );

    const favorites = () => page.evaluate(() =>
        window.KGFavorites.list()
    );

    const follows = () => page.evaluate(() =>
        JSON.parse(
            localStorage.getItem(
                "kg.releaseFollows.v1"
            ) || "{}"
        )
    );

    async function expectReviewLabel(label) {
        await expect(review).toHaveCount(1);
        await expect(review).toBeVisible();

        await expect(review.locator(
            "[data-review-label]"
        )).toHaveText(label);
    }

    async function openReview(label) {
        await expectReviewLabel(label);

        await review.click();

        await expect(editor).toHaveCount(1);
        await expect(editor).toBeVisible();

        await expect(editor.locator(
            ".kg-re-film-info strong"
        )).toHaveText(expected.title);

        await expect(dialog).toHaveCount(1);
    }

    async function closeReview() {
        await editor.locator(
            "[data-re-back]"
        ).click();

        await expect(editor).toHaveCount(0);
        await expect(dialog).toHaveCount(1);
        await expect(card).toBeVisible();
    }

    async function setCheckbox(input, enabled) {
        if (await input.isChecked() !== enabled) {
            await input.locator("..").click();
        }

        if (enabled) {
            await expect(input).toBeChecked();
        } else {
            await expect(input).not.toBeChecked();
        }
    }

    async function expectRecord(record, title, body) {
        expect(record).toBeTruthy();

        expect(record.film.id).toBe(ID);
        expect(record.film.title).toBe(expected.title);

        expect(record.film.media_type).toBe("movie");

        expect(record.note.title).toBe(title);
        expect(record.note.text).toBe(body);

        // UI uses 0-10, storage uses the 0-5 scale.
        expect(record.note.rating).toBe(4.25);

        expect(record.note.spoiler).toBe(true);
        expect(record.note.tags).toContain(TAG);

        expect(record.note.viewFormat).toBe("4K");
        expect(record.note.audio).toBe("Оригинал");

        expect(record.note.viewingDate)
            .toMatch(/^\d{4}-\d{2}-\d{2}$/);

        expect(record.note.diary).toBe(true);
        expect(record.note.shareCard).toBe(false);

        expect(Number.isFinite(
            Date.parse(record.updatedAt)
        )).toBe(true);
    }

    async function expectFields(title, body) {
        await expect(heading).toHaveValue(title);
        await expect(text).toHaveValue(body);
        await expect(rating).toHaveValue("8.5");

        await expect(spoiler).toBeChecked();
        await expect(diaryOption).toBeChecked();
        await expect(shareOption).not.toBeChecked();

        await expect(editor.locator(
            `[data-re-tag="${TAG}"]`
        )).toHaveAttribute("aria-pressed", "true");

        await expect(editor.locator(
            'input[name="viewFormat"]'
        )).toHaveValue("4K");

        await expect(editor.locator(
            'input[name="audio"]'
        )).toHaveValue("Оригинал");
    }

    async function expectUnrelatedReview(reference) {
        const current = await records();

        expect(current.reviews[OTHER_KEY])
            .toEqual(reference);

        expect(current.drafts[OTHER_KEY])
            .toBeUndefined();
    }

    try {
        // An unrelated review is test setup only.
        // Every target review action uses real UI.

        await page.addInitScript(
            ({origin, other, key}) => {
                if (location.origin !== origin) return;

                if (localStorage.getItem(
                    "kgReviews.v1"
                ) !== null) return;

                localStorage.setItem(
                    "kgReviews.v1",
                    JSON.stringify({
                        reviews: {
                            [key]: {
                                film: {
                                    ...other,
                                    media_type: "movie"
                                },
                                note: {
                                    title: "Independent review",
                                    text: "Protected review record",
                                    rating: 4,
                                    diary: false
                                },
                                updatedAt:
                                    "2026-01-01T12:00:00.000Z"
                            }
                        },
                        drafts: {}
                    })
                );
            },
            {
                origin: LOCAL_ORIGIN,
                other,
                key: OTHER_KEY
            }
        );

        const pageResponse = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(pageResponse.status()).toBe(200);

        await waitReady();
        await openCard();

        await page.waitForFunction(() =>
            typeof window.KGReviews?.entries
                === "function" &&
            typeof window.KGReviews?.diaryEntries
                === "function"
        );

        const initial = await state();
        const initialReviews = await records();

        const protectedReview =
            initialReviews.reviews[OTHER_KEY];

        expect(protectedReview).toBeTruthy();

        expect(initialReviews.reviews[KEY])
            .toBeUndefined();

        expect(initialReviews.drafts[KEY])
            .toBeUndefined();

        await expectWatched(false);

        await expect(review).toHaveCount(1);
        await expect(review).toBeHidden();

        pass("New review action hidden for unwatched movie");

        // Establish independent favorite state.

        await favorite.click();

        await expect(favorite).toHaveAttribute(
            "aria-pressed", "true"
        );

        const protectedFavorites = await favorites();
        const protectedFollows = await follows();

        expect(protectedFavorites.map(
            item => Number(item.id)
        )).toEqual([ID]);

        // Confirm the viewing through real card UI.

        await watched.click();

        await expect(sheet).toBeVisible();

        await expect(sheet.locator(
            "#kg-vn-title"
        )).toContainText(expected.title);

        await sheet.locator(
            '[data-date-preset="today"]'
        ).click();

        await sheet.locator(
            'button[type="submit"]'
        ).click();

        await expect(sheet).toHaveCount(0);

        await expectWatched(true);

        await expectReviewLabel(
            "Написать рецензию"
        );

        const viewingState = await state();

        expect(ids(viewingState.watched))
            .toEqual([ID, OTHER]);

        expect(viewingState.diary[ID])
            .toBeTruthy();

        expect(await records())
            .toEqual(initialReviews);

        pass("Confirmed viewing enables real review action");

        await openReview("Написать рецензию");

        await expect(editor.locator(
            "#kg-re-title"
        )).toHaveText("Новая рецензия");

        await expect(heading).toHaveValue("");
        await expect(text).toHaveValue("");

        await expect(editor.locator(
            'input[name="viewingDate"]'
        )).toHaveValue(viewingState.diary[ID].date);

        pass("Review editor opens with correct movie and viewing date");

        await saveButton.click();

        await expect(editor).toBeVisible();

        await expect(editor.locator(
            "[data-re-status]"
        )).toHaveText("Добавьте текст рецензии.");

        expect(await records())
            .toEqual(initialReviews);

        pass("Empty review cannot be saved");

        await closeReview();

        await expectReviewLabel(
            "Написать рецензию"
        );

        expect(await records())
            .toEqual(initialReviews);

        pass("Closing unchanged editor creates no records");

        await openReview("Написать рецензию");

        await heading.fill(TITLE);
        await text.fill(TEXT);
        await rating.fill("8.5");

        await setCheckbox(spoiler, true);
        await setCheckbox(diaryOption, true);
        await setCheckbox(shareOption, false);

        const tag = editor.locator(
            `[data-re-tag="${TAG}"]`
        );

        if (await tag.getAttribute(
            "aria-pressed"
        ) !== "true") {
            await tag.click();
        }

        await editor.locator(
            'input[name="viewFormat"]'
        ).fill("4K");

        await editor.locator(
            'input[name="audio"]'
        ).fill("Оригинал");

        // Wait for actual autosave evidence.
        // No fixed sleep or direct storage mutation.

        await expect.poll(async () =>
            (await records()).drafts[KEY]?.note.audio
        ).toBe("Оригинал");

        await expect(editor.locator(
            "[data-re-auto]"
        )).toHaveText("Автосохранено");

        let current = await records();

        await expectRecord(
            current.drafts[KEY], TITLE, TEXT
        );

        expect(current.reviews[KEY])
            .toBeUndefined();

        await expectUnrelatedReview(
            protectedReview
        );

        pass("Autosave creates correct independent review draft");

        await closeReview();

        await expectReviewLabel(
            "Продолжить черновик"
        );

        current = await records();

        await expectRecord(
            current.drafts[KEY], TITLE, TEXT
        );

        expect(current.reviews[KEY])
            .toBeUndefined();

        pass("Closing changed editor preserves draft only");

        await reloadCard();

        await expectWatched(true);

        await openReview("Продолжить черновик");

        await expectFields(TITLE, TEXT);

        pass("Review draft and all fields survive reload");

        await text.fill(DRAFT_TEXT);

        await editor.locator(
            "[data-re-draft]"
        ).click();

        await expect(editor).toHaveCount(0);

        await expectReviewLabel(
            "Продолжить черновик"
        );

        current = await records();

        await expectRecord(
            current.drafts[KEY], TITLE, DRAFT_TEXT
        );

        expect(current.reviews[KEY])
            .toBeUndefined();

        pass("Explicit draft save preserves updated content");

        await reloadCard();

        await openReview("Продолжить черновик");

        await expectFields(TITLE, DRAFT_TEXT);

        await saveButton.click();

        await expect(editor).toHaveCount(0);

        await expectReviewLabel(
            "Редактировать рецензию"
        );

        current = await records();

        const saved = current.reviews[KEY];

        await expectRecord(
            saved, TITLE, DRAFT_TEXT
        );

        expect(current.drafts[KEY])
            .toBeUndefined();

        expect(Object.keys(current.reviews).sort())
            .toEqual([KEY, OTHER_KEY].sort());

        pass("Saving review promotes draft and removes draft record");

        const diaryReview = await page.evaluate(id =>
            window.KGReviews.diaryEntries().find(
                row => Number(row.film.id) === id
            ), ID
        );

        expect(diaryReview).toBeTruthy();
        expect(diaryReview.review).toBe(true);

        expect(diaryReview.note.title).toBe(TITLE);
        expect(diaryReview.note.text).toBe(DRAFT_TEXT);

        expect(diaryReview.note.rating).toBe(4.25);

        expect(await state()).toEqual(viewingState);

        pass("Saved review joins diary without replacing viewing record");

        await reloadCard();

        await openReview(
            "Редактировать рецензию"
        );

        await expectFields(TITLE, DRAFT_TEXT);

        expect((await records()).reviews[KEY])
            .toEqual(saved);

        pass("Saved review metadata survives reload");

        await closeReview();

        current = await records();

        expect(current.reviews[KEY])
            .toEqual(saved);

        expect(current.drafts[KEY])
            .toBeUndefined();

        await expectReviewLabel(
            "Редактировать рецензию"
        );

        pass("Closing unchanged saved review creates no draft");

        await openReview(
            "Редактировать рецензию"
        );

        await text.fill(EDITED_TEXT);

        await expect.poll(async () =>
            (await records()).drafts[KEY]?.note.text
        ).toBe(EDITED_TEXT);

        await expect(editor.locator(
            "[data-re-auto]"
        )).toHaveText("Автосохранено");

        current = await records();

        expect(current.reviews[KEY])
            .toEqual(saved);

        await expectRecord(
            current.drafts[KEY],
            TITLE,
            EDITED_TEXT
        );

        pass("Autosaved edit does not replace published local review");

        // Restore the original text before closing.
        // The intermediate autosaved draft must clear.

        await text.fill(DRAFT_TEXT);

        await closeReview();

        current = await records();

        expect(current.reviews[KEY])
            .toEqual(saved);

        expect(current.drafts[KEY])
            .toBeUndefined();

        await expectReviewLabel(
            "Редактировать рецензию"
        );

        pass("Reverting edit clears intermediate draft");

        await openReview(
            "Редактировать рецензию"
        );

        await heading.fill(EDITED_TITLE);
        await text.fill(EDITED_TEXT);

        await saveButton.click();

        await expect(editor).toHaveCount(0);

        current = await records();

        const edited = current.reviews[KEY];

        await expectRecord(
            edited,
            EDITED_TITLE,
            EDITED_TEXT
        );

        expect(current.drafts[KEY])
            .toBeUndefined();

        expect(Object.keys(current.reviews).sort())
            .toEqual([KEY, OTHER_KEY].sort());

        await expectUnrelatedReview(
            protectedReview
        );

        pass("Saving edited review updates same movie identity");

        await reloadCard();

        await expectWatched(true);

        await expect(bookmark).toHaveAttribute(
            "aria-pressed", "false"
        );

        await expect(favorite).toHaveAttribute(
            "aria-pressed", "true"
        );

        await openReview(
            "Редактировать рецензию"
        );

        await expectFields(
            EDITED_TITLE,
            EDITED_TEXT
        );

        await closeReview();

        const finalReviews = await records();
        const finalState = await state();

        expect(finalReviews.reviews[KEY])
            .toEqual(edited);

        expect(finalReviews.drafts)
            .toEqual({});

        expect(finalState).toEqual(viewingState);

        expect(await favorites())
            .toEqual(protectedFavorites);

        expect(await follows())
            .toEqual(protectedFollows);

        await expectUnrelatedReview(
            protectedReview
        );

        await expectUnrelatedPreserved(initial);

        const finalDiary = await page.evaluate(id =>
            window.KGReviews.diaryEntries().find(
                row => Number(row.film.id) === id
            ), ID
        );

        expect(finalDiary.note.title)
            .toBe(EDITED_TITLE);

        expect(finalDiary.note.text)
            .toBe(EDITED_TEXT);

        console.log(
            "REVIEW_ACTION_EVIDENCE:",
            JSON.stringify({
                target: ID,
                unrelated: OTHER,
                reviewKey: KEY,
                finalReviewKeys:
                    Object.keys(finalReviews.reviews).sort(),
                finalDraftKeys:
                    Object.keys(finalReviews.drafts).sort(),
                movieId: edited.film.id,
                movieTitle: edited.film.title,
                mediaType: edited.film.media_type,
                rating: edited.note.rating,
                title: edited.note.title,
                text: edited.note.text,
                spoiler: edited.note.spoiler,
                tags: edited.note.tags,
                diary: edited.note.diary,
                viewFormat: edited.note.viewFormat,
                audio: edited.note.audio,
                finalWatched: ids(finalState.watched),
                finalBookmarks:
                    numbers(finalState.bookmarks),
                finalFavoriteIds:
                    (await favorites()).map(
                        item => Number(item.id)
                    ),
                unrelatedReviewPreserved:
                    JSON.stringify(
                        finalReviews.reviews[OTHER_KEY]
                    ) === JSON.stringify(
                        protectedReview
                    ),
                viewingDiaryPreserved:
                    JSON.stringify(finalState.diary) ===
                    JSON.stringify(viewingState.diary),
                releaseFollowsPreserved:
                    JSON.stringify(await follows()) ===
                    JSON.stringify(protectedFollows)
            })
        );

        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);

        pass("Final review persists independently after reload");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(18);

        console.log(
            "MOVIE_CARD_REVIEW_CHECKS: " + checks
        );

        console.log(
            "RESULT: MOVIE_CARD_REVIEW_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
