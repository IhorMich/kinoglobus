'use strict';
const {test, expect} = require('../helpers/playwright-fixture.cjs');
const {installHttpMock, LOCAL_ORIGIN} = require('../helpers/playwright-http-mock.cjs');
test('FT-01.12 Country statistics persistent cache and TTL', async ({page,context}) => {
  test.setTimeout(180000);
  const errors=[], requests=[]; let checks=0, revision=0, fail=false;
  const pass=s=>{checks++;console.log('PASS:',s);};
  page.on('pageerror',e=>errors.push(e.message));
  const ttl=86400000, start=Date.now();
  // Opening the rating after a background failure starts a second retry cycle.
  // Deliver the failure while the panel is open to test exactly one cycle.
  let releaseFailure;
  const panelReady=new Promise(resolve=>{releaseFailure=resolve;});
  const films=code=>Array.from({length:25},(_,i)=>({id:(code==='IT'?997000:998000)+(code==='IT'?revision*100:0)+i,title:`Cache ${code} ${i}`,original_title:`Cache ${code} ${i}`,adult:false,vote_average:code==='FR'?5:revision?9:7,vote_count:100,popularity:100-i,release_date:code==='FR'?'1975-01-01':revision?'2020-01-01':'1980-01-01',origin_country:[code],genre_ids:[],poster_path:null,overview:''}));
  await installHttpMock(context);
  await page.route('https://api.themoviedb.org/3/**',async route=>{
    const u=new URL(route.request().url()),code=u.searchParams.get('with_origin_country');
    if(u.pathname!=='/3/discover/movie'||!['IT','FR'].includes(code)||route.request().method()!=='GET')return route.fallback();
    const n=Number(u.searchParams.get('page')||1), stat=u.searchParams.get('sort_by')==='vote_count.desc';
    if(stat)requests.push({code,n});
    const bad=stat&&code==='IT'&&n===2&&fail;
    if(bad)await panelReady;
    await route.fulfill({status:bad?503:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(bad?{status_message:'Synthetic failure'}:{page:n,total_pages:2,total_results:25,results:films(code).slice((n-1)*20,n*20)})});
  });
  await page.addInitScript(origin=>{if(location.origin!==origin)return;localStorage.setItem('kgGlobeQuality','economy');localStorage.setItem('tmdbKey',JSON.stringify('moven-test-key'));localStorage.setItem('watched','[]');localStorage.setItem('visited','{}');localStorage.setItem('kgBookmarks','[]');},LOCAL_ORIGIN);
  await page.clock.setFixedTime(new Date(start));
  const root=page.locator('#journey #kg-country-app'), detail=page.locator('#journey #kgc-passport-detail');
  const tile=s=>root.locator(`[data-passport-section="${s}"]`);
  const count=code=>requests.filter(r=>r.code===code).length;
  const pages=code=>requests.filter(r=>r.code===code).map(r=>r.n);
  async function boot(reload=false){const r=await (reload?page.reload({waitUntil:'domcontentloaded'}):page.goto('/',{waitUntil:'domcontentloaded'}));expect(r.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    const journey = page.locator('body > nav.kg-bottom-nav [data-view="journey"]');
    await expect(journey).toBeInViewport();
    if (test.info().project.use.hasTouch) await journey.tap();
    else await journey.click();
    await expect(page.locator("#journey[open]")).toBeVisible();
    const catalog = root.locator('.kgc-catalog-link[data-open-catalog="all"]');
    await catalog.evaluate(button=>button.scrollIntoView({block:"center",behavior:"instant"}));
    await expect(catalog).toBeInViewport();
    if (test.info().project.use.hasTouch) await catalog.tap();
    else await catalog.click();
  }
  async function open(code){await root.locator('#kgc-catalog-search').fill(code==='IT'?'Италия':'Франция');await root.locator(`[data-catalog-country="${code}"] [data-open-country="${code}"]`).click();await expect(root).toHaveAttribute('data-code',code);await tile('rating').click();}
  async function rating(value){await expect(detail.locator('.kgc-stat-number')).toHaveText(value,{timeout:30000});}
  async function back(){await detail.locator('[data-passport-back]').click();await root.locator('[data-atlas-back]').first().click();await expect(root).toHaveAttribute('data-page','catalog');}
  async function stored(code){return page.evaluate(async code=>{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('moven-country-statistics',2);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});try{const tx=db.transaction(['catalogues','films'],'readonly');const read=(store)=>new Promise((resolve,reject)=>{const r=tx.objectStore(store).getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});const [catalogues,films]=await Promise.all([read('catalogues'),read('films')]);const meta=catalogues.find(x=>x.key.startsWith(code+':'));return {meta,record:meta&&films.find(x=>x.time===meta.time&&x.films.every(f=>f.origin_country.includes(code)))};}finally{db.close();}},code);}
  await boot();await open('IT');await rating('7,0');expect(pages('IT')).toEqual([1,2]);pass('Initial complete statistics requests');
  let saved=await stored('IT');expect(saved.meta.complete).toBe(true);expect(saved.record.time).toBe(saved.meta.time);pass('Complete catalogue persisted in real IndexedDB');
  expect(saved.record.films.map(f=>f.id).sort((a,b)=>a-b)).toEqual(films('IT').map(f=>f.id));pass('Exact persisted film identities');
  await back();await open('IT');await rating('7,0');expect(count('IT')).toBe(2);pass('Reopen uses memory cache');
  await boot(true);await open('IT');await rating('7,0');expect(count('IT')).toBe(2);pass('Reload restores IndexedDB without statistics requests');
  await back();await open('FR');await rating('5,0');expect(pages('FR')).toEqual([1,2]);expect(count('IT')).toBe(2);expect((await stored('FR')).record.films.map(f=>f.id).sort((a,b)=>a-b)).toEqual(films('FR').map(f=>f.id));await back();await open('IT');await rating('7,0');expect(count('IT')).toBe(2);pass('Country caches independent');
  await page.clock.setFixedTime(new Date(start+ttl-1));await boot(true);await open('IT');await rating('7,0');expect(count('IT')).toBe(2);pass('Cache valid one millisecond before TTL');
  revision=1;await page.clock.setFixedTime(new Date(start+ttl));await boot(true);await open('IT');await rating('9,0');expect(pages('IT')).toEqual([1,2,1,2]);pass('Cache refresh at TTL boundary');
  await detail.locator('[data-passport-back]').click();await tile('epochs').click();await expect(detail.locator('.kgc-stat-number')).toHaveText('2020 — 2020');expect(count('IT')).toBe(4);pass('Refreshed rating and epochs');
  saved=await stored('IT');expect(saved.meta.time).toBe(start+ttl);expect(saved.record.films.map(f=>f.id).sort((a,b)=>a-b)).toEqual(films('IT').map(f=>f.id));pass('Refreshed catalogue persisted');
  revision=2;fail=true;await page.clock.setFixedTime(new Date(start+2*ttl));await boot(true);await open('IT');
  await expect(detail).toBeVisible();
  releaseFailure();
  await expect(detail.locator('[data-statistics-retry]')).toBeVisible({timeout:30000});expect(pages('IT').slice(4)).toEqual([1,2,2,2]);fail=false;await detail.locator('[data-statistics-retry]').click();await rating('9,0');expect(pages('IT').slice(4)).toEqual([1,2,2,2,2]);expect((await stored('IT')).record.films.map(f=>f.id).sort((a,b)=>a-b)).toEqual(films('IT').map(f=>f.id));pass('Failed partial download resumes missing page only');
  expect(errors).toEqual([]);pass('No JavaScript errors');
  console.log('CHECKS_PASSED:',checks);console.log('PAGE_ERRORS:',errors.length);console.log('FT_01_12_CACHE_PASS');
});
