'use strict';
const {test, expect} = require('../helpers/playwright-fixture.cjs');
const {installHttpMock, LOCAL_ORIGIN} = require('../helpers/playwright-http-mock.cjs');
test('FT-01.14 Country statistics cancellation and resume', async ({page,context}) => {
  test.setTimeout(180000);
  const errors=[], requests=[]; let checks=0, held=false, delivered=false;
  const pass=s=>{checks++;console.log('PASS:',s);};
  let release; const gate=new Promise(r=>{release=r;});
  page.on('pageerror',e=>errors.push(e.message));
  const films=code=>Array.from({length:25},(_,i)=>({id:(code==='IT'?997000:998000)+i,title:`Cancel ${code} ${i}`,original_title:`Cancel ${code} ${i}`,adult:false,vote_average:code==='IT'?7:5,vote_count:100,popularity:100-i,release_date:code==='IT'?'1980-01-01':'1975-01-01',origin_country:[code],genre_ids:[],poster_path:null,overview:''}));
  await installHttpMock(context);
  await page.route('https://api.themoviedb.org/3/**',async route=>{
    const u=new URL(route.request().url()),code=u.searchParams.get('with_origin_country');
    if(u.pathname!=='/3/discover/movie'||!['IT','FR'].includes(code)||route.request().method()!=='GET')return route.fallback();
    const n=Number(u.searchParams.get('page')||1),stat=u.searchParams.get('sort_by')==='vote_count.desc';
    if(stat)requests.push({code,n});
    const delayed=stat&&code==='IT'&&n===2&&!held;
    if(delayed){held=true;await gate;}
    await route.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({page:n,total_pages:2,total_results:25,results:films(code).slice((n-1)*20,n*20)})});
    if(delayed)delivered=true;
  });
  await page.addInitScript(origin=>{if(location.origin!==origin)return;localStorage.setItem('tmdbKey',JSON.stringify('moven-test-key'));localStorage.setItem('watched','[]');localStorage.setItem('visited','{}');localStorage.setItem('kgBookmarks','[]');},LOCAL_ORIGIN);
  const root=page.locator('#journey #kg-country-app'),detail=page.locator('#journey #kgc-passport-detail');
  const pages=code=>requests.filter(r=>r.code===code).map(r=>r.n);
  async function open(code){await root.locator('#kgc-catalog-search').fill(code==='IT'?'Италия':'Франция');await root.locator(`[data-catalog-country="${code}"] [data-open-country="${code}"]`).click();await expect(root).toHaveAttribute('data-code',code);await root.locator('[data-passport-section="rating"]').click();}
  async function back(){await detail.locator('[data-passport-back]').click();await root.locator('[data-atlas-back]').first().click();await expect(root).toHaveAttribute('data-page','catalog');}
  async function rating(value){await expect(detail.locator('.kgc-stat-number')).toHaveText(value,{timeout:30000});}
  async function stored(code){return page.evaluate(async code=>{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('moven-country-statistics',2);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});try{const tx=db.transaction(['catalogues','films'],'readonly');const read=(store)=>new Promise((resolve,reject)=>{const r=tx.objectStore(store).getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});const [catalogues,films]=await Promise.all([read('catalogues'),read('films')]);const meta=catalogues.find(x=>x.key.startsWith(code+':'));return {meta,record:meta&&films.find(x=>x.time===meta.time&&x.films.every(f=>f.origin_country.includes(code)))};}finally{db.close();}},code);}
  try{
    const r=await page.goto('/',{waitUntil:'domcontentloaded'});expect(r.status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
    await page.locator('body > nav.kg-bottom-nav [data-view="journey"]').click();await root.locator('.kgc-catalog-link[data-open-catalog="all"]').click();
    await open('IT');await expect.poll(()=>held).toBe(true);expect(pages('IT')).toEqual([1,2]);pass('Italy statistics request pending');
    await expect(detail.locator('[data-statistics-progress]')).toBeVisible();await expect(detail.locator('.kgc-stat-number')).toHaveCount(0);pass('Italy catalogue not completed');
    await back();await open('FR');await rating('5,0');expect(delivered).toBe(false);pass('France completes while Italy pending');
    expect(pages('FR')).toEqual([1,2]);pass('France independent request sequence');
    // Observe actual loader completion without replacing its behavior.
    const finished=page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/3/discover/movie'&&u.searchParams.get('with_origin_country')==='IT'&&u.searchParams.get('sort_by')==='vote_count.desc'&&u.searchParams.get('page')==='2';});
    release();const late=await finished;expect(await late.finished()).toBeNull();await expect.poll(()=>delivered).toBe(true);pass('Delayed Italy response delivered');
    // Wait for the browser to consume the response and settle the cancelled loader.
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    await expect(root).toHaveAttribute('data-code','FR');await rating('5,0');await expect(detail.locator('[data-statistics-retry]')).toHaveCount(0);pass('Late Italy response does not replace France rating');
    const fr=await stored('FR');expect(fr.meta.complete).toBe(true);expect(fr.record.films.map(f=>f.id).sort((a,b)=>a-b)).toEqual(films('FR').map(f=>f.id));pass('France persisted catalogue remains exact');
    expect((await stored('IT')).meta.complete).not.toBe(true);pass('Cancelled Italy catalogue not marked complete');
    await back();await open('IT');await rating('7,0');pass('Italy reopens and completes');
    expect(pages('IT')).toEqual([1,2,2]);pass('Only missing Italy page requested again');
    const it=await stored('IT');expect(it.meta.complete).toBe(true);expect(it.record.films.map(f=>f.id).sort((a,b)=>a-b)).toEqual(films('IT').map(f=>f.id));pass('Resumed Italy catalogue exact');
    expect(errors).toEqual([]);pass('No JavaScript errors');
    console.log('CHECKS_PASSED:',checks);console.log('PAGE_ERRORS:',errors.length);console.log('FT_01_14_CANCELLATION_PASS');
  }finally{release();}
});
