"use strict";
const {test,expect}=require('../helpers/playwright-fixture.cjs');
const {installHttpMock}=require('../helpers/playwright-http-mock.cjs');
const {createCatalogHttpMock}=require('../helpers/tmdb-http-routes.cjs');
const {API_KEY}=require('../helpers/tmdb-http-mock.cjs');
test('HOME-AUDIT.12 cinema modes, eligibility, lazy loading, cache and width',async({page,context})=>{
 const base=createCatalogHttpMock(),calls=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
 const row=(media,id,date,extra={})=>({id,adult:false,media_type:media,title:'Cinema '+id,name:'Cinema '+id,original_title:'Cinema '+id,original_name:'Cinema '+id,original_language:'en',poster_path:'/test.jpg',backdrop_path:'/test.jpg',vote_average:8.1,vote_count:300,genre_ids:[18],release_date:date,first_air_date:date,overview:'Fixture',...extra});
 await installHttpMock(context,{mock:{dispatch(input){const u=new URL(input.url),q=u.searchParams;const m=/^\/3\/discover\/(movie|tv)$/.exec(u.pathname);if(m&&q.get('vote_average.gte')==='7.5'&&q.get('sort_by')==='vote_count.desc'&&q.get('vote_count.gte')===(m[1]==='movie'?'100':'50')){const media=m[1],date=media==='movie'?'primary_release_date':'first_air_date',country=q.get('with_origin_country'),start=q.get(date+'.gte'),end=q.get(date+'.lte');if(country||start||end==='1999-12-31'){calls.push({media,country,start,end,page:q.get('page')});const year=start?start.slice(0,4):end==='1999-12-31'?'1985':'2015',id=987600+(media==='tv'?100:0)+(start?40:country==='FR'?20:country?0:60),items=Array.from({length:10},(_,i)=>row(media,id+i,year+'-05-01',country?{origin_country:[country]}:{}));return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify({page:1,total_pages:4,total_results:80,results:[items[0],items[0],row(media,id+99,year+'-05-01',{adult:true}),...items.slice(1)]})};}}return base.dispatch(input);}}});
 await page.addInitScript(key=>localStorage.setItem('tmdbKey',JSON.stringify(key)),API_KEY);await page.goto('/',{waitUntil:'domcontentloaded'});await expect(page.locator('#kg-launch-splash')).toHaveCount(0,{timeout:15000});
 const movie=page.locator('#kg-home-history-movie + #kg-home-cinema-movie');await expect(movie).toBeVisible();expect(calls).toHaveLength(0);await movie.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));const cards=movie.locator('[data-cinema-id]');await expect(cards).toHaveCount(8,{timeout:20000});expect(calls.map(x=>x.country)).toEqual(['JP']);
 // HOME-AUDIT.12: themed selector computed styles.
 const checkSelectorStyle=async(rail,attribute,mode)=>{
   const field=rail.locator('select['+attribute+']');
   await expect(field).toBeVisible();
   const styles=await field.evaluate((el,mode)=>{
     const button=el.closest('.kg-home-cinema').querySelector('[data-cinema-mode="'+mode+'"]');
     const b=getComputedStyle(button),s=getComputedStyle(el);
     const result={height:s.height,buttonHeight:b.height,radius:s.borderRadius,buttonRadius:b.borderRadius,background:s.backgroundColor,buttonBackground:b.backgroundColor,arrow:s.backgroundImage,accent:b.color};
     el.focus({preventScroll:true});
     const f=getComputedStyle(el);result.outline=f.outlineColor;result.outlineStyle=f.outlineStyle;result.border=f.borderTopColor;result.shadow=f.boxShadow;el.blur();return result;
   },mode);
   expect(styles.height).toBe(styles.buttonHeight);
   expect(styles.radius).toBe(styles.buttonRadius);
   expect(styles.background).toBe(styles.buttonBackground);
   expect(styles.arrow).toContain('linear-gradient');
   expect(styles.outline).toBe(styles.accent);
   expect(styles.border).toBe(styles.accent);
   expect(styles.outlineStyle).toBe('solid');
   expect(styles.shadow).toBe('none');
 };
 await checkSelectorStyle(movie,'data-cinema-country','world');
 await movie.locator('[data-cinema-country]').selectOption('FR');await expect(cards.first()).toHaveAttribute('data-cinema-id','987620');await movie.locator('[data-cinema-mode="classic"]').click();await expect(cards.first()).toHaveAttribute('data-cinema-id','987660');await movie.locator('[data-cinema-mode="decade"]').click();await expect(cards.first()).toHaveAttribute('data-cinema-id','987640');await checkSelectorStyle(movie,'data-cinema-decade','decade');await movie.locator('[data-cinema-mode="world"]').click();await expect(cards.first()).toHaveAttribute('data-cinema-id','987620');expect(calls.filter(x=>x.media==='movie')).toHaveLength(4);
 await page.locator('#kg-mode-series').click();const tv=page.locator('#kg-home-history-tv + #kg-home-cinema-tv');await expect(tv).toBeVisible();await tv.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));await expect(tv.locator('[data-cinema-id]')).toHaveCount(8,{timeout:20000});await expect(movie).toBeHidden();expect(await tv.locator('[data-cinema-id]').evaluateAll(nodes=>nodes.map(n=>Number(window.KGSeries.rawId(Number(n.dataset.cinemaId)))))).toEqual(Array.from({length:8},(_,i)=>987700+i));expect(calls.filter(x=>x.media==='tv')).toHaveLength(1);await checkSelectorStyle(tv,'data-cinema-country','world');expect(calls.every(x=>x.page==='1')).toBe(true);expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(await page.evaluate(()=>document.documentElement.clientWidth));expect(errors).toEqual([]);
});