"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

const netflix = {provider_id: 8, provider_name: "Netflix", display_priority: 1};
const mubi = {provider_id: 11, provider_name: "Mubi", display_priority: 2};
const appleSubscription = {provider_id:350,provider_name:"Apple TV",display_priority:3};
const appleStore = {provider_id:2,provider_name:"Apple TV Store",display_priority:4};
const renamedStore = {provider_id:900002,provider_name:"Apple TV Store HD",display_priority:5};
const extraProviders = Array.from({length: 20}, (_, index) => ({
  provider_id: 500 + index, provider_name: `Test service ${index + 1}`, display_priority: 10 + index
}));
const response = data => ({status: 200, headers: {"content-type":"application/json"}, body: JSON.stringify(data)});

function waitForDiscovery(page, media, region, provider, genre = null) {
  return page.waitForRequest(request => {
    const {pathname, searchParams} = new URL(request.url());
    return pathname === `/3/discover/${media}` && searchParams.get("watch_region") === region &&
      searchParams.get("with_watch_providers") === provider && searchParams.get("with_genres") === genre;
  });
}

async function checkServiceRows(section, providerSelector) {
  const rail = section.locator(".kg-sh-platform-scroll");
  const more = rail.locator(":scope > [data-watch-more]");
  const firstRow = rail.locator(":scope > button");
  await expect(firstRow).toHaveCount(7);
  await expect(firstRow.first()).toHaveAttribute("aria-pressed", "true");
  await expect(firstRow.first()).toHaveAttribute(providerSelector.includes("film")?"data-film-provider":"data-sh-platform",providerSelector.includes("film")?"":"all");
  await expect(rail.locator(`:scope > ${providerSelector}`)).toHaveCount(6);
  expect(new Set(await firstRow.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().top))).size).toBe(1);
  await expect(more).toHaveAttribute("aria-expanded", "false");
  const extra = rail.locator(".kg-sh-platform-extra");
  await expect(extra).toBeHidden();
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(extra.locator(`${providerSelector}:visible`)).toHaveCount(11);
  await expect(rail.locator('[title^="Apple TV Store"]')).toHaveCount(0);
  await expect(rail.locator(providerSelector.includes("film")?'[data-film-provider="350"]':'[data-sh-platform="apple"]')).toHaveCount(1);
  await more.click();
  await expect(extra).toBeHidden();
  await expect(section.locator("[data-sh-region], [data-sh-auto], [data-film-streaming-region]")).toHaveCount(0);
}

test("HOME-AUDIT services load country-specific movies and series", async ({page, context}) => {
  // Multiple region changes and both media types share one page.
  test.setTimeout(90000);
  const base = createCatalogHttpMock();
  await installHttpMock(context, {mock: {dispatch(input) {
    const {pathname, searchParams} = new URL(input.url);
    if (pathname === "/3/watch/providers/movie") {
      return response({results: [searchParams.get("watch_region") === "PL" ? netflix : mubi, appleSubscription, appleStore, renamedStore, ...extraProviders]});
    }
    if (pathname === "/3/watch/providers/tv") return response({results: [netflix, appleSubscription, appleStore, renamedStore, ...extraProviders]});
    if (["/3/discover/movie","/3/discover/tv"].includes(pathname) && searchParams.get("with_watch_monetization_types")==="flatrate|free|ads" && searchParams.get("sort_by")==="vote_average.desc" && searchParams.get("vote_count.gte")==="100") {
      const media=pathname.split('/').pop(),region=searchParams.get('watch_region'),ids=searchParams.get('with_watch_providers').split('|');
      if(!ids.includes(media==='tv'||region==='PL'?'8':'11')||!ids.includes('519')||!ids.includes('350')||ids.includes('2')||ids.includes('900002'))throw Error('All-services filter omitted regional providers');
      const id=media==='tv'?987652:region==='PL'?987650:987651;
      const row={id,adult:false,title:'All services '+id,name:'All services '+id,original_title:'All services '+id,original_name:'All services '+id,poster_path:'/test.jpg',release_date:'2020-03-01',first_air_date:'2020-03-01',vote_average:8.4,vote_count:300};
      const more=media==='tv'?[{...row,id:987654,name:'Short title',original_name:'Short title'},{...row,id:987655,name:'A very long series title which must never alter the size of the poster card',original_name:'A very long series title which must never alter the size of the poster card'}]:[];
      return response({results:[row,row,...more],total_pages:1,page:1});
    }
    if(pathname==='/3/discover/tv'&&searchParams.get('with_watch_monetization_types')==='flatrate|free|ads'&&searchParams.get('with_watch_providers')==='8')return response({results:[{id:987653,adult:false,name:'Netflix service',original_name:'Netflix service',first_air_date:'2020-03-01',poster_path:'/test.jpg',vote_average:8,vote_count:200}],total_pages:1,page:1});
    if (pathname === "/3/discover/movie" && searchParams.has("with_watch_providers")) {
      const available = [["PL", "8", 15774], ["US", "11", 550]].find(([region, provider]) =>
        region === searchParams.get("watch_region") && provider === searchParams.get("with_watch_providers")
      );
      const results = available ? [{id:available[2], title:"Regional selection", adult:false, release_date:"2026-03-01"}] : [];
      return response({results, total_pages:1, page:1});
    }
    return base.dispatch(input);
  }}});
  await page.addInitScript(key => {
    localStorage.setItem("tmdbKey", JSON.stringify(key));
    localStorage.setItem("kgWatchRegion", JSON.stringify("PL"));
    localStorage.setItem("kgSeriesMode", "available");
  }, API_KEY);
  await page.setViewportSize({width:390, height:850});
  await page.goto("/", {waitUntil:"domcontentloaded"});
  await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});

  const films = page.locator("#kg-home-quick-categories + #kg-home-streaming");
  await checkServiceRows(films, "[data-film-provider]");
  await expect(films.locator('[data-release-action="film"][data-id="987650"]')).toBeVisible();
  await expect(films.locator('[data-release-action="film"][data-id="987650"]')).toHaveCount(1);
  const netflixTile = films.getByRole("button", {name:"Netflix", exact:true});
  const polishFilms = waitForDiscovery(page, "movie", "PL", "8");
  await netflixTile.click();
  expect(new URL((await polishFilms).url()).searchParams.get("with_watch_monetization_types")).toBe("flatrate|free|ads");
  await expect(films.locator('[data-release-action="film"][data-id="15774"]')).toBeVisible();

  await page.locator('[data-path="nastrojki"]:visible').first().click();
  const settings = page.locator("#settings");
  await settings.locator("#kgs-watch-region").selectOption("US");
  await settings.locator("[data-kgs-close]").click();
  await expect(netflixTile).toHaveCount(0);
  await expect(films.locator('[data-release-action="film"][data-id="987651"]')).toBeVisible();
  await expect(films.locator('[data-release-action="film"][data-id="15774"]')).toHaveCount(0);
  const americanFilms = waitForDiscovery(page, "movie", "US", "11");
  await films.getByRole("button", {name:"Mubi", exact:true}).click();
  await americanFilms;
  await expect(films.locator('[data-release-action="film"][data-id="550"]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const genreFilms = waitForDiscovery(page, "movie", "US", "11", "18");
  await page.locator('[data-home-release-genre="18"]').click();
  await genreFilms;

  await page.locator("#kg-mode-series").click();
  await expect(films).toBeHidden();
  const series = page.locator("#kg-series-hub > .kg-home-quick-categories + .kg-sh-platforms");
  await checkServiceRows(series, "[data-sh-platform]");
  await expect(series.locator("[data-sh-service-open]")).toHaveCount(3);
  await expect(series.locator("[data-sh-service-open]").first()).toHaveAttribute("data-sh-service-open","1000000987652");
  const checkGeometry=async()=>{
    const cards=series.locator('[data-sh-service-feed] > .kg-trend-card');
    await expect.poll(async()=>cards.evaluateAll(els=>{
      const rects=els.map(el=>el.querySelector('.kg-trend-poster').getBoundingClientRect());
      const cardRects=els.map(el=>el.getBoundingClientRect());
      return rects.length===3&&rects.every(r=>r.width>0&&Math.abs(r.width-rects[0].width)<1&&Math.abs(r.height-rects[0].height)<1&&Math.abs(r.top-rects[0].top)<1&&Math.abs(r.height/r.width-1.5)<.02)&&cardRects.every(r=>Math.abs(r.width-cardRects[0].width)<1);
    })).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(await page.evaluate(()=>document.documentElement.clientWidth));
  };
  await checkGeometry();
  if(test.info().project.name==='desktop-chromium'){
    for(const width of [800,1280,390]){await page.setViewportSize({width,height:850});await checkGeometry();}
  }
  const selectedSeries = page.waitForRequest(request => {
    const {pathname, searchParams} = new URL(request.url());
    return pathname === "/3/discover/tv" && searchParams.get("watch_region") === "US" &&
      searchParams.get("with_watch_providers") === "8";
  });
  await series.getByRole("button", {name:"Netflix", exact:true}).click();
  await selectedSeries;
  await expect(series.locator('[data-sh-platform="netflix"]')).toHaveAttribute("aria-pressed", "true");
  await expect(series.locator("[data-sh-service-open]")).toHaveAttribute("data-sh-service-open","1000000987653");
  await series.locator('[data-sh-platform="all"]').click();
  await expect(series.locator("[data-sh-service-open]")).toHaveCount(3);
  await expect(series.locator("[data-sh-service-open]").first()).toHaveAttribute("data-sh-service-open","1000000987652");
  await checkGeometry();
  await expect(page.locator("#globe-container")).toBeVisible();

  await page.locator(".kg-media-switch button").first().click();
  await expect(films.getByRole("button", {name:"Mubi", exact:true})).toHaveAttribute("aria-pressed", "true");
  await films.locator('[data-film-provider=""]').click();
  await expect(films.locator('[data-release-action="film"][data-id="987651"]')).toBeVisible();
});
