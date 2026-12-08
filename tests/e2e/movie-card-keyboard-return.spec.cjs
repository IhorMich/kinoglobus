"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card keyboard return",
async ({page, context}) => {

    test.setTimeout(120000);

    const ID = 910001;
    const TITLE = "Итальянский фронтир";
    const VIDEO_KEY = "FIX00000001";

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

    const network = await installHttpMock(
        context, {mock}
    );

    await page.addInitScript(origin => {
        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        window.__ft0501582EscapeEvents = [];

        window.addEventListener(
            "keydown",
            event => {
                if (event.key !== "Escape") return;

                const dialog = [
                    ...document.querySelectorAll(
                        "dialog[open]"
                    )
                ].at(-1);

                window.__ft0501582EscapeEvents.push({
                    trusted: event.isTrusted,
                    filmDialog:
                        !!dialog?.matches(
                            ".kg-film-dialog"
                        ),
                    activeFrames:
                        dialog?.querySelectorAll(
                            "iframe.kg-trailer-frame"
                        ).length ?? 0
                });
            },
            {
                capture: true,
                passive: true
            }
        );
    }, LOCAL_ORIGIN);

    const search = page.locator(
        "#kg-global-search"
    );

    const input = search.locator(
        'input[type="search"]'
    );

    const result = search.locator(
        "[data-kgs-item]"
    ).and(search.getByRole("button", {
        name: "Открыть фильм " + TITLE,
        exact: true
    }));

    const dialog = page.locator(
        "dialog.kg-film-dialog[open]"
    );

    const card = dialog.locator(
        `.kg-film-detail[data-selected-film="${ID}"]`
    );

    const frame = card.locator(
        "iframe.kg-trailer-frame"
    );

    const allFrames = page.locator(
        ".kg-film-detail iframe.kg-trailer-frame"
    );

    const player = card.locator(
        ':scope > [data-film-part="trailer"]'
    );

    const play = player.locator(
        '[data-trailer-action="play"]'
    );

    const closePlayer = player.locator(
        '[data-trailer-action="close"]'
    );

    const escapeEvents = () => page.evaluate(() =>
        window.__ft0501582EscapeEvents
    );

    const searchState = () => search.evaluate(root => ({
        query: root.querySelector(
            'input[type="search"]'
        ).value,
        results: [
            ...root.querySelectorAll(
                "[data-kgs-item]"
            )
        ].map(node => ({
            index: node.getAttribute(
                "data-kgs-item"
            ),
            label: node.getAttribute(
                "aria-label"
            )
        }))
    }));

    const userState = () => page.evaluate(() =>
        Object.fromEntries([
            "watched",
            "seen",
            "visited",
            "lastCC",
            "kgBookmarks",
            "kgBookmarkFilms",
            "kgCinemaDiaryNotes",
            "kgCinemaDiaryDrafts",
            "kgReviews.v1",
            "kg.releaseFollows.v1"
        ].map(key => [
            key,
            localStorage.getItem(key)
        ]))
    );

    const favorites = () => page.evaluate(() =>
        window.KGFavorites.list()
    );

    async function expectCard() {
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
        )).toHaveText(TITLE);

        expect(await card.evaluate(element =>
            window.KGFilmCard.modelFor(element).id
        )).toBe(ID);
    }

    async function expectReturned(
        opener, initialSearch
    ) {
        // Require complete DOM cleanup, not
        // merely removal of the open attribute.

        await expect(page.locator(
            "dialog.kg-film-dialog"
        )).toHaveCount(0);

        await expect(search).toBeVisible();
        await expect(input).toHaveValue(TITLE);

        await expect.poll(
            searchState
        ).toEqual(initialSearch);

        await expect(opener).toBeVisible();
        await expect(opener).toBeFocused();
    }

    try {
        const response = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(page.locator(
            "#kg-launch-splash"
        )).toHaveCount(0, {
            timeout: 15000
        });

        await page.waitForFunction(() =>
            typeof window.KGFilmCard?.modelFor
                === "function" &&
            typeof window.KGFavorites?.list
                === "function"
        );

        const searchOpener = page.locator(
            "[data-kg-search-open]:visible"
        ).first();

        await searchOpener.click();

        await expect(search).toBeVisible();

        await input.fill(TITLE);

        await expect(result).toHaveCount(1);
        await expect(result).toBeVisible();

        const resultIndex =
            await result.getAttribute(
                "data-kgs-item"
            );

        expect(resultIndex).toMatch(/^\d+$/);

        const info = search.locator(
            `[data-kgs-details="${resultIndex}"]`
        );

        await expect(info).toHaveCount(1);
        await expect(info).toBeVisible();

        const initialSearch = await searchState();
        const initialUserState = await userState();
        const initialFavorites = await favorites();

        // First path: normal result button.

        await result.click();

        await expectCard();

        await expect(dialog.locator(
            "[data-kg-film-back]"
        )).toBeFocused();

        await expect(allFrames).toHaveCount(0);

        const firstDialog =
            await dialog.elementHandle();

        await page.keyboard.press("Escape");

        await expect(dialog).toHaveCount(0);

        await expect.poll(() =>
            firstDialog.evaluate(element =>
                element.isConnected
            )
        ).toBe(false);

        expect(await escapeEvents()).toEqual([{
            trusted: true,
            filmDialog: true,
            activeFrames: 0
        }]);

        pass("Trusted Escape closes movie card and removes dialog");

        await expect(search).toBeVisible();

        await expect(input).toHaveValue(TITLE);

        await expect.poll(
            searchState
        ).toEqual(initialSearch);

        pass("Escape preserves exact search query and result identities");

        await expect(result).toBeFocused();

        pass("Escape restores focus to original movie result");

        // Second path: the separate information button.

        await info.click();

        await expectCard();

        const secondDialog =
            await dialog.elementHandle();

        expect(await secondDialog.evaluate(
            (node, previous) => node !== previous,
            firstDialog
        )).toBe(true);

        await expect.poll(() =>
            card.evaluate(element =>
                window.KGFilmCard.modelFor(element)
                    ._trailerStatus
            )
        ).toBe("ready");

        expect(await card.evaluate(element =>
            window.KGFilmCard.modelFor(element)
                ._trailer.key
        )).toBe(VIDEO_KEY);

        await expect(allFrames).toHaveCount(0);

        await expect(play).toBeVisible();

        pass("Information button reopens fresh card without autoplay");

        // Actual production play button.

        await play.scrollIntoViewIfNeeded();
        await play.click();

        await expect(frame).toHaveCount(1);
        await expect(frame).toBeVisible();
        await expect(allFrames).toHaveCount(1);

        await expect(closePlayer).toBeFocused();

        const playerURL = new URL(
            await frame.getAttribute("src")
        );

        expect(playerURL.origin).toBe(
            "https://www.youtube-nocookie.com"
        );

        expect(playerURL.pathname).toBe(
            `/embed/${VIDEO_KEY}`
        );

        await expect.poll(() =>
            network.getJournal().some(entry =>
                entry.origin === playerURL.origin &&
                entry.outcome === "blocked"
            )
        ).toBe(true);

        const activeFrame = await frame.elementHandle();

        // Escape is sent while the player is still
        // connected. No explicit stop or close call.

        expect(await activeFrame.evaluate(
            element => element.isConnected
        )).toBe(true);

        await page.keyboard.press("Escape");

        await expect(dialog).toHaveCount(0);

        expect(await escapeEvents()).toEqual([
            {
                trusted: true,
                filmDialog: true,
                activeFrames: 0
            },
            {
                trusted: true,
                filmDialog: true,
                activeFrames: 1
            }
        ]);

        pass("Trusted Escape closes movie card with active trailer");

        await expect(allFrames).toHaveCount(0);

        await expect.poll(() =>
            activeFrame.evaluate(element =>
                element.isConnected
            )
        ).toBe(false);

        await expect.poll(() =>
            secondDialog.evaluate(element =>
                element.isConnected
            )
        ).toBe(false);

        pass("Escape releases active player and detached dialog resources");

        await expectReturned(
            info, initialSearch
        );

        pass("Escape restores exact information opener and search context");

        expect(await userState())
            .toEqual(initialUserState);

        expect(await favorites())
            .toEqual(initialFavorites);

        expect(errors).toEqual([]);

        console.log(
            "KEYBOARD_RETURN_EVIDENCE:",
            JSON.stringify({
                movieId: ID,
                query: TITLE,
                escapeEvents: await escapeEvents(),
                searchPreserved:
                    JSON.stringify(await searchState()) ===
                    JSON.stringify(initialSearch),
                resultCount:
                    initialSearch.results.length,
                infoFocusRestored:
                    await info.evaluate(node =>
                        node === document.activeElement
                    ),
                finalMovieDialogs:
                    await page.locator(
                        "dialog.kg-film-dialog"
                    ).count(),
                finalActiveFrames:
                    await allFrames.count(),
                userStatePreserved:
                    JSON.stringify(await userState()) ===
                    JSON.stringify(initialUserState),
                favoritesPreserved:
                    JSON.stringify(await favorites()) ===
                    JSON.stringify(initialFavorites)
            })
        );

        pass("Keyboard return preserves user data without JavaScript errors");

        expect(checks).toBe(8);

        console.log(
            "MOVIE_CARD_KEYBOARD_RETURN_CHECKS: " +
            checks
        );

        console.log(
            "RESULT: MOVIE_CARD_KEYBOARD_RETURN_PASS"
        );

    } finally {
        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
