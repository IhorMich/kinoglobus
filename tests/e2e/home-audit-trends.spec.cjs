"use strict";
const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");
const {API_KEY} = require("../helpers/tmdb-http-mock.cjs");

test("HOME-AUDIT trends: separate Movie/TV periods, order and eight cards",async({page,context})=>{
  const base=createCatalogHttpMock();
  await installHttpMock(context,{mock:{dispatch(input){
    const {pathname}=new URL(input.url);
    const match=pathname.match(/^\/3\/trending\/(movie|tv)\/(day|week)$/);
    const u=new URL(input.url);
    if(pathname==='/3/discover/movie'&&u.searchParams.get('sort_by')==='vote_average.desc'&&u.searchParams.get('vote_count.gte')==='200'){
      const results=Array.from({length:10},(_,i)=>({id:990000+i,adult:false,media_type:'movie',original_language:'en',title:`ranked-movie-${i}`,original_title:`ranked-movie-${i}`,poster_path:'/test.jpg',vote_average:9-i/10,vote_count:i===0?199:1000,genre_ids:[18],release_date:'2020-03-01'}));
      return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify({results,page:1,total_pages:1})};
    }
    if(!match)return base.dispatch(input);
    const [,media,period]=match;
    const results=Array.from({length:12},(_,i)=>({id:900000+i+(period==='week'?100:0),adult:false,media_type:media,original_language:'en',title:`${media}-${period}-${i}`,name:`${media}-${period}-${i}`,original_title:`${media}-${period}-${i}`,original_name:`${media}-${period}-${i}`,poster_path:'/test.jpg',vote_average:8,vote_count:1000,genre_ids:[18],release_date:'2026-03-01',first_air_date:'2026-03-01'}));
    return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify({results,page:1,total_pages:1})};
  }}});
  await page.addInitScript(key=>localStorage.setItem('tmdbKey',JSON.stringify(key)),API_KEY);
  await page.goto('/',{waitUntil:'domcontentloaded'});
  await expect(page.locator('#kg-launch-splash')).toHaveCount(0,{timeout:15000});
  async function check(media,selector){
    const root=page.locator(selector);
    await expect(root).toBeVisible();
    const cards=root.locator('[data-trend-id]');
    await expect(cards).toHaveCount(8);
    await expect(cards.first()).toContainText(`${media}-day-0`);
    const toggle=root.locator('[data-trend-period]');
    await expect(toggle).toHaveAttribute('data-period','day');
    await toggle.click();
    await expect(cards.first()).toContainText(`${media}-week-0`);
    await expect(cards).toHaveCount(8);
    await toggle.click();
    await expect(cards.first()).toContainText(`${media}-day-0`);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(await page.evaluate(()=>document.documentElement.clientWidth));
  }
  await check('movie','#kg-home-streaming + #kg-home-trends-movie');
  await expect(page.locator('#kg-home-trends-movie + #kg-home-personal-movie')).toHaveCount(1);
  await expect(page.locator('#kg-home-personal-movie + #kg-home-top-movie')).toHaveCount(1);
  await expect(page.locator('#kg-home-top-movie [data-top-id]')).toHaveCount(8);
  await expect(page.locator('#kg-home-top-movie [data-top-id]').first()).toHaveAttribute('data-top-id','990001');
  await expect(page.locator('#kg-home-top-movie .kg-top-rank')).toHaveCount(0);
  await page.locator('#kg-mode-series').click();
  await expect(page.locator('#kg-home-trends-movie')).toBeHidden();
  await check('tv','#kg-series-hub > .kg-sh-platforms + #kg-home-trends-tv');
  await expect(page.locator('#kg-home-trends-tv + #kg-home-personal-tv')).toHaveCount(1);
  await expect(page.locator('#kg-home-personal-tv + #kg-home-top-tv')).toHaveCount(1);
  await expect(page.locator('#kg-home-top-tv .kg-top-rank')).toHaveCount(0);
  await page.locator('.kg-media-switch button').first().click();
  await expect(page.locator('#kg-home-trends-tv')).toBeHidden();
  await expect(page.locator('#kg-home-trends-movie [data-trend-id]')).toHaveCount(8);
  await expect(page.locator('#kg-home-trends-movie + #kg-home-personal-movie')).toHaveCount(1);
  await page.locator('#kg-mode-series').click();
  await expect(page.locator('#kg-home-trends-tv + #kg-home-personal-tv')).toHaveCount(1);
});
