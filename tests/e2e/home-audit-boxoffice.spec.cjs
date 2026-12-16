"use strict";
const {test,expect}=require('../helpers/playwright-fixture.cjs');
const {installHttpMock}=require('../helpers/playwright-http-mock.cjs');
const {createCatalogHttpMock}=require('../helpers/tmdb-http-routes.cjs');
const {API_KEY}=require('../helpers/tmdb-http-mock.cjs');

test('HOME-AUDIT.10 lazy box office: genuine revenue, sorted, bounded, safe, daily cache',async({page,context})=>{
  test.setTimeout(90000);
  const base=createCatalogHttpMock(),calls={discover:0,details:[],active:0,peak:0},errors=[];
  const pending=new Set();let lastActivity=Date.now();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(new URL(r.url()).hostname==='api.themoviedb.org'){pending.add(r);lastActivity=Date.now();}});
  const settled=r=>{if(pending.delete(r))lastActivity=Date.now();};
  page.on('requestfinished',settled);page.on('requestfailed',settled);
  const settle=async()=>{lastActivity=Date.now();await expect.poll(()=>pending.size===0&&Date.now()-lastActivity>=750,{timeout:15000}).toBe(true);};
  const values=[0,800000000,1000000000,400000000,2000000000,1200000000,900000000,600000000,700000000,300000000,100000000,500000000];
  const rows=values.map((revenue,i)=>({id:996100+i,adult:false,media_type:'movie',title:`Box office ${i}`,original_title:`Box office ${i}`,original_language:'en',release_date:'2020-01-01',poster_path:'/test.jpg',vote_average:8,vote_count:1000,genre_ids:[18],revenue}));
  const json=data=>({status:200,headers:{'content-type':'application/json'},body:JSON.stringify(data)});
  await installHttpMock(context,{mock:{async dispatch(input){
    const u=new URL(input.url),q=u.searchParams,p=u.pathname;
    if(p==='/3/discover/movie'&&q.get('sort_by')==='revenue.desc'){
      calls.discover++;expect(q.get('include_adult')).toBe('false');expect(q.has('primary_release_date.lte')).toBe(true);
      return json({page:1,total_pages:1,total_results:rows.length+2,results:[...rows.map(({revenue,...f})=>f),rows[1],{...rows[2],id:996199,adult:true}]});
    }
    const m=p.match(/^\/3\/movie\/(\d+)$/),f=m?rows.find(x=>x.id===Number(m[1])):null;
    if(f){calls.details.push(f.id);calls.active++;calls.peak=Math.max(calls.peak,calls.active);try{await new Promise(r=>setTimeout(r,40));return json({...f,keywords:{keywords:[]},belongs_to_collection:null});}finally{calls.active--;}}
    return base.dispatch(input);
  }}});
  await page.addInitScript(key=>localStorage.setItem('tmdbKey',JSON.stringify(key)),API_KEY);
  const open=async()=>{await page.goto('/',{waitUntil:'domcontentloaded'});await expect(page.locator('#kg-launch-splash')).toHaveCount(0,{timeout:15000});};
  await open();
  const root=page.locator('#kg-home-franchises + #kg-home-boxoffice');
  await expect(root).toBeVisible();expect(calls.discover).toBe(0);
  const cards=root.locator('[data-boxoffice-id]');
  const reveal=async()=>{await root.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await expect(cards).toHaveCount(8,{timeout:25000});};
  const expected=rows.filter(f=>f.revenue>0).sort((a,b)=>b.revenue-a.revenue).slice(0,8).map(f=>f.id);
  await reveal();
  expect(await cards.evaluateAll(els=>els.map(e=>Number(e.dataset.boxofficeId)))).toEqual(expected);
  expect(await cards.locator('[data-boxoffice-revenue]').evaluateAll(els=>els.map(e=>Number(e.dataset.boxofficeRevenue)))).toEqual(expected.map(id=>rows.find(f=>f.id===id).revenue));
  expect(calls.discover).toBe(1);expect(calls.details.length).toBe(12);expect(new Set(calls.details).size).toBe(12);expect(calls.peak).toBeLessThanOrEqual(3);
  await expect(root.locator('.kg-top-rank')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(await page.evaluate(()=>document.documentElement.clientWidth));
  await settle();await open();await reveal();
  expect(calls.discover).toBe(1);expect(calls.details.length).toBe(12);
  await page.evaluate(()=>{const key='kgHomeBoxOffice.v1',data=JSON.parse(localStorage.getItem(key));for(const entry of Object.values(data))entry.day='2000-01-01';localStorage.setItem(key,JSON.stringify(data));});
  await settle();await open();await reveal();
  expect(calls.discover).toBe(2);expect(calls.details.length).toBe(24);
  await page.locator('#kg-mode-series').click();await expect(root).toBeHidden();await settle();
  expect(errors).toEqual([]);
});
