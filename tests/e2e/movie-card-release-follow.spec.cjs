"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card direct release follow action",
async ({page, context}) => {

    test.setTimeout(120000);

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

    async function chooseLead(index) {
        const choices = settings.locator(
            'input[name="lead"]'
        );

        await expect(choices).toHaveCount(4);

        const input = choices.nth(index);
        const value = Number(await input.getAttribute(
            "value"
        ));

        expect(Number.isFinite(value)).toBe(true);

        await input.locator("..").click();

        await expect(input).toBeChecked();

        return value;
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

        await expect(settings.locator(
            'input[name="lead"]:checked'
        )).toHaveValue(String(options.lead));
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

        await expect(settings.locator(
            ".kg-rs-state"
        )).toContainText("Отслеживание выключено");

        expect(await subscriptions()).toEqual({});

        pass("Real follow button opens correct settings");

        await setSwitch("releases", true);
        await setSwitch("trailers", false);
        await chooseLead(2);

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

        await expect(settings.locator(
            'input[name="lead"]').first()
        ).toBeDisabled();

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

        const firstLead = await chooseLead(2);

        const firstOptions = {
            releases: true,
            trailers: false,
            includeCalendar: true,
            lead: firstLead
        };

        await submit.click();

        await expect(settings).toHaveCount(0);
        await expectFollow(true);

        pass("Saving settings activates real follow button");

        const first = await expectSettings(
            firstOptions
        );

        await expectCalendar(true);

        expect(first.trailerSince).toBeNull();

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

        await openRemoval();

        await removal.locator(
            "[data-removal-cancel]"
        ).click();

        await expect(removal).toHaveCount(0);

        await expectFollow(true);

        expect((await expectSettings(
            firstOptions
        )).followedAt).toBe(first.followedAt);

        pass("Cancelling follow removal preserves subscription");

        await openRemoval();

        await removal.locator(
            "[data-removal-settings]"
        ).click();

        await expect(removal).toHaveCount(0);
        await expect(settings).toBeVisible();

        await expect(settings.locator(
            ".kg-rs-project h2"
        )).toHaveText(expected.title);

        await expectFormSettings(firstOptions);

        await expect(settings.locator(
            ".kg-rs-state"
        )).toContainText("Вы следите за проектом");

        pass("Active follow settings reopen through confirmation");

        await setSwitch("calendar", false);

        const editedLead = await chooseLead(3);

        expect(editedLead).not.toBe(firstLead);

        const editedOptions = {
            ...firstOptions,
            includeCalendar: false,
            lead: editedLead
        };

        await submit.click();

        await expect(settings).toHaveCount(0);
        await expectFollow(true);

        const edited = await expectSettings(
            editedOptions
        );

        expect(edited.followedAt)
            .toBe(first.followedAt);

        await expectCalendar(false);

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

        await openRemoval();

        await removal.locator(
            "[data-removal-confirm]"
        ).click();

        await expect(removal).toHaveCount(0);
        await expectFollow(false);
        await expectCalendar(false);

        expect(await subscriptions()).toEqual({});

        await expectIndependent(
            initial, protectedFavorites
        );

        pass("Confirmed removal affects only release subscription");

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

        await submit.click();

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
