'use strict';
const {test, expect} = require('../helpers/playwright-fixture.cjs');
const {installHttpMock, LOCAL_ORIGIN} = require('../helpers/playwright-http-mock.cjs');
test('FT-01.13 Complete country catalogue beyond 500 pages', async ({page,context}) => {
  // This fixture verifies all 10,027 films, including split queries past page 500.
  test.setTimeout(420000);
  const errors=[], requests=[], pools=new Map(); let checks=0;
  const pass=s=>{checks++;console.log('PASS:',s);};
  page.on('pageerror',e=>errors.push(e.message));
  const films=Array.from({length:10027},(_,i)=>({id:980000+i,title:`Pagination ${i}`,original_title:`Pagination ${i}`,adult:false,vote_average:7,vote_count:10+i%500,popularity:10027-i,release_date:'1985-01-01',origin_country:['IT'],genre_ids:[],poster_path:null,overview:''}));
  await installHttpMock(context);
  await page.route('https://api.themoviedb.org/3/**',async route=>{
    const u=new URL(route.request().url()),q=u.searchParams;
    if(u.pathname!=='/3/discover/movie'||q.get('with_origin_country')!=='IT'||route.request().method()!=='GET')return route.fallback();
    const n=Number(q.get('page')||1),stat=q.get('sort_by')==='vote_count.desc';
    const low=Number(q.get('vote_count.gte')||0),high=Number(q.get('vote_count.lte')||Infinity),key=`${low}:${high}`;
    if(!pools.has(key))pools.set(key,films.filter(f=>f.vote_count>=low&&f.vote_count<=high).sort((a,b)=>b.vote_count-a.vote_count||a.id-b.id));
    const pool=stat?pools.get(key):films;
    if(stat)requests.push({n,low,high,key});
    const bad=n>500||n<1;
    await route.fulfill({status:bad?400:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(bad?{status_message:'Page outside allowed range'}:{page:n,total_pages:Math.ceil(pool.length/20),total_results:pool.length,results:pool.slice((n-1)*20,n*20)})});
  });
  await page.addInitScript(origin=>{if(location.origin!==origin)return;localStorage.setItem('tmdbKey',JSON.stringify('moven-test-key'));localStorage.setItem('watched','[]');localStorage.setItem('visited','{}');localStorage.setItem('kgBookmarks','[]');},LOCAL_ORIGIN);
  const response=await page.goto('/',{waitUntil:'domcontentloaded'});expect(response.status()).toBe(200);
  const root=page.locator('#journey #kg-country-app'),detail=page.locator('#journey #kgc-passport-detail'),grid=root.locator('#kg-country-films'),cards=grid.locator('article.kgc-filmcard');
  await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
  await page.locator('body > nav.kg-bottom-nav [data-view="journey"]').click();
  await root.locator('.kgc-catalog-link[data-open-catalog="all"]').click();
  await root.locator('#kgc-catalog-search').fill('Италия');
  await root.locator('[data-catalog-country="IT"] [data-open-country="IT"]').click();
  await expect(root).toHaveAttribute('data-code','IT');pass('Correct country passport');
  await root.locator('[data-passport-section="rating"]').click();
  await expect(detail.locator('.kgc-stat-number')).toHaveText('7,0',{timeout:300000});
  expect(requests.some(r=>r.low===10&&r.high===Infinity&&r.n===1)).toBe(true);pass('Broad catalogue requested');
  expect(new Set(requests.filter(r=>Number.isFinite(r.high)).map(r=>r.key)).size).toBeGreaterThanOrEqual(2);pass('Catalogue partitioned');
  expect(Math.max(...requests.map(r=>r.n))).toBeLessThanOrEqual(500);expect(Math.min(...requests.map(r=>r.n))).toBeGreaterThanOrEqual(1);pass('All API pages within limit');
  expect(new Set(requests.map(r=>`${r.key}:${r.n}`)).size).toBe(requests.length);pass('No duplicate statistics requests');
  const stored=await page.evaluate(async()=>{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('moven-country-statistics',2);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});try{return await new Promise((resolve,reject)=>{const r=db.transaction('films','readonly').objectStore('films').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}finally{db.close();}});
  expect(stored).toHaveLength(1);const ids=stored[0].films.map(f=>f.id);expect(ids.length).toBe(films.length);expect(new Set(ids).size).toBe(films.length);expect(ids.sort((a,b)=>a-b)).toEqual(films.map(f=>f.id));pass('Exact complete persisted catalogue without duplicates');
  const digits=s=>s.replace(/[^0-9]/g,'');expect(digits(await detail.locator('.kgc-stat-summary .kgc-kicker').innerText())).toBe('10027');pass('Complete catalogue count in interface');
  await detail.locator('[data-passport-bucket="7"]').click();
  const before=requests.length;
  for(const count of [20,40,60]){if(count>20)await grid.locator('[data-load-more]').click();await expect(cards).toHaveCount(count);expect(await cards.evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.filmId)))).toEqual(films.slice(0,count).map(f=>f.id));pass(`Exact visible catalogue ${count}`);}
  expect(requests.length).toBe(before);pass('Pagination uses completed catalogue');
  expect(errors).toEqual([]);pass('No JavaScript errors');
  console.log('CHECKS_PASSED:',checks);console.log('PAGE_ERRORS:',errors.length);console.log('MAX_API_PAGE:',Math.max(...requests.map(r=>r.n)));console.log('STATISTICS_REQUESTS:',requests.length);console.log('FT_01_13_PAGINATION_PASS');
});
