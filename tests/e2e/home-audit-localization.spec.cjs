"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");
const editorial = require("../../daily-editorial.js");
const edition = new Date("2026-12-15T12:00:00Z");

const labels = {
  ru: {
    daily:"Выбор дня MOVEN", details:"Подробнее", categories:"Все жанры", services:"Сервисы",
    trending:"В тренде", periods:["За день", "За неделю"], recommendation:"Рекомендации для вас",
    recommendationTv:"Сериалы для вас", preference:"На основе ваших предпочтений",
    top:"Топ фильмов", topTv:"Топ лучших сериалов", franchises:"Франшизы и киновселенные",
    boxOffice:"Самые кассовые фильмы", gems:"Скрытые шедевры", history:"В этот день",
    cinema:"Мировое кино и классика", modes:["Мировое кино", "Классика", "Десятилетия"],
    country:"Страна", decade:"Десятилетие", schedule:"График выхода новых серий",
    open:"Открыть", retry:"Повторить", failure:"Не удалось загрузить"
  },
  en: {
    daily:"MOVEN daily pick", details:"Details", categories:"All genres", services:"Services",
    trending:"Trending", periods:["Today", "This week"], recommendation:"Recommendations for you",
    recommendationTv:"TV series for you", preference:"Based on your preferences",
    top:"Top movies", topTv:"Top TV series", franchises:"Franchises & cinematic universes",
    boxOffice:"Highest-grossing movies", gems:"Hidden gems", history:"On this day",
    cinema:"World cinema & classics", modes:["World cinema", "Classics", "Decades"],
    country:"Country", decade:"Decade", schedule:"New episode schedule",
    open:"Open", retry:"Try again", failure:"Could not load"
  }
};

for (const [locale, text] of Object.entries(labels)) {
  test(`HOME-AUDIT home interface in ${locale}`, async ({page, context}) => {
    test.setTimeout(80000);
    const base = createCatalogHttpMock();
    const failed = new Set();
    await installHttpMock(context, {mock:{dispatch(request) {
      const url = new URL(request.url);
      if (/^\/3\/discover\/(movie|tv)$/.test(url.pathname) &&
          url.searchParams.get("with_origin_country") === "JP" &&
          url.searchParams.get("sort_by") === "vote_count.desc" && !failed.has(url.pathname)) {
        failed.add(url.pathname);
        return {status:503, headers:{"content-type":"application/json"}, body:'{"status_message":"Fixture outage"}'};
      }
      return base.dispatch(request);
    }}});
    await page.addInitScript(({key, locale}) => {
      localStorage.setItem("kgGlobeQuality", "economy");
      localStorage.setItem("tmdbKey", JSON.stringify(key));
      localStorage.setItem("kgInterfaceLanguage", JSON.stringify(locale));
      localStorage.setItem("kgFilmLanguage", JSON.stringify(locale));
    }, {key:API_KEY, locale});
    await page.clock.setFixedTime(edition);
    await page.goto("/", {waitUntil:"domcontentloaded"});
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout:15000});

    for (const media of ["movie", "tv"]) {
      const tv = media === "tv";
      if (tv) await page.locator("#kg-mode-series").click();
      const daily = page.locator(tv ? "#kg-series-hub [data-sh-hero]" : "#kg-home-feature");
      await expect(daily.locator(tv ? ".kg-sh-showcase-ribbon b" : ".kg-moven-day-label > span:last-child")).toHaveText(text.daily);
      await expect(daily.locator(tv ? ".kg-sh-primary" : ".kg-moven-day-open")).toContainText(text.details);
      const {title, overview} = editorial.get(media, edition).translations.translations
        .find(translation => translation.iso_639_1 === locale).data;
      await expect(daily.locator(tv ? ".kg-sh-hero-copy h2" : ".kg-moven-day-copy h3")).toHaveText(title);
      await expect(daily.locator(tv ? ".kg-sh-synopsis" : ".kg-moven-day-synopsis")).toHaveText(overview);
      const categories = page.locator(tv ? "#kg-series-hub .kg-home-quick-categories" : "#kg-home-quick-categories");
      await expect(categories.locator("button").first()).toHaveText(text.categories);
      const services = page.locator(tv ? "#kg-series-hub .kg-sh-platforms h3" : "#kg-home-streaming-title");
      await expect(services).toHaveText(text.services);

      const trending = page.locator(`#kg-home-trends-${media}`);
      await expect(trending.locator("h3")).toHaveText(text.trending);
      const period = trending.locator("[data-trend-period]");
      await expect(period).toHaveText(text.periods[0]);
      // Keep the control clear of the fixed navigation on short viewports.
      await period.evaluate(button => button.scrollIntoView({block: "center", behavior: "instant"}));
      await period.click();
      await expect(period).toHaveText(text.periods[1]);

      await page.evaluate(media => {
        const row = {id: 910001, adult:false, title:"Fixture", original_title:"Fixture", media_type:media};
        if (media === "tv") window.KGHomeRecommendations.showSeries([window.KGSeries.normalize(row)]);
        else window.KGHomeRecommendations.showMovie([row]);
      }, media);
      const recommendations = page.locator(`#kg-home-personal-${media}`);
      await expect(recommendations.locator("h2")).toHaveText(tv ? text.recommendationTv : text.recommendation);
      await expect(recommendations.locator(".kg-personal-heading p")).toHaveText(text.preference);
      await expect(page.locator(`#kg-home-top-${media} h3`)).toHaveText(tv ? text.topTv : text.top);
      await expect(page.locator(tv ? "#kg-home-gems-tv h3" : "#kg-home-boxoffice h3")).toHaveText(tv ? text.gems : text.boxOffice);
      if (tv) await expect(page.locator(".kg-sh-schedule h3")).toHaveText(text.schedule);
      else await expect(page.locator("#kg-home-franchises h3")).toHaveText(text.franchises);
      await expect(page.locator(`#kg-home-history-${media} h3`)).toContainText(text.history);

      const cinema = page.locator(`#kg-home-cinema-${media}`);
      await expect(cinema.locator("h3")).toHaveText(text.cinema);
      await expect(cinema.locator("[data-cinema-mode]")).toHaveText(text.modes);
      await expect(cinema.locator("[data-cinema-country]")).toHaveAccessibleName(text.country);
      await cinema.scrollIntoViewIfNeeded();
      const retry = cinema.locator("[data-cinema-retry]");
      await expect(retry).toHaveText(text.retry, {timeout:20000});
      await expect(cinema.getByRole("status")).toContainText(text.failure);
      await retry.click();
      await expect(retry).toHaveCount(0);
      await cinema.locator('[data-cinema-mode="decade"]').click();
      await expect(cinema.locator("[data-cinema-decade]")).toHaveAccessibleName(text.decade);
    }
  });
}
