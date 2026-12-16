'use strict';
const {test,expect}=require('../helpers/playwright-fixture.cjs');
const {installHttpMock}=require('../helpers/playwright-http-mock.cjs');
const {createCatalogHttpMock}=require('../helpers/tmdb-http-routes.cjs');
const {API_KEY}=require('../helpers/tmdb-http-mock.cjs');
const fixture=require('../fixtures/history-today-preview.json');
test('HOME-AUDIT.11 localized historical rails, lazy load, cache and mobile width',async({page,context})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await installHttpMock(context,{mock:createCatalogHttpMock()});
  // Use real exported titles/posters; on later test dates only adapt the test dates.
  const today=new Date().toISOString().slice(0,10),data=JSON.parse(JSON.stringify(fixture));
  if(today!==data.day){data.day=today;for(const g of data.responses)for(const r of g.rows){const d='2000'+today.slice(4);r.release_date=d;r.card[g.media==='movie'?'release_date':'first_air_date']=d;}}
  let requests=0;
  await page.route('**/tests/fixtures/history-today-preview.json',r=>{requests++;return r.fulfill({json:data});});
  await page.addInitScript(key=>localStorage.setItem('tmdbKey',JSON.stringify(key)),API_KEY);
  await page.goto('/',{waitUntil:'domcontentloaded'});
  await expect(page.locator('#kg-launch-splash')).toHaveCount(0,{timeout:15000});
  const movie=page.locator('#kg-home-boxoffice + #kg-home-history-movie');
  await expect(movie).toBeVisible();expect(requests).toBe(0);
  await movie.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await expect(movie.locator('[data-history-id]')).toHaveCount(8,{timeout:20000});
  expect(requests).toBe(1);
  const ids=await movie.locator('[data-history-id]').evaluateAll(els=>els.map(e=>Number(e.dataset.historyId)));
  expect(ids).toEqual(data.responses.find(x=>x.media==='movie'&&x.language==='en').rows.slice(0,8).map(x=>x.tmdb_id));
  await page.locator('#kg-mode-series').click();
  const tv=page.locator('#kg-home-gems-tv + #kg-home-history-tv');
  await expect(tv).toBeVisible({timeout:20000});await expect(movie).toBeHidden();
  await tv.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await expect(tv.locator('[data-history-id]')).toHaveCount(8,{timeout:20000});
  expect(requests).toBe(1);expect(await page.locator('#kg-home-history-tv').count()).toBe(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(await page.evaluate(()=>document.documentElement.clientWidth));
  expect(errors).toEqual([]);
});
