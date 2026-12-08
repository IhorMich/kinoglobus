"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 992820;
const TV_KEY = 1_000_000_000_000 + ID;
const TITLE = "Последний снег";
const SERIES = {id: ID, name: TITLE, original_name: TITLE, original_language: "ja", media_type: "tv", adult: false};
const EPISODE = {season_number: 1, episode_number: 1, name: "Первый снег"};
const VIMEO_ID = "99282001";
const YOUTUBE_ID = "FT0511JPDEV";
const trailer = (site, key) => ({site, key, official: true, iso_639_1: "ja", type: "Trailer", name: "Official trailer"});

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, {initialOutage = false, provider = "Vimeo"} = {}) {
    const base = createCatalogHttpMock();
    const attempts = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === TITLE) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [SERIES]});
                }
                if (url.pathname === `/3/tv/${ID}`) {
                    return reply({...SERIES, seasons: [{season_number: 1, episode_count: 1}]});
                }
                if (url.pathname === `/3/tv/${ID}/season/1`) {
                    return reply({season_number: 1, episodes: [EPISODE]});
                }
                if (url.pathname === `/3/tv/${ID}/season/1/episode/1`) {
                    return reply(EPISODE);
                }
                if (url.pathname === `/3/tv/${ID}/videos`) {
                    const languages = url.searchParams.get("include_video_language");
                    attempts.push(languages);
                    if (initialOutage && attempts.length === 1) return reply({}, 503);
                    if (initialOutage && attempts.length === 2) return reply({results: []});
                    if (languages !== "ja") return reply({results: []});
                    const key = provider === "Vimeo" ? VIMEO_ID : YOUTUBE_ID;
                    return reply({results: [
                        {...trailer("YouTube", "unofficial-video"), official: false},
                        trailer(provider, key)
                    ]});
                }
                if (new RegExp(`^/3/(tv|movie)/${ID}/(recommendations|similar)$`).test(url.pathname)) {
                    return reply({results: []});
                }
                return base.dispatch(input);
            }
        }
    });
    await page.route(url =>
        (url.origin === "https://player.vimeo.com" && url.pathname === `/video/${VIMEO_ID}`) ||
        (url.origin === "https://www.youtube-nocookie.com" && url.pathname === `/embed/${YOUTUBE_ID}`),
    route => route.fulfill({contentType: "text/html", body: "<main>Mock trailer player</main>"}));
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgTrailerSubtitles", JSON.stringify("ru"));
    }, LOCAL_ORIGIN);
    const started = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(started.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator("[data-kg-search-open]:visible").first().click();
    const search = page.locator("#kg-global-search");
    await search.locator('input[type="search"]').fill(TITLE);
    const result = search.locator("[data-kgs-item]").and(
        search.getByRole("button", {name: "Открыть сериал " + TITLE, exact: true})
    );
    const dialog = page.locator("dialog.kg-film-dialog[open]");
    const card = dialog.locator(`[data-selected-film="${TV_KEY}"]`);
    return {
        attempts, errors, card,
        launch: card.locator("[data-series-trailer]"),
        close: card.locator('[data-trailer-action="close"]'),
        replay: card.locator('[data-trailer-action="play"]'),
        frames: page.locator("iframe.kg-trailer-frame"),
        episode: page.locator("dialog.kg-episode-page[open]"),
        async openCard() {
            await expect(result).toHaveCount(1, {timeout: 15000});
            await result.click();
            await expect(card).toBeVisible();
        },
        async closeCard() {
            await dialog.locator("[data-kg-film-back]").click();
            await expect(dialog).toHaveCount(0);
            await expect(result).toBeFocused();
        }
    };
}

async function expectPlayer(frames, origin, path, caption) {
    await expect(frames).toHaveCount(1);
    const url = new URL(await frames.getAttribute("src"));
    expect(url.origin).toBe(origin);
    expect(url.pathname).toBe(path);
    expect(url.searchParams.get("autoplay")).toBe("1");
    expect(url.searchParams.get(caption)).toBe("ru");
    await expect(frames).toHaveAttribute("title", `Трейлер ${TITLE}`);
}

test("FT-05.11 Series trailer stops when an episode opens and can replay on return", async ({page, context}, testInfo) => {
    test.setTimeout(75000);
    const ui = await setup({page, context});
    await ui.openCard();
    await expect(ui.launch).toBeEnabled();
    await expect(ui.frames).toHaveCount(0);
    expect(ui.attempts).toEqual(["ru,en,null", "ja"]);
    await ui.launch.click();
    await expectPlayer(ui.frames, "https://player.vimeo.com", `/video/${VIMEO_ID}`, "texttrack");
    pass("Series waits for explicit playback and selects the official Vimeo trailer from the original-language fallback");

    await ui.close.click();
    await expect(ui.frames).toHaveCount(0);
    await expect(ui.replay).toBeFocused();
    await ui.replay.click();
    await expectPlayer(ui.frames, "https://player.vimeo.com", `/video/${VIMEO_ID}`, "texttrack");
    pass("Closing and replaying the series trailer restores keyboard focus and creates one iframe");

    await expect(ui.frames.contentFrame().getByText("Mock trailer player", {exact: true})).toBeVisible();
    const opener = ui.card.locator('[data-series-episode="1:1"]');
    await opener.evaluate(button => button.scrollIntoView({block: "center", behavior: "instant"}));
    await expect(opener).toBeInViewport({ratio: 1});
    const inputEvents = await opener.evaluateHandle(button => {
        const events = [];
        for (const type of ["pointerdown", "pointerup", "click"]) {
            document.addEventListener(type, event => {
                events.push({
                    type, trusted: event.isTrusted, pointerType: event.pointerType,
                    target: event.target.tagName, onEpisode: button.contains(event.target)
                });
            }, {capture: true, once: true});
        }
        return events;
    });
    try {
        if (testInfo.project.use.hasTouch) await opener.tap();
        else await opener.click();
        await expect(ui.episode.locator(".kg-ep-title h2")).toHaveText("1. " + EPISODE.name);
    } catch (error) {
        console.log("EPISODE_INPUT_EVENTS:", JSON.stringify(await inputEvents.jsonValue()));
        throw error;
    } finally {
        await inputEvents.dispose();
    }
    await expect(ui.frames).toHaveCount(0);
    await ui.episode.locator("[data-ep-back]").click();
    await expect(ui.episode).toHaveCount(0);
    await expect(opener).toBeFocused();
    await ui.replay.click();
    await expectPlayer(ui.frames, "https://player.vimeo.com", `/video/${VIMEO_ID}`, "texttrack");
    await ui.closeCard();
    await expect(ui.frames).toHaveCount(0);
    expect(ui.attempts).toEqual(["ru,en,null", "ja"]);
    expect(ui.errors).toEqual([]);
    pass("Episode navigation releases the player and returning can replay without refetching");
});

test("FT-05.11 Series trailer retries a failed request and caches a successful reopen", async ({page, context}) => {
    test.setTimeout(75000);
    const ui = await setup({page, context}, {initialOutage: true, provider: "YouTube"});
    await ui.openCard();
    await expect(ui.launch).toHaveText("Трейлер не найден");
    await expect(ui.launch).toBeDisabled();
    await expect(ui.frames).toHaveCount(0);
    expect(ui.attempts).toEqual(["ru,en,null", "ja"]);
    await expect(ui.card.locator('[data-series-episode="1:1"]')).toBeVisible();
    pass("A partial video outage leaves an inert trailer control and usable episodes");

    await ui.closeCard();
    await ui.openCard();
    await expect(ui.launch).toBeEnabled();
    await expect(ui.frames).toHaveCount(0);
    await ui.launch.click();
    await expectPlayer(ui.frames, "https://www.youtube-nocookie.com", `/embed/${YOUTUBE_ID}`, "cc_lang_pref");
    expect(ui.attempts).toEqual(["ru,en,null", "ja", "ru,en,null", "ja"]);
    pass("Reopen retries the failed lookup and plays the correct YouTube trailer only on demand");

    await ui.closeCard();
    await expect(ui.frames).toHaveCount(0);
    await ui.openCard();
    await expect(ui.launch).toBeEnabled();
    await expect(ui.frames).toHaveCount(0);
    expect(ui.attempts).toEqual(["ru,en,null", "ja", "ru,en,null", "ja"]);
    expect(ui.errors).toEqual([]);
    pass("A successful trailer result is reused without autoplay or redundant requests");
});
