"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 910001;
const TITLE = "Итальянский фронтир";
const VIDEOS_PATH = `/3/movie/${ID}/videos`;
const MAIN = {key: "ft0502-main", name: "Главный трейлер", type: "Trailer", site: "YouTube", official: true, iso_639_1: "ru"};
const CLIP = {key: "ft0502-clip", name: "Фрагмент фильма", type: "Clip", site: "YouTube", official: true, iso_639_1: "ru"};
const VIMEO = {...CLIP, key: "502002", name: "Фрагмент Vimeo", site: "Vimeo", iso_639_1: "en"};

function video(name, key, overrides = {}) {
    return {...CLIP, name, key, ...overrides};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, responses) {
    const base = createCatalogHttpMock();
    const requests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                const response = await base.dispatch(input);
                if (url.pathname === VIDEOS_PATH && url.searchParams.get("include_video_language") === "ru,en,null") {
                    const index = requests.length;
                    requests.push(null);
                    const fixture = await responses(index);
                    requests[index] = fixture.status;
                    return {...response, status: fixture.status, body: JSON.stringify(fixture.body)};
                }
                if (url.pathname === `/3/movie/${ID}` && response.status === 200) {
                    const detail = typeof response.body === "string" ? JSON.parse(response.body) : response.body;
                    const images = {backdrops: [], posters: [{file_path: "/fixture-movie-910001.jpg", iso_639_1: "ru"}], logos: []};
                    return {...response, body: JSON.stringify({...detail, images})};
                }
                return response;
            }
        }
    });
    await page.route(/^https:\/\/(?:www\.youtube-nocookie\.com\/embed\/ft0502-[a-z0-9-]+|player\.vimeo\.com\/video\/502002)\?/, route =>
        route.fulfill({contentType: "text/html", body: "<title>Mock video player</title>"})
    );
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
    }, LOCAL_ORIGIN);
    const response = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator("[data-kg-search-open]:visible").first().click();

    const search = page.locator("#kg-global-search");
    await search.locator('input[type="search"]').fill(TITLE);
    const opener = search.locator("[data-kgs-item]").and(
        search.getByRole("button", {name: "Открыть фильм " + TITLE, exact: true})
    );
    const dialog = page.locator("dialog.kg-film-dialog[open]");
    const card = dialog.locator(`[data-selected-film="${ID}"]`);
    const gallery = card.locator('[data-film-part="extras"]');
    const tabs = name => gallery.locator(`[data-kg-extras-tab="${name}"]`);
    return {
        async open() {
            await expect(opener).toHaveCount(1, {timeout: 15000});
            await opener.click();
            await expect(card).toBeVisible();
            await expect(tabs("videos")).toBeVisible();
        },
        dialog, card, gallery, tabs, requests, errors,
        trailer: card.locator("[data-kg-film-trailer]"),
        clips: gallery.locator(".kg-extras-video"),
        lightbox: page.locator("dialog.kg-extras-lightbox[open]")
    };
}

function success(...results) {
    return {status: 200, body: {id: ID, results}};
}

async function expectPlayer(lightbox, title, expectedUrl, count) {
    const frame = lightbox.locator("iframe");
    await expect(frame).toHaveAttribute("title", title);
    const src = new URL(await frame.getAttribute("src"));
    expect(src.origin + src.pathname).toBe(expectedUrl);
    expect(src.searchParams.get("autoplay")).toBe("1");
    await expect(lightbox.locator(".kg-extras-count")).toHaveText(count);
}

test("FT-05.02.2 Extra videos filter, sort, cap and open the correct YouTube and Vimeo players", async ({page, context}) => {
    const behind = Array.from({length: 15}, (_, i) =>
        video(`Закулисье ${i + 1}`, `ft0502-behind-${i + 1}`, {type: "Behind the Scenes"})
    );
    const informal = video("Неофициальный фрагмент RU", "ft0502-informal", {official: false});
    const unlabelled = video("Фрагмент без языка", "ft0502-unlabelled", {iso_639_1: null});
    const fixture = [
        MAIN, VIMEO, unlabelled, informal, CLIP, ...behind,
        {...CLIP, name: "Дубликат"},
        video("Видео другого сервиса", "ft0502-other-site", {site: "Other"}),
        video("Видео другого типа", "ft0502-other-type", {type: "Opening Credits"}),
        video("Ролик без ключа", ""),
        video("Uncensored clip", "ft0502-blocked")
    ];
    const ui = await setup({page, context}, () => success(...fixture));
    await ui.open();
    await expect(ui.trailer).toHaveAttribute("data-video-key", MAIN.key);
    expect(ui.requests).toEqual([200]);
    await ui.tabs("videos").click();
    await expect(ui.clips.locator(".kg-extras-video-name")).toHaveText(
        [CLIP, informal, VIMEO, unlabelled, ...behind.slice(0, 14)].map(item => item.name)
    );
    expect(ui.requests).toEqual([200, 200]);
    await expect(ui.gallery.locator(".kg-extras-group > span")).toHaveText(["Фрагменты", "Закулисье"]);
    pass("Only eligible clips are listed with exact group, language and official ordering at the 18-item cap");

    await ui.clips.getByText(CLIP.name, {exact: true}).click();
    await expectPlayer(ui.lightbox, CLIP.name, "https://www.youtube-nocookie.com/embed/" + CLIP.key, "1 / 18");
    await ui.lightbox.locator("[data-lb-next]").click();
    await expectPlayer(ui.lightbox, informal.name, "https://www.youtube-nocookie.com/embed/" + informal.key, "2 / 18");
    await ui.lightbox.locator("[data-lb-next]").click();
    await expectPlayer(ui.lightbox, VIMEO.name, "https://player.vimeo.com/video/" + VIMEO.key, "3 / 18");
    await ui.lightbox.locator("[data-lb-close]").click();
    await expect(ui.lightbox).toHaveCount(0);
    pass("YouTube and Vimeo lightbox uses the selected clip, matching position and autoplay");

    await ui.tabs("posters").click();
    await expect(ui.tabs("posters")).toHaveAttribute("aria-selected", "true");
    await ui.tabs("videos").click();
    await expect(ui.clips).toHaveCount(18);
    expect(ui.requests).toEqual([200, 200]);
    expect(ui.errors).toEqual([]);
    pass("Switching tabs preserves loaded video results without another request");
});

test("FT-05.02.2 Extra videos exclude the primary trailer even if its response arrives last", async ({page, context}) => {
    let releaseTrailer;
    const pendingTrailer = new Promise(resolve => { releaseTrailer = resolve; });
    const ui = await setup({page, context}, async index => {
        if (index === 0) await pendingTrailer;
        return success(MAIN, CLIP);
    });
    try {
        await ui.open();
        await expect.poll(() => ui.requests).toEqual([null]);
        await expect(ui.trailer.getByRole("status")).toHaveText("Ищем трейлер…");
        const response = page.waitForResponse(item =>
            new URL(item.url()).pathname === VIDEOS_PATH && item.status() === 200
        );
        await ui.tabs("videos").click();
        await (await response).finished();
        await expect.poll(() => ui.requests).toEqual([null, 200]);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        releaseTrailer();

        await expect(ui.trailer).toHaveAttribute("data-video-key", MAIN.key);
        await expect(ui.clips.locator(".kg-extras-video-name")).toHaveText([CLIP.name]);
        expect(ui.errors).toEqual([]);
        pass("A late primary trailer is excluded from additional videos");
    } finally {
        releaseTrailer();
    }
});

test("FT-05.02.2 Video endpoint failure preserves posters and opening the film again recovers", async ({page, context}) => {
    const ui = await setup({page, context}, index => {
        if (index === 1) return {status: 503, body: {success: false, status_message: "Fixture unavailable"}};
        return success(MAIN, CLIP);
    });
    await ui.open();
    await expect(ui.trailer).toHaveAttribute("data-video-key", MAIN.key);
    await ui.tabs("videos").click();
    await expect(ui.tabs("videos")).toHaveCount(0);
    await expect(ui.tabs("posters")).toHaveAttribute("aria-selected", "true");
    await expect(ui.gallery.locator(".kg-extras-img")).toHaveCount(1);
    await expect(ui.card).toBeVisible();
    expect(ui.requests).toEqual([200, 503]);
    pass("Video HTTP 503 leaves posters available and the film usable");

    await ui.dialog.locator("[data-kg-film-back]").click();
    await expect(ui.dialog).toHaveCount(0);
    await ui.open();
    await expect(ui.trailer).toHaveAttribute("data-video-key", MAIN.key);
    await ui.tabs("videos").click();
    await expect(ui.clips.locator(".kg-extras-video-name")).toHaveText([CLIP.name]);
    expect(ui.requests).toEqual([200, 503, 200]);
    expect(ui.errors).toEqual([]);
    pass("Reopening the film retries additional videos successfully");
});

test("FT-10.02 Age-restricted trailers and clips are excluded", async ({page, context}) => {
    const labels = ["Red-band", "Age restricted", "Adults only", "１８＋", "18+", "Без цензуры"];
    const restricted = labels.flatMap((label, index) => [
        {...MAIN, key: `ft0502-restricted-trailer-${index}`, name: `${label} trailer`},
        video(`${label} clip`, `ft0502-restricted-clip-${index}`)
    ]);
    restricted.push(
        {...MAIN, key: "ft1002-classified-trailer", adult: true},
        video("Фрагмент фильма", "ft1002-classified-clip", {adult: true}),
        {...MAIN, key: "ft1002-marked-trailer", name: "Red‑band trailer"},
        video("Без   цензуры", "ft1002-marked-clip")
    );
    const allowedClip = video("Кинофестиваль 2018", "ft0502-festival");
    const ui = await setup({page, context}, () => success(...restricted, MAIN, allowedClip));

    await ui.open();
    await expect(ui.trailer).toHaveAttribute("data-video-key", MAIN.key);
    await ui.tabs("videos").click();
    await expect(ui.clips.locator(".kg-extras-video-name")).toHaveText([allowedClip.name]);
    await ui.clips.getByText(allowedClip.name, {exact: true}).click();
    await expectPlayer(ui.lightbox, allowedClip.name,
        "https://www.youtube-nocookie.com/embed/" + allowedClip.key, "1 / 1");
    expect(ui.requests).toEqual([200, 200]);
    expect(ui.errors).toEqual([]);
});
