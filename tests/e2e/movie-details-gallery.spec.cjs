"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const MOVIE_ID = 910001;
const MOVIE_TITLE = "Итальянский фронтир";
const MEDIA_PATH = `/3/movie/${MOVIE_ID}`;
const IMAGE_ORIGIN = "https://image.tmdb.org";
const IMAGE_BODY = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect width="32" height="24" fill="navy"/></svg>';

function image(name, language = null) {
    return {file_path: `/ft0502-${name}.svg`, iso_639_1: language, width: 32, height: 24};
}

function reportCheck(message) {
    console.log("PASS:", message);
}

async function openMovie({page, context}, images) {
    const base = createCatalogHttpMock();
    const detailQueries = [];
    const errors = [];
    const videoLanguages = [];
    page.on("pageerror", error => errors.push(error.message));

    await installHttpMock(context, {
        mock: {
            async dispatch(input) {
                const url = new URL(input.url);
                const response = await base.dispatch(input);
                const append = (url.searchParams.get("append_to_response") || "").split(",");
                if (url.pathname === MEDIA_PATH && response.status === 200 && append.includes("images")) {
                    detailQueries.push(url.searchParams.get("include_image_language"));
                    const details = typeof response.body === "string" ? JSON.parse(response.body) : response.body;
                    const {images: originalImages, ...movie} = details;
                    return {...response, body: JSON.stringify(images === undefined ? movie : {...movie, images})};
                }
                if (url.pathname === MEDIA_PATH + "/videos" && url.searchParams.has("include_video_language")) {
                    videoLanguages.push(url.searchParams.get("include_video_language"));
                    return {...response, status: 200, body: JSON.stringify({id: MOVIE_ID, results: []})};
                }
                return response;
            }
        }
    });
    await page.route(/^https:\/\/image\.tmdb\.org\/t\/p\/w\d+\/ft0502-[a-z0-9-]+\.svg$/, route =>
        route.fulfill({contentType: "image/svg+xml", body: IMAGE_BODY})
    );
    await page.addInitScript(origin => {
        if (location.origin === origin) localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
    }, LOCAL_ORIGIN);

    const response = await page.goto("/", {waitUntil: "domcontentloaded"});
    expect(response.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator("[data-kg-search-open]:visible").first().click();

    const search = page.locator("#kg-global-search");
    await search.locator('input[type="search"]').fill(MOVIE_TITLE);
    const opener = search.locator("[data-kgs-item]").and(
        search.getByRole("button", {name: "Открыть фильм " + MOVIE_TITLE, exact: true})
    );
    await expect(opener).toHaveCount(1, {timeout: 15000});
    await opener.click();

    const card = page.locator(`dialog.kg-film-dialog[open] [data-selected-film="${MOVIE_ID}"]`);
    await expect(card).toBeVisible();
    await expect.poll(() => detailQueries.length).toBeGreaterThan(0);
    expect(detailQueries).toEqual(["ru,en,null"]);
    reportCheck("Correct film details requested with the image languages");
    return {card, gallery: card.locator('[data-film-part="extras"]'), errors, videoLanguages};
}

async function expectSlide(lightbox, position, total, size, name) {
    await expect(lightbox.locator(".kg-extras-count")).toHaveText(`${position} / ${total}`);
    const slide = lightbox.locator(".kg-extras-slide[aria-current] img");
    await expect(slide).toHaveAttribute("src", `${IMAGE_ORIGIN}/t/p/${size}/ft0502-${name}.svg`);
    await expect.poll(() => slide.evaluate(element => element.naturalWidth)).toBe(32);
}

test("FT-05.02.1 Movie gallery counts, image ordering and lightbox round trip", async ({page, context, browserName}, testInfo) => {
    test.setTimeout(60000);
    const stills = Array.from({length: 24}, (_, index) => image(`shot-${index + 1}`));
    const {card, gallery, errors} = await openMovie({page, context}, {
        backdrops: [image("shot-en", "en"), null, {}, ...stills],
        posters: [image("poster-default"), image("poster-en", "en"), image("poster-ru", "ru")],
        logos: [image("logo-ru", "ru")]
    });

    const tab = name => gallery.locator(`[data-kg-extras-tab="${name}"]`);
    const thumb = gallery.locator("[data-kg-extras-open]");
    await expect(gallery).toBeVisible();
    await expect(tab("shots")).toHaveAttribute("aria-selected", "true");
    for (const [name, count] of [["shots", 24], ["posters", 3], ["logos", 1]]) {
        await expect(tab(name).locator("span")).toHaveText(String(count));
    }
    await expect(thumb).toHaveCount(24);
    const shotSources = await thumb.locator("img").evaluateAll(images => images.map(item => item.getAttribute("src")));
    expect(shotSources).toEqual(stills.map(item => IMAGE_ORIGIN + "/t/p/w300" + item.file_path));
    reportCheck("Stills exclude malformed rows, preserve the unlabelled order and stop at 24");

    const lightbox = page.locator("dialog.kg-extras-lightbox[open]");
    await thumb.first().click();
    await expect(lightbox).toBeVisible();
    await expect(lightbox.locator("[data-lb-prev], [data-lb-next]")).toHaveCount(0);
    await expect(lightbox.locator('[data-lb-close] svg[aria-hidden="true"]')).toBeVisible();
    await expectSlide(lightbox, 1, 24, "w1280", "shot-1");
    const track = lightbox.locator(".kg-extras-photo-track");
    if (browserName === "chromium" && testInfo.project.use.hasTouch) {
        const cdp = await context.newCDPSession(page);
        try {
            const box = await track.boundingBox();
            const y = Math.round(box.y + box.height / 2);
            const start = Math.round(box.x + box.width * .9);
            const end = Math.round(box.x + box.width * .1);
            await cdp.send("Input.dispatchTouchEvent", {type:"touchStart", touchPoints:[{x:start,y}]});
            for (let step = 1; step <= 12; step++) {
                const x = Math.round(start + (end - start) * step / 12);
                await cdp.send("Input.dispatchTouchEvent", {type:"touchMove", touchPoints:[{x,y}]});
            }
            await cdp.send("Input.dispatchTouchEvent", {type:"touchEnd", touchPoints:[]});
        } finally {
            await cdp.detach();
        }
    } else if (!testInfo.project.use.hasTouch) {
        await track.hover();
        await page.mouse.wheel(await track.evaluate(element => element.clientWidth), 0);
    } else {
        await track.evaluate(element => { element.scrollLeft = element.clientWidth * .8; });
    }
    await expectSlide(lightbox, 2, 24, "w1280", "shot-2");
    await expect.poll(() => track.evaluate(element => Math.abs(element.scrollLeft - element.clientWidth))).toBeLessThan(2);
    await page.keyboard.press("ArrowLeft");
    await expectSlide(lightbox, 1, 24, "w1280", "shot-1");
    await page.keyboard.press("ArrowLeft");
    await expectSlide(lightbox, 24, 24, "w1280", "shot-24");
    await page.keyboard.press("ArrowRight");
    await expectSlide(lightbox, 1, 24, "w1280", "shot-1");
    reportCheck("Horizontal scrolling snaps to the next photo and keyboard navigation matches the counter");

    await page.keyboard.press("Escape");
    await expect(page.locator(".kg-extras-lightbox")).toHaveCount(0);
    await expect(card).toBeVisible();
    await expect(tab("shots")).toHaveAttribute("aria-selected", "true");
    await expect(thumb.first()).toBeFocused();

    await tab("posters").click();
    await expect(tab("posters")).toHaveAttribute("aria-selected", "true");
    await expect(tab("shots")).toHaveAttribute("aria-selected", "false");
    await expect(thumb).toHaveCount(3);
    const posterSources = await thumb.locator("img").evaluateAll(images => images.map(item => item.getAttribute("src")));
    expect(posterSources).toEqual(["ru", "en", "default"].map(language =>
        `${IMAGE_ORIGIN}/t/p/w185/ft0502-poster-${language}.svg`
    ));
    await thumb.nth(1).click();
    await expectSlide(lightbox, 2, 3, "w780", "poster-en");
    await lightbox.locator("[data-lb-close]").click();
    await expect(page.locator(".kg-extras-lightbox")).toHaveCount(0);
    reportCheck("Poster tab orders RU, EN and language-free images and opens the selected poster");

    await tab("logos").click();
    await expect(thumb).toHaveCount(1);
    await thumb.first().click();
    await expectSlide(lightbox, 1, 1, "w500", "logo-ru");
    await expect(lightbox.locator("[data-lb-prev], [data-lb-next]")).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await expectSlide(lightbox, 1, 1, "w500", "logo-ru");
    await lightbox.locator("[data-lb-close]").click();
    await expect(page.locator(".kg-extras-lightbox")).toHaveCount(0);
    await expect(card).toBeVisible();
    await expect(tab("logos")).toHaveAttribute("aria-selected", "true");
    expect(errors).toEqual([]);
    reportCheck("Single logo has no navigation and closing returns to the same film tab");
});

test("FT-05.02.1 Missing film images and empty video response hide the materials block", async ({page, context}) => {
    const {card, gallery, errors, videoLanguages} = await openMovie({page, context}, undefined);
    const videos = gallery.locator('[data-kg-extras-tab="videos"]');
    await expect(videos).toBeVisible();
    await expect(gallery.getByRole("tab")).toHaveCount(1);
    await expect(gallery.locator("[data-kg-extras-open]")).toHaveCount(0);
    reportCheck("Missing image data produces no empty photo tabs or thumbnails");

    // Trailer discovery uses the same endpoint, with a possible fallback to the original language.
    await expect(card.locator("[data-kg-film-preview]").getByRole("status")).toHaveText("Трейлер не найден");
    const trailerQueries = [...videoLanguages];
    expect(trailerQueries).toContain("ru,en,null");
    await videos.click();
    await expect(gallery).toHaveAttribute("hidden", "");
    await expect(gallery).toBeHidden();
    expect(videoLanguages).toEqual([...trailerQueries, "ru,en,null"]);
    await expect(gallery.getByRole("tab")).toHaveCount(0);
    await expect(page.locator(".kg-extras-lightbox")).toHaveCount(0);
    await expect(card).toBeVisible();
    expect(errors).toEqual([]);
    reportCheck("An empty video result hides materials without breaking the film");
});
