"use strict";

const {test, expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock, LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const {createCatalogHttpMock} =
    require("../helpers/tmdb-http-routes.cjs");

test("FT-05.01 Movie card content and identity",
async ({page, context}) => {

    test.setTimeout(120000);

    const ID = 910001;
    const SEARCH_TITLE = "Итальянский фронтир";

    const errors = [];
    const detailRequests = [];

    let checks = 0;

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    const base = createCatalogHttpMock();

    const fixtureURL = new URL(
        `https://api.themoviedb.org/3/movie/${ID}`
    );

    fixtureURL.search = new URLSearchParams({
        api_key: "moven-test-key",
        language: "ru-RU"
    });

    const fixtureResponse = await base.dispatch({
        url: fixtureURL.href,
        method: "GET",
        headers: {}
    });

    expect(fixtureResponse.status).toBe(200);

    const expected =
        typeof fixtureResponse.body === "string"
        ? JSON.parse(fixtureResponse.body)
        : fixtureResponse.body;

    expect(expected.id).toBe(ID);
    expect(expected.title).toBeTruthy();
    expect(expected.overview).toBeTruthy();
    expect(expected.release_date).toMatch(/^\d{4}/);
    expect(expected.runtime).toBeGreaterThan(0);
    expect(expected.vote_average).toBeGreaterThan(0);
    expect(expected.vote_count).toBeGreaterThan(0);

    console.log("CONTROL_FIXTURE:", JSON.stringify({
        id: expected.id,
        title: expected.title,
        original_title: expected.original_title,
        release_date: expected.release_date,
        runtime: expected.runtime,
        vote_average: expected.vote_average,
        vote_count: expected.vote_count,
        poster_path: expected.poster_path,
        genres: expected.genres,
        production_countries: expected.production_countries,
        overview: expected.overview
    }, null, 2));

    const mock = {
        async dispatch(input) {
            const url = new URL(input.url);
            const response = await base.dispatch(input);

            if (url.pathname === `/3/movie/${ID}`) {
                detailRequests.push({
                    path: url.pathname,
                    language: url.searchParams.get("language"),
                    status: response.status
                });
            }

            return response;
        }
    };

    await installHttpMock(context, {mock});

    await page.addInitScript(origin => {
        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.removeItem("kgSearchHistory.v1");

    }, LOCAL_ORIGIN);

    try {
        const response = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0, {timeout: 15000});

        const search = page.locator("#kg-global-search");

        await page.locator(
            "[data-kg-search-open]:visible"
        ).first().click();

        await expect(search).toBeVisible();

        pass("Global search opened");

        const input = search.locator(
            'input[type="search"]'
        );

        await input.fill(SEARCH_TITLE);

        const results = search.locator(
            "[data-kgs-item]"
        );

        const opener = results.and(
            search.getByRole("button", {
                name: "Открыть фильм " + SEARCH_TITLE,
                exact: true
            })
        );

        await expect(opener).toHaveCount(1, {
            timeout: 15000
        });

        await expect(opener).toBeVisible();

        const index = await opener.getAttribute(
            "data-kgs-item"
        );

        expect(index).toMatch(/^\d+$/);

        const info = search.locator(
            `[data-kgs-details="${index}"]`
        );

        await expect(info).toHaveCount(1);
        await expect(info).toBeVisible();

        await expect(info).toHaveAccessibleName(
            "Открыть фильм " + SEARCH_TITLE
        );

        console.log(
            "SEARCH_CONTROL_DIAGNOSTICS:",
            JSON.stringify({
                mainResults: await opener.count(),
                matchingInfoButtons: await info.count(),
                resultIndex: index
            }, null, 2)
        );

        pass("Exact controlled movie found");

        await opener.click();

        const dialog = page.locator(
            "dialog.kg-film-dialog[open]"
        );

        const card = dialog.locator(
            `.kg-film-detail[data-selected-film="${ID}"]`
        );

        await expect(dialog).toHaveCount(1);
        await expect(dialog).toBeVisible();
        await expect(card).toHaveCount(1);
        await expect(card).toBeVisible();

        expect(await card.evaluate(el =>
            el.classList.contains("kg-series-detail")
        )).toBe(false);

        pass("Correct movie card identity");

        await expect.poll(
            () => detailRequests.some(
                request => request.status === 200
            ),
            {timeout: 15000}
        ).toBe(true);

        await expect.poll(
            () => card.evaluate(element =>
                window.KGFilmCard.modelFor(element)
                    ?._detailsLoaded
            ),
            {timeout: 15000}
        ).toBe(true);

        pass("Movie details hydrated");

        await expect(
            card.locator("[data-kg-film-title]")
        ).toHaveText(expected.title);

        pass("Exact movie title");

        const description = card.locator(
            "[data-kg-film-description]"
        );

        await expect(description).toBeVisible();

        await expect(
            description.locator("p")
        ).toContainText(expected.overview);

        pass("Exact movie description");

        const summary = card.locator(
            '[data-film-part="summary"]'
        );

        await expect(summary).toContainText(
            expected.release_date.slice(0, 4)
        );

        await expect(summary).toContainText(
            `${expected.runtime} мин`
        );

        pass("Correct year and runtime");

        const rating = card.locator(
            "[data-kg-film-rating]"
        );

        const votes = new Intl.NumberFormat("ru", {notation:"compact", maximumFractionDigits:1}).format(expected.vote_count);

        await expect(rating).toContainText(
            `${new Intl.NumberFormat("ru", {minimumFractionDigits:1, maximumFractionDigits:1}).format(expected.vote_average)} TMDB`
        );

        await expect(rating).toContainText(
            `(${votes})`
        );

        pass("Correct TMDB rating and vote count");

        await expect(
            card.locator(".kg-film-detail-poster")
        ).toHaveCount(1);

        await expect(
            card.locator(".kg-film-detail-poster")
        ).toBeVisible();

        pass("Movie poster container visible");

        const actions = card.locator(
            "[data-kg-film-actions]"
        );

        await expect(actions).toBeVisible();

        await expect(actions.locator(
            `[data-film-watched="${ID}"]`
        )).toBeEnabled();

        await expect(actions.locator(
            `[data-kg-bookmark="${ID}"]`
        )).toBeEnabled();

        pass("Watched and bookmark controls available");

        for (const part of [
            "summary",
            "description",
            "trailer",
            "providers",
            "facts",
            "related"
        ]) {
            await expect(card.locator(
                `[data-film-part="${part}"]`
            )).toHaveCount(1);
        }

        const facts = card.locator(
            '[data-film-part="facts"]'
        );

        for (const label of [
            "Факты производства",
            "Режиссёр",
            "Выход",
            "Бюджет",
            "Мировые сборы"
        ]) {
            await expect(facts).toContainText(label);
        }

        await expect(card.locator(
            "[data-kg-related-films]"
        )).toHaveAttribute(
            "data-film-id", String(ID)
        );

        pass("Movie information blocks preserved");

        // FT-05.01.3.3: additional content and model controls.

        expect(expected.original_title).toBeTruthy();

        await expect(summary).toContainText(
            expected.original_title
        );

        pass("Correct original movie title");

        expect(
            expected.production_countries.length
        ).toBeGreaterThan(0);

        for (const country of expected.production_countries) {
            expect(country.iso_3166_1).toBeTruthy();
            expect(country.name).toBeTruthy();

            await expect(summary).toContainText(
                country.name,
                {ignoreCase: true}
            );
        }

        pass("Correct production countries");

        expect(expected.genres.length).toBeGreaterThan(0);

        for (const genre of expected.genres) {
            expect(genre.name).toBeTruthy();

            await expect(summary).toContainText(
                genre.name,
                {ignoreCase: true}
            );
        }

        pass("Correct movie genres");

        const modelSnapshot = await card.evaluate(element => {
            const model = window.KGFilmCard.modelFor(element);

            if (!model) {
                throw new Error("Mounted movie model not found");
            }

            return {
                id: model.id,
                title: model.title,
                originalTitle: model.originalTitle,
                poster_path: model.poster_path,
                runtime: model.runtime,
                average: model.average,
                votes: model.votes,
                overview: model.overview,
                detailsLoaded: model._detailsLoaded
            };
        });

        console.log(
            "CARD_MODEL_SNAPSHOT:",
            JSON.stringify(modelSnapshot, null, 2)
        );

        expect(expected.poster_path).toBeTruthy();

        expect(modelSnapshot.poster_path).toBe(
            expected.poster_path
        );

        pass("Correct poster reference in movie model");

        expect(modelSnapshot).toMatchObject({
            id: expected.id,
            title: expected.title,
            originalTitle: expected.original_title,
            runtime: expected.runtime,
            average: expected.vote_average,
            votes: expected.vote_count,
            overview: expected.overview,
            detailsLoaded: true
        });

        pass("Hydrated movie model matches TMDB data");


        await dialog.locator(
            "[data-kg-film-back]"
        ).click();

        await expect(dialog).toHaveCount(0);
        await expect(search).toBeVisible();
        await expect(input).toHaveValue(SEARCH_TITLE);
        await expect(opener).toBeVisible();
        await expect(opener).toBeFocused();

        pass("Back restores search and opener focus");

        expect(errors).toEqual([]);

        pass("No JavaScript errors");

        expect(checks).toBe(18);

        console.log("MOVIE_CARD_CONTENT_CHECKS: " + checks);
        console.log("RESULT: MOVIE_CARD_CONTENT_PASS");

    } finally {
        console.log(
            "DETAIL_REQUESTS:",
            JSON.stringify(detailRequests, null, 2)
        );

        console.log(
            "PAGE_ERRORS:",
            JSON.stringify(errors)
        );
    }
});
