"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock} = require("../helpers/playwright-http-mock.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

const filmBanner = "#kg-home-feature .kg-moven-day-card";
const seriesBanner = "#kg-series-hub > [data-sh-hero] .kg-sh-hero-card";
const filmCategories = "#kg-home-quick-categories";
const seriesCategories = "#kg-series-hub .kg-home-quick-categories";

async function measure(page, banner, heading, category) {
  await expect(page.locator(banner)).toBeVisible();
  return page.evaluate(({banner, heading, category}) => {
    const bannerElement = document.querySelector(banner);
    const card = bannerElement.getBoundingClientRect();
    const titleElement = document.querySelector(heading);
    const title = getComputedStyle(titleElement);
    const label = bannerElement.querySelector(".kg-moven-day-label, .kg-sh-showcase-ribbon");
    const metadata = bannerElement.querySelector(".kg-moven-day-meta, .kg-sh-badges");
    const artwork = bannerElement.querySelector(".kg-moven-day-art, .kg-sh-parallax").getBoundingClientRect();
    const chip = getComputedStyle(document.querySelector(`${category} button`));
    return {
      labelInside: Boolean(label && label.getBoundingClientRect().top >= card.top && label.getBoundingClientRect().top < titleElement.getBoundingClientRect().top),
      titleBeforeMetadata: titleElement.getBoundingClientRect().top < metadata.getBoundingClientRect().top,
      artworkOffset: artwork.left - card.left,
      height: card.height,
      width: card.width,
      title: [title.fontFamily, title.fontSize, title.color],
      chip: [chip.fontFamily, chip.fontSize, chip.minHeight, chip.backgroundColor, chip.color]
    };
  }, {banner, heading, category});
}

for (const width of [320, 390, 1280]) {
  test(`HOME-AUDIT daily pick and quick categories at ${width}px`, async ({page, context}) => {
    await installHttpMock(context);
    await page.setViewportSize({width, height: 850});
    await page.addInitScript(key => localStorage.setItem("tmdbKey", JSON.stringify(key)), API_KEY);
    await page.goto("/", {waitUntil: "domcontentloaded"});
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    const tabs = page.locator(".kg-media-switch button");
    await expect(page.locator("#kg-home-feature + #kg-home-quick-categories")).toBeVisible();
    await expect(page.locator("#globe-container")).toBeVisible();
    const film = await measure(page, filmBanner, `${filmBanner} h3`, filmCategories);
    if (width === 390) {
      const filterRequest = page.waitForRequest(request => {
        const url = new URL(request.url());
        return url.pathname === "/3/discover/movie" && url.searchParams.has("with_release_type") && url.searchParams.get("with_genres") === "18";
      });
      const drama = page.locator(`${filmCategories} [data-home-release-genre="18"]`);
      await drama.click();
      await filterRequest;
      await expect(drama).toHaveAttribute("aria-pressed", "true");
      await page.locator(`${filmCategories} [data-home-release-genre=""]`).click();
    }
    await tabs.nth(1).click();
    await expect(page.locator("#kg-series-hub > [data-sh-hero] + .kg-home-quick-categories")).toBeVisible();
    await expect(page.locator(filmCategories)).toBeHidden();
    await expect(page.locator("#globe-container")).toBeVisible();
    const series = await measure(page, seriesBanner, `${seriesBanner} h2`, seriesCategories);
    for (const card of [film, series]) {
      expect(card.labelInside).toBe(true);
      expect(card.titleBeforeMetadata).toBe(true);
      if (width >= 640) expect(card.artworkOffset).toBeGreaterThan(100);
      else expect(card.artworkOffset).toBeLessThan(3);
    }
    expect(series.width).toBe(film.width);
    expect(series.height).toBe(film.height);
    expect(series.title).toEqual(film.title);
    expect(series.chip).toEqual(film.chip);
    const scifi = page.locator(`${seriesCategories} [data-sh-category=scifi]`);
    await scifi.click();
    await expect(scifi).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#kg-series-hub > [data-sh-hero] + .kg-home-quick-categories")).toBeVisible();
    await tabs.nth(0).click();
    await expect(page.locator(filmCategories)).toBeVisible();
  });
}
