"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const QUERY = "Северный архив";
const PRIMARY = {
    id: 992681, searchTitle: QUERY, title: "Северный архив: хроники",
    summary: "Краткое описание северной экспедиции из поиска.",
    overview: "Восстановленное описание из полной карточки северной экспедиции."
};
const SECONDARY = {
    id: 992682, searchTitle: QUERY + " — другой сериал", title: "Южное хранилище",
    summary: "Другое краткое описание из поиска.",
    overview: "Описание отдельно открытого сериала о южном хранилище."
};

const TRAILER = {
    key: "ft05032-trailer", name: "Официальный трейлер сериала",
    type: "Trailer", site: "YouTube", official: true, iso_639_1: "ru"
};

function pass(message) {
    console.log("PASS:", message);
}

function response(body, status = 200) {
    return {status, headers: {"content-type": "application/json", "cache-control": "no-store"}, body: JSON.stringify(body)};
}

function hit(show) {
    return {
        id: show.id, adult: false, media_type: "tv", name: show.searchTitle,
        original_name: `Original ${show.id}`, original_language: "en", overview: show.summary,
        first_air_date: "2018-01-02", origin_country: ["CA"], vote_average: 6.2
    };
}

function detail(show) {
    return {
        ...hit(show), name: show.title, overview: show.overview,
        first_air_date: "2021-06-07", last_air_date: "2023-08-09", status: "Ended", in_production: false,
        production_countries: [{iso_3166_1: "GB"}], vote_average: 8.6,
        content_ratings: {results: [{iso_3166_1: "US", rating: "TV-14"}]}
    };
}

async function setup({page, context}, {primary = PRIMARY, onDetails = show => response(detail(show)), onVideos = () => response({results: []})} = {}) {
    const base = createCatalogHttpMock();
    const shows = new Map([[primary.id, primary], [SECONDARY.id, SECONDARY]]);
    const detailAttempts = [];
    const videoAttempts = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === QUERY) {
                    const results = [...shows.values()].map(hit);
                    return response({page: 1, total_pages: 1, total_results: results.length, results});
                }
                const match = /^\/3\/tv\/(\d+)(\/videos)?$/.exec(url.pathname);
                const show = match && shows.get(Number(match[1]));
                if (!show) return base.dispatch(input);
                const isVideo = Boolean(match[2]);
                const attempts = isVideo ? videoAttempts : detailAttempts;
                const count = attempts.filter(item => item.id === show.id).length + 1;
                const attempt = {id: show.id, count, outcome: "pending"};
                attempts.push(attempt);
                const result = await (isVideo ? onVideos : onDetails)(show, count);
                attempt.outcome = result.networkAbort ? "network-abort" : result.status;
                return result;
            }
        }
    });
    await page.route(/^https:\/\/www\.youtube-nocookie\.com\/embed\/ft05032-trailer\?/, route =>
        route.fulfill({contentType: "text/html", body: "<title>Mock series player</title>"})
    );
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
    }, LOCAL_ORIGIN);

    const opened = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(opened.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator("[data-kg-search-open]:visible").first().click();

    const search = page.locator("#kg-global-search");
    await search.locator('input[type="search"]').fill(QUERY);
    const dialog = page.locator("dialog.kg-film-dialog[open]");
    const allCards = dialog.locator(".kg-series-detail");
    const synopsis = card => card.locator("[data-kg-film-description] > p").first();
    const trailer = card => card.locator("[data-series-trailer]");

    return {
        async open(show) {
            const opener = search.locator("[data-kgs-item]").and(
                search.getByRole("button", {name: "Открыть сериал " + show.searchTitle, exact: true})
            );
            await expect(opener).toHaveCount(1, {timeout: 15000});
            await opener.click();
            const card = allCards.and(page.locator(`[data-selected-film="${1_000_000_000_000 + show.id}"]`));
            await expect(card).toBeVisible();
            await expect(allCards).toHaveCount(1);
            return card;
        },
        async back() {
            await dialog.locator("[data-kg-film-back]").click();
            await expect(dialog).toHaveCount(0);
            await expect(search).toBeVisible();
            await expect(search.locator('input[type="search"]')).toHaveValue(QUERY);
        },
        detailOutcomes: show => detailAttempts.filter(item => item.id === show.id).map(item => item.outcome),
        videoOutcomes: show => videoAttempts.filter(item => item.id === show.id).map(item => item.outcome),
        synopsis, trailer, allCards, errors
    };
}

async function expectFull(show, ui, card) {
    await expect(card.locator("[data-kg-film-title]")).toHaveText(show.title);
    await expect(ui.synopsis(card)).toHaveText(show.overview);
    await expect(card.locator(".kg-sd-meta small")).toContainText("2021–2023");
    await expect(card.locator(".kg-sd-meta [data-kg-film-country]")).toHaveAttribute("data-kg-film-country", "GB");
    await expect(card.locator(".kg-sd-badges > span")).toHaveText(["8,6 TMDB", "TV-14"]);
}

for (const failure of [
    {label: "HTTP 503", outcome: 503, answer: response({success: false, status_message: "Fixture unavailable"}, 503), primary: PRIMARY},
    {label: "network abort", outcome: "network-abort", answer: {networkAbort: true}, primary: {...PRIMARY, summary: ""}}
]) {
    test(`FT-05.03.2 Series details recover from ${failure.label} on reopening`, async ({page, context}) => {
        const show = failure.primary;
        const ui = await setup({page, context}, {
            primary: show, onDetails: (item, count) => count === 1 ? failure.answer : response(detail(item))
        });
        const first = await ui.open(show);
        await expect(ui.trailer(first)).toHaveText("Трейлер не найден");
        await expect(ui.trailer(first)).toBeDisabled();
        await expect(first.locator("[data-kg-film-title]")).toHaveText(show.searchTitle);
        await expect(ui.synopsis(first)).toHaveText(show.summary || "Не удалось загрузить описание.");
        await expect(first.locator("[data-kg-film-country]")).toHaveAttribute("data-kg-film-country", "CA");
        await expect(first.locator(".kg-sd-badges > span")).toHaveText(["6,2 TMDB"]);
        await expect(first.locator("[data-kg-film-actions] [data-kg-bookmark]")).toBeVisible();
        expect(ui.detailOutcomes(show)).toEqual([failure.outcome]);
        expect(ui.videoOutcomes(show)).toEqual([]);
        pass(`Core ${failure.label} preserves search metadata and actions and settles the failed trailer dependency`);

        await ui.back();
        const recovered = await ui.open(show);
        await expectFull(show, ui, recovered);
        await expect(ui.trailer(recovered)).toBeDisabled();
        expect(ui.detailOutcomes(show)).toEqual([failure.outcome, 200]);
        expect(ui.errors).toEqual([]);
        pass(`Reopening after ${failure.label} requests details again and hydrates the selected series`);
    });
}

test("FT-05.03.2 A late response from a closed series cannot overwrite the next series", async ({page, context}) => {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const ui = await setup({page, context}, {
        async onDetails(show) {
            if (show.id === PRIMARY.id) await pending;
            return response(detail(show));
        }
    });
    try {
        const first = await ui.open(PRIMARY);
        await expect.poll(() => ui.detailOutcomes(PRIMARY)).toEqual(["pending"]);
        await expect(ui.trailer(first)).toHaveText("Ищем трейлер…");
        await ui.back();

        const second = await ui.open(SECONDARY);
        await expectFull(SECONDARY, ui, second);
        const firstResponse = page.waitForResponse(item =>
            new URL(item.url()).pathname === `/3/tv/${PRIMARY.id}` && item.status() === 200
        );
        release();
        await (await firstResponse).finished();
        await expect.poll(() => ui.videoOutcomes(PRIMARY)).toEqual([200]);
        await expectFull(SECONDARY, ui, second);
        await expect(ui.allCards).toHaveCount(1);
        pass("Resolved details for the closed series leave the visible series and its metadata intact");

        await ui.back();
        const reopened = await ui.open(PRIMARY);
        await expectFull(PRIMARY, ui, reopened);
        expect(ui.detailOutcomes(PRIMARY)).toEqual([200]);
        expect(ui.detailOutcomes(SECONDARY)).toEqual([200]);
        expect(ui.errors).toEqual([]);
        pass("Successful late details remain isolated in the cache and hydrate the correct series on reopening");
    } finally {
        release();
    }
});

test("FT-05.03.2 Trailer API failure leaves series details intact and recovery reuses cached details", async ({page, context}) => {
    const ui = await setup({page, context}, {
        onVideos: (show, count) => count === 1
            ? response({success: false, status_message: "Fixture unavailable"}, 503)
            : response({id: show.id, results: [TRAILER]})
    });
    const first = await ui.open(PRIMARY);
    await expectFull(PRIMARY, ui, first);
    await expect(ui.trailer(first)).toHaveText("Трейлер не найден");
    await expect(ui.trailer(first)).toBeDisabled();
    expect(ui.detailOutcomes(PRIMARY)).toEqual([200]);
    expect(ui.videoOutcomes(PRIMARY)).toEqual([503]);
    pass("Video HTTP 503 leaves successful full metadata intact and the player unavailable");

    await ui.back();
    const recovered = await ui.open(PRIMARY);
    await expectFull(PRIMARY, ui, recovered);
    await expect(ui.trailer(recovered)).toHaveText("Трейлер");
    await expect(ui.trailer(recovered)).toBeEnabled();
    await ui.trailer(recovered).click();
    const frame = recovered.locator("[data-kg-film-trailer] iframe");
    await expect(frame).toBeVisible();
    await expect(frame).toHaveAttribute("src", /^https:\/\/www\.youtube-nocookie\.com\/embed\/ft05032-trailer\?/);
    await recovered.locator('[data-trailer-action="close"]').click();
    await expect(frame).toHaveCount(0);
    expect(ui.detailOutcomes(PRIMARY)).toEqual([200]);
    expect(ui.videoOutcomes(PRIMARY)).toEqual([503, 200]);
    expect(ui.errors).toEqual([]);
    pass("Reopening retries the failed video only and opens and closes the recovered player");
});
