"use strict";
const {test,expect}=require('../helpers/playwright-fixture.cjs');
const {installHttpMock}=require('../helpers/playwright-http-mock.cjs');
const {createCatalogHttpMock}=require('../helpers/tmdb-http-routes.cjs');
const {API_KEY}=require('../helpers/tmdb-http-mock.cjs');

test('HOME-AUDIT.09 lazy franchises: budget, unique collections, safe chronological parts, daily cache',async({page,context})=>{
  test.setTimeout(90000);
  const base=createCatalogHttpMock(), calls={discover:0,metadata:[],collections:[]},errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const pending = new Set();
  let lastActivity = Date.now();

  page.on('request', r => {
    if(new URL(r.url()).hostname === 'api.themoviedb.org'){
      pending.add(r);
      lastActivity = Date.now();
    }
  });

  function settled(r){
    if(pending.delete(r)) lastActivity = Date.now();
  }

  page.on('requestfinished', settled);
  page.on('requestfailed', settled);

  const film=(id,year,extra={})=>({id,adult:false,media_type:'movie',title:`Film ${id}`,original_title:`Film ${id}`,original_language:'en',release_date:`${year}-01-01`,poster_path:'/test.jpg',vote_average:8,vote_count:1000,genre_ids:[18],...extra});
  const seedPairs=[[1241, 671], [119, 120], [10, 11], [295, 22], [263, 272], [2344, 603], [87359, 954], [264, 105], [328, 329], [84, 85], [9485, 9799], [10194, 862], [2150, 808], [645, 646], [131635, 70160], [9888, 771], [8650, 1858], [8091, 348], [1575, 1366], [86066, 20352], [726871, 438631], [453993, 293660], [137697, 12], [121938, 49051]];
  const seeds=new Map(seedPairs);
  const json=data=>({status:200,headers:{'content-type':'application/json'},body:JSON.stringify(data)});
  await installHttpMock(context,{mock:{dispatch(input){
    const u=new URL(input.url),p=u.pathname,q=u.searchParams;
    if(p==='/3/discover/movie'&&q.get('sort_by')==='popularity.desc'&&q.get('vote_count.gte')==='100'&&!q.has('with_genres')&&!q.has('region')&&!q.has('with_origin_country'))calls.discover++;
    const m=p.match(/^\/3\/collection\/(\d+)$/);
    if(m){
      const id=Number(m[1]),anchor=seeds.get(id);
      if(anchor){
        calls.collections.push(id);
        // First seed has a wrong membership: reserve must replace it.
        const parts=calls.collections.length===1?[film(990001,2010),film(990002,2020)]:[
          film(990000+id,2022),film(anchor,2010),film(980000+id,2000,{adult:true}),film(anchor,2010),film(970000+id,2023,{adult:undefined})];
        return json({id,name:`Saga ${id}`,poster_path:'/test.jpg',parts});
      }
    }
    return base.dispatch(input);
  }}});
  await page.addInitScript(key=>localStorage.setItem('tmdbKey',JSON.stringify(key)),API_KEY);
  const open=async()=>{await page.goto('/',{waitUntil:'domcontentloaded'});await expect(page.locator('#kg-launch-splash')).toHaveCount(0,{timeout:15000});};
  await open();
  const root=page.locator('#kg-home-top-movie + #kg-home-franchises');
  await expect(root).toBeVisible();
  expect(calls.collections).toHaveLength(0);
  await root.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  const cards=root.locator('[data-franchise-id]');
  await expect(cards).toHaveCount(8,{timeout:20000});
  expect(calls.discover).toBe(0);
  expect(calls.collections).toHaveLength(9);
  expect(new Set(calls.collections).size).toBe(9);
  const shown=await cards.evaluateAll(els=>els.map(e=>Number(e.dataset.franchiseId)));
  expect([...shown].sort((a,b)=>a-b)).toEqual(calls.collections.slice(1).sort((a,b)=>a-b));
  const first=shown[0];
  await cards.first().evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await cards.first().click();
  const parts=root.locator('[data-franchise-part]');
  await expect(parts).toHaveCount(2);
  expect(await parts.evaluateAll(els=>els.map(e=>Number(e.dataset.franchisePart)))).toEqual([seeds.get(first),990000+first]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(await page.evaluate(()=>document.documentElement.clientWidth));
  await root.locator('[data-franchise-close]').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await root.locator('[data-franchise-close]').click();
  await expect(root.locator('[data-franchise-expanded]')).toBeHidden();
  await page.locator('#kg-mode-series').click();
  await expect(root).toBeHidden();

  lastActivity = Date.now();

  await expect.poll(
    () => pending.size === 0 &&
          Date.now() - lastActivity >= 750,
    {timeout: 15000}
  ).toBe(true);

  console.log("TMDB REQUESTS SETTLED: PASS");
  await open();
  await root.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await expect(cards).toHaveCount(8,{timeout:20000});
  expect(calls.discover).toBe(0);expect(calls.collections).toHaveLength(9);
  expect(await cards.evaluateAll(els=>els.map(e=>Number(e.dataset.franchiseId)))).toEqual(shown);
  expect(errors).toEqual([]);
});
