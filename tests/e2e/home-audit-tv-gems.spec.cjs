"use strict";
const {test,expect}=require('../helpers/playwright-fixture.cjs');
const {installHttpMock}=require('../helpers/playwright-http-mock.cjs');
const {createCatalogHttpMock}=require('../helpers/tmdb-http-routes.cjs');
const {API_KEY}=require('../helpers/tmdb-http-mock.cjs');

const scenarios=[
  {name:'one page is sufficient',firstSize:12,initialPages:[1],finalPages:[1]},
  {name:'late exclusions require the second page',firstSize:9,initialPages:[1],finalPages:[1,2]},
  {name:'fill from the third page when needed',firstSize:5,initialPages:[1,2,3],finalPages:[1,2,3]}
];

for(const {name,firstSize,initialPages,finalPages} of scenarios){
test(`HOME-AUDIT.10 TV hidden gems: ${name}`,async({page,context})=>{
  const base=createCatalogHttpMock(),calls=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const row=(id,changes={})=>({id,adult:false,media_type:'tv',name:`Gem ${id}`,original_name:`Gem ${id}`,original_language:'en',poster_path:'/test.jpg',backdrop_path:'/test.jpg',vote_average:8.2,vote_count:300,genre_ids:[18],first_air_date:'2015-03-01',overview:'Fixture',...changes});
  const pool=Array.from({length:24},(_,i)=>row(987100+i));
  const json=body=>({status:200,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  await installHttpMock(context,{mock:{dispatch(input){
    const u=new URL(input.url),q=u.searchParams;
    if(u.pathname==='/3/discover/tv'&&q.get('vote_count.lte')==='1500'){
      calls.push({page:Number(q.get('page')),min:q.get('vote_count.gte'),rating:q.get('vote_average.gte')});
      const n=Number(q.get('page'));
      const results=n===1
        ? [...pool.slice(0,firstSize),row(987900,{vote_count:99}),row(987901,{vote_count:1501}),row(987902,{vote_average:7.4}),row(987903,{adult:true}),row(987904,{poster_path:null})]
        : n===2?[pool[0],...pool.slice(12,14)]:pool.slice(14);
      return json({page:n,total_pages:3,total_results:30,results});
    }
    if(/^\/3\/trending\/tv\/(day|week)$/.test(u.pathname))return json({page:1,total_pages:1,results:[pool[0],...Array.from({length:8},(_,i)=>row(988000+i))]});
    return base.dispatch(input);
  }}});
  await page.addInitScript(key=>localStorage.setItem('tmdbKey',JSON.stringify(key)),API_KEY);
  await page.goto('/',{waitUntil:'domcontentloaded'});
  await expect(page.locator('#kg-launch-splash')).toHaveCount(0,{timeout:15000});
  expect(calls).toHaveLength(0);
  await page.locator('#kg-mode-series').click();
  const root=page.locator('#kg-home-top-tv + #kg-home-gems-tv'),cards=root.locator('[data-gems-id]');
  await expect(root).toBeVisible();
  await expect(page.locator('#kg-series-hub')).not.toHaveAttribute('aria-busy','true',{timeout:30000});
  await root.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await expect(cards).toHaveCount(8,{timeout:20000});
  const ids=()=>cards.evaluateAll(nodes=>nodes.map(n=>Number(window.KGSeries.rawId(Number(n.dataset.gemsId)))));
  const first=await ids();
  expect(new Set(first).size).toBe(8);expect(first.every(id=>id>=987101&&id<=987123)).toBe(true);
  expect(calls.map(call=>call.page)).toEqual(initialPages);
  // Use the existing public recommendations UI to introduce a duplicate.
  await page.evaluate(f=>window.KGHomeRecommendations.showSeries([window.KGSeries.normalize(f)]),pool.find(f=>f.id===first[0]));
  await expect.poll(ids).not.toContain(first[0]);
  await expect(cards).toHaveCount(8);
  expect(calls.map(call=>call.page)).toEqual(finalPages);
  expect(calls.every(({min,rating})=>min==='100'&&rating==='7.5')).toBe(true);
  await page.evaluate(()=>window.KGHomeRecommendations.hideSeries());
  if(initialPages.length===finalPages.length) await expect.poll(ids).toEqual(first);
  else await expect(cards).toHaveCount(8);
  expect(calls.map(call=>call.page)).toEqual(finalPages);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(await page.evaluate(()=>document.documentElement.clientWidth));
  expect(errors).toEqual([]);
});
}
