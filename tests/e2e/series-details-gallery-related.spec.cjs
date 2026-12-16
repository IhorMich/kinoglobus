"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ROOT = {id: 992691, name: "Острова тумана", overview: "История первого острова и команды маяка."};
const CHILD = {id: 992692, name: "Северный маяк", overview: "Отдельная история о смотрителях маяка."};
const GRANDCHILD = {id: 992693, name: "Город под водой", overview: "Отдельная история о подводном городе."};
const IMAGE_ORIGIN = "https://image.tmdb.org";
const IMAGE_BODY = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect width="32" height="24" fill="navy"/></svg>';
const idFor = show => String(1_000_000_000_000 + show.id);

function image(name, language = null) {
    return {file_path: `/ft05033-${name}.svg`, iso_639_1: language, width: 32, height: 24};
}

function media(show) {
    return {
        ...show, adult: false, media_type: "tv", original_name: show.name, original_language: "en",
        first_air_date: "2020-01-02", origin_country: ["CA"], vote_average: 8.1
    };
}

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json", "cache-control": "no-store"}, body: JSON.stringify(body)};
}

function pass(message) {
    console.log("PASS:", message);
}

async function setup({page, context}, {images = {}, related = () => reply({results: []}), language = "ru"} = {}) {
    const base = createCatalogHttpMock();
    const shows = new Map([ROOT, CHILD, GRANDCHILD].map(show => [show.id, show]));
    const requests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === ROOT.name) {
                    return reply({page: 1, total_pages: 1, total_results: 1, results: [media(ROOT)]});
                }
                const match = /^\/3\/(tv|movie)\/(\d+)(?:\/(videos|recommendations|similar))?$/.exec(url.pathname);
                const show = match && shows.get(Number(match[2]));
                if (!show) return base.dispatch(input);
                const endpoint = match[3] || "details";
                requests.push({family: match[1], id: show.id, endpoint,
                    imageLanguages: url.searchParams.get("include_image_language")});
                if (match[1] !== "tv") return reply({success: false}, 404);
                if (endpoint === "details") {
                    return reply({...media(show), images: images[show.id] || {}});
                }
                if (endpoint === "videos") return reply({id: show.id, results: []});
                return related(show, endpoint);
            }
        }
    });
    await page.route(/^https:\/\/image\.tmdb\.org\/t\/p\/w\d+\/ft05033-[a-z0-9-]+\.svg$/, route =>
        route.fulfill({contentType: "image/svg+xml", body: IMAGE_BODY})
    );
    await page.addInitScript(({origin, language}) => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgInterfaceLanguage", JSON.stringify(language));
        localStorage.setItem("kgFilmLanguage", JSON.stringify("ru"));
    }, {origin: LOCAL_ORIGIN, language});
    const response = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator("[data-kg-search-open]:visible").first().click();

    const search = page.locator("#kg-global-search");
    await search.locator('input[type="search"]').fill(ROOT.name);
    const dialog = page.locator("dialog.kg-film-dialog[open]");
    const card = show => dialog.locator(`.kg-series-detail[data-selected-film="${idFor(show)}"]`);
    const openLabel = language === "en" ? "Open TV series " + ROOT.name : "Открыть сериал " + ROOT.name;
    const opener = search.locator("[data-kgs-item]").and(
        search.getByRole("button", {name: openLabel, exact: true})
    );
    return {
        async open() {
            await expect(opener).toHaveCount(1, {timeout: 15000});
            await opener.click();
            await expect(card(ROOT)).toBeVisible();
        },
        back: () => dialog.locator("[data-kg-film-back]").click(),
        requests, errors, search, dialog, card, opener,
        gallery: show => card(show).locator('[data-film-part="extras"]'),
        related: show => card(show).locator('[data-film-part="related"]'),
        lightbox: page.locator("dialog.kg-extras-lightbox[open]")
    };
}

async function expectSlide(lightbox, position, total, size, name) {
    await expect(lightbox.locator(".kg-extras-count")).toHaveText(`${position} / ${total}`);
    const slide = lightbox.locator(".kg-extras-slide[aria-current] img");
    await expect(slide).toHaveAttribute("src", `${IMAGE_ORIGIN}/t/p/${size}/ft05033-${name}.svg`);
    await expect.poll(() => slide.evaluate(element => element.naturalWidth)).toBe(32);
}

test("FT-05.03.3 TV gallery renders real stills and posters and retains the selected tab after lightbox close", async ({page, context}) => {
    const ui = await setup({page, context}, {images: {
        [ROOT.id]: {backdrops: [image("shot-en", "en"), image("shot-a"), image("shot-b")],
            posters: [image("poster-default"), image("poster-ru", "ru")], logos: []}
    }});
    await ui.open();
    const gallery = ui.gallery(ROOT);
    const tab = name => gallery.locator(`[data-kg-extras-tab="${name}"]`);
    const thumbs = gallery.locator("[data-kg-extras-open]");
    await expect(tab("shots")).toHaveAttribute("aria-selected", "true");
    await expect(tab("shots").locator("span")).toHaveText("3");
    await expect(tab("posters").locator("span")).toHaveText("2");
    await expect(tab("logos")).toHaveCount(0);
    await expect(thumbs).toHaveCount(3);
    expect(ui.requests).toContainEqual({family: "tv", id: ROOT.id, endpoint: "details", imageLanguages: "ru,en,null"});
    pass("TV details request yields accurate still and poster counts and hides the empty logos tab");

    await thumbs.first().click();
    await expectSlide(ui.lightbox, 1, 3, "w1280", "shot-a");
    await expect(ui.lightbox.locator("[data-lb-prev], [data-lb-next]")).toHaveCount(0);
    await page.keyboard.press("ArrowLeft");
    await expectSlide(ui.lightbox, 3, 3, "w1280", "shot-en");
    await ui.lightbox.locator("[data-lb-close]").click();
    await expect(ui.lightbox).toHaveCount(0);
    await expect(ui.card(ROOT)).toBeVisible();

    await tab("posters").click();
    await expect(tab("posters")).toHaveAttribute("aria-selected", "true");
    await expect(thumbs).toHaveCount(2);
    await thumbs.first().click();
    await expectSlide(ui.lightbox, 1, 2, "w780", "poster-ru");
    await page.keyboard.press("Escape");
    await expect(ui.lightbox).toHaveCount(0);
    await expect(ui.card(ROOT)).toBeVisible();
    await expect(tab("posters")).toHaveAttribute("aria-selected", "true");
    expect(ui.errors).toEqual([]);
    pass("TV lightbox shows matching images and counters, wraps navigation, and returns to the selected tab");
});

test("FT-05.03.3 Related TV navigation deduplicates results and restores two levels of navigation", async ({page, context}) => {
    const ui = await setup({page, context}, {
        images: {[ROOT.id]: {posters: [image("root-poster")], backdrops: [image("root-shot")]}},
        related(show, endpoint) {
            if (show.id === ROOT.id) {
                const results = endpoint === "recommendations" ? [ROOT, CHILD, CHILD] : [CHILD, GRANDCHILD];
                return reply({results: results.map(media)});
            }
            return reply({results: endpoint === "recommendations" && show.id === CHILD.id ? [media(GRANDCHILD)] : []});
        }
    });
    await ui.open();
    const rootGallery = ui.gallery(ROOT);
    const posterTab = rootGallery.locator('[data-kg-extras-tab="posters"]');
    await posterTab.click();
    const rootList = ui.related(ROOT).locator("[data-kg-related-open]");
    await expect(ui.related(ROOT).getByRole("heading", {name: "Похожие сериалы"})).toBeVisible();
    await expect(rootList).toHaveCount(2);
    expect(await rootList.evaluateAll(items => items.map(item => item.dataset.kgRelatedOpen))).toEqual([idFor(CHILD), idFor(GRANDCHILD)]);
    expect(ui.requests.filter(item => item.id === ROOT.id).map(item => item.endpoint)).toEqual(expect.arrayContaining(["recommendations", "similar"]));
    pass("TV recommendations and similar results are merged without duplicates or the current series");

    const childOpener = ui.related(ROOT).locator(`[data-kg-related-open="${idFor(CHILD)}"]`);
    await childOpener.click();
    await expect(ui.dialog).toHaveCount(1);
    await expect(ui.card(ROOT)).toHaveCount(0);
    await expect(ui.card(CHILD).locator("[data-kg-film-title]")).toHaveText(CHILD.name);
    await expect(ui.card(CHILD).locator("[data-kg-film-description]>p").first()).toHaveText(CHILD.overview);

    const grandchildOpener = ui.related(CHILD).locator(`[data-kg-related-open="${idFor(GRANDCHILD)}"]`);
    await grandchildOpener.click();
    await expect(ui.card(CHILD)).toHaveCount(0);
    await expect(ui.card(GRANDCHILD).locator("[data-kg-film-title]")).toHaveText(GRANDCHILD.name);
    await expect(ui.card(GRANDCHILD).locator("[data-kg-film-description]>p").first()).toHaveText(GRANDCHILD.overview);
    expect(ui.requests.every(item => item.family === "tv")).toBe(true);
    pass("Both related entries open isolated TV details in the existing dialog");

    await ui.back();
    await expect(ui.card(CHILD)).toBeVisible();
    await expect(grandchildOpener).toBeFocused();
    await ui.back();
    await expect(ui.card(ROOT)).toBeVisible();
    await expect(posterTab).toHaveAttribute("aria-selected", "true");
    await expect(childOpener).toBeFocused();
    await ui.back();
    await expect(ui.dialog).toHaveCount(0);
    await expect(ui.search).toBeVisible();
    await expect(ui.opener).toBeFocused();
    expect(ui.errors).toEqual([]);
    pass("Back restores both series, the root gallery tab and each navigation opener before returning to search");
});

for (const {language, error, empty} of [
    {language: "ru", error: "Не удалось загрузить похожие сериалы.", empty: "В этом списке больше нет похожих сериалов."},
    {language: "en", error: "Could not load similar series.", empty: "No more similar series in this list."}
]) {
    test(`FT-05.03.3 TV related error and empty states recover in ${language}`, async ({page, context}) => {
        let unavailable = true;
        const ui = await setup({page, context}, {
            language, related: () => unavailable ? reply({success: false}, 503) : reply({results: []})
        });
        await ui.open();
        const region = ui.related(ROOT);
        const list = region.locator("[data-kg-related-list]");
        await expect(list).toHaveText(error);
        await expect(list.locator("[data-kg-related-open]")).toHaveCount(0);
        await expect(ui.card(ROOT).locator("[data-kg-film-title]")).toHaveText(ROOT.name);

        await ui.back();
        await expect(ui.dialog).toHaveCount(0);
        unavailable = false;
        await ui.open();
        await expect(list).toHaveText(empty);
        await expect(list.locator("[data-kg-related-open]")).toHaveCount(0);
        await expect(ui.card(ROOT)).toBeVisible();

        const gallery = ui.gallery(ROOT);
        await gallery.locator('[data-kg-extras-tab="videos"]').click();
        await expect(gallery).toBeHidden();
        expect(ui.errors).toEqual([]);
        pass("TV related errors settle, reopening displays the correct empty TV state and empty media stays hidden");
    });
}
