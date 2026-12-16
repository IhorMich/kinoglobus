const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../exact-top.js'),'utf8');
function engine(){const window={};vm.runInNewContext(source,{window,Date,Map,Set,Number,Math,Error});return window.KGExactTop;}
const film=(id,r,v,adult=false)=>({id,vote_average:r,vote_count:v,adult});
function metadata(rows){const r=rows.map(f=>f.vote_average),v=rows.map(f=>f.vote_count);return {count:rows.length,valid:true,rMin:Math.min(...r),rMax:Math.max(...r),vMax:Math.max(...v),ratingDescending:r.every((x,i)=>!i||x<=r[i-1]),votesDescending:v.every((x,i)=>!i||x<=v[i-1])};}
function catalogue(rows,{pageSize=20,transform=x=>x}={}){const calls=[];return {calls,async fetchPage(q){calls.push({...q});assert.ok(q.page<=500);const filtered=rows.filter(f=>f.vote_count>=Number(q['vote_count.gte']||1)&&f.vote_count<=Number(q['vote_count.lte']??Infinity)&&f.vote_average>=Number(q['vote_average.gte']||0)&&f.vote_average<=Number(q['vote_average.lte']??10));const key=q.sort_by==='vote_count.desc'?'vote_count':'vote_average';filtered.sort((a,b)=>b[key]-a[key]);const raw=filtered.slice((q.page-1)*pageSize,q.page*pageSize);return transform({page:q.page,total_pages:Math.ceil(filtered.length/pageSize),total_results:filtered.length,results:raw.filter(f=>f.adult===false),_kgRankingPage:metadata(raw)},q);}};}
const options=c=>({params:{},fetchPage:c.fetchPage,allows:f=>f.adult===false});
test('finds weighted winner beyond raw first 20 and most-voted first 20',async()=>{const e=engine(),rows=[...Array.from({length:20},(_,i)=>film(i+1,8,30000+i)),...Array.from({length:20},(_,i)=>film(i+21,9,1000)),film(41,8.9,10000)];const c=catalogue(rows),r=await e.search(options(c));assert.equal(r.winner.id,41);assert.ok(c.calls.some(q=>q.page===2));assert.equal(r.exact,true);});
test('includes low-vote films instead of imposing historical 3000-vote threshold',async()=>{const e=engine(),c=catalogue([film(1,10,100),film(2,6,20000)]),r=await e.search(options(c));assert.equal(r.winner.id,1);});
test('stops only after a bound proves remaining pages cannot beat leader',async()=>{const e=engine(),c=catalogue([film(1,9.9,10000),...Array.from({length:100},(_,i)=>film(i+2,7,100))]);const r=await e.search(options(c));assert.equal(r.winner.id,1);assert.ok(c.calls.length<=2);});
test('raw metadata survives fully filtered pages',async()=>{const e=engine(),c=catalogue([...Array.from({length:40},(_,i)=>film(i+1,9.9,10000,true)),film(41,8,100)]);const r=await e.search(options(c));assert.equal(r.winner.id,41);});
test('handles ratings below prior mean and ties',async()=>{const e=engine(),c=catalogue([film(1,5,10000),film(2,4,1),film(3,4,1)]);const r=await e.search({...options(c),params:{'vote_average.lte':5}});assert.ok([2,3].includes(r.winner.id));});
test('partitions catalogue beyond 500 API pages without requesting page 501',async()=>{const e=engine(),rows=[...Array.from({length:502},(_,i)=>film(i+1,9,2000)),film(503,8.9,10000),film(504,8,20000)];const c=catalogue(rows,{pageSize:1});const r=await e.search(options(c));assert.equal(r.winner.id,503);assert.ok(c.calls.some(q=>q['vote_count.lte']<20000));});
test('rejects unverifiable single vote band beyond 500 pages',async()=>{const e=engine(),c=catalogue([film(1,8,100)],{transform:d=>({...d,total_pages:501,total_results:10001,_kgRankingPage:{...d._kgRankingPage,rMin:9}})});await assert.rejects(e.search(options(c)),/TOP_/);});
test('rejects changed page totals, invalid ordering, and network failure',async()=>{for(const kind of ['total','order','network']){const e=engine(),rows=[...Array.from({length:20},(_,i)=>film(i+1,8,30000+i)),...Array.from({length:20},(_,i)=>film(i+21,9,1000)),film(41,8.9,10000)];const c=catalogue(rows,{transform:(d,q)=>{if(q.page===2){if(kind==='network')throw new Error('offline');if(kind==='total')d.total_results++;if(kind==='order')d._kgRankingPage.ratingDescending=false;}return d;}});await assert.rejects(e.search(options(c)));}});
test('ranks a complete single page despite inconsistent TMDB rating order',async()=>{
    const rows=[film(1,8.32,11029),film(2,8.4,7378),film(3,8.486,4518),film(4,8.5,2191)];
    const transform=(data,query)=>{
        if(query.sort_by==='vote_average.desc'){
            const middle=data.results[1];
            data.results[1]=data.results[2];
            data.results[2]=middle;
            data._kgRankingPage.ratingDescending=false;
            data._kgRankingPage.uniqueIds=true;
        }
        return data;
    };
    const catalog=catalogue(rows,{transform});
    const result=await engine().search(options(catalog));
    assert.equal(result.winner.id,2);
    assert.ok(result.exact);
    for(const kind of ['incomplete','duplicate']){
        const broken=catalogue(rows,{transform:(data,query)=>{
            transform(data,query);
            if(query.sort_by==='vote_average.desc'){
                if(kind==='incomplete')data.total_results++;
                else data._kgRankingPage.uniqueIds=false;
            }
            return data;
        }});
        await assert.rejects(engine().search(options(broken)),{code:'TOP_CATALOG_CHANGED'});
    }
});
test('verified empty results, cache reuse and media-key isolation',async()=>{const e=engine(),empty=catalogue([]);assert.equal(await e.search(options(empty)),null);const c=catalogue([film(1,8,20)]);await e.search({...options(c),cacheKey:'movie'});const n=c.calls.length;await e.search({...options(c),cacheKey:'movie'});assert.equal(c.calls.length,n);await e.search({...options(c),cacheKey:'tv'});assert.ok(c.calls.length>n);});
test('matches exhaustive ranking for deterministic varied catalogues',async()=>{let state=12345;const rand=()=>((state=(state*1664525+1013904223)>>>0)/2**32);for(let k=0;k<100;k++){const e=engine(),rows=Array.from({length:150},(_,i)=>film(i+1,Math.round(rand()*100)/10,1+Math.floor(rand()*40000),rand()<.1)),min=k%3===0?6:0,max=k%4===0?5:10;if(min>max)continue;const eligible=rows.filter(f=>!f.adult&&f.vote_average>=min&&f.vote_average<=max);const c=catalogue(rows),r=await e.search({...options(c),params:{'vote_average.gte':min,'vote_average.lte':max}});if(!eligible.length)assert.equal(r,null);else assert.ok(Math.abs(e.score(r.winner)-Math.max(...eligible.map(e.score)))<1e-9);}});
test('catalogue adapter exposes numerical frontier without leaking rejected rows',async()=>{const rows=[film(1,10,100,true),film(2,9,80),film(3,8,50,true)],ctx={window:{},URL,fetch:async()=>({ok:true,status:200,json:async()=>({page:1,total_pages:1,total_results:3,results:rows})})};vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(__dirname,'../catalog-safety.js'),'utf8')+';globalThis.catalog=movieCatalog',ctx);const d=await(await ctx.catalog.request('https://api.themoviedb.org/3/discover/movie?sort_by=vote_average.desc')).json();assert.deepEqual(Array.from(d.results,x=>x.id),[2]);assert.equal(d._kgRankingPage.rMin,8);assert.equal(d._kgRankingPage.vMax,100);assert.equal(d._kgRankingPage.count,3);assert.equal(d._kgRankingPage.uniqueIds,true);});
test('respects the series minimum-vote eligibility throughout exact ranking',async()=>{const e=engine(),c=catalogue([film(1,10,100),film(2,7,200),film(3,8,300)]);const r=await e.search({...options(c),params:{'vote_count.gte':200}});assert.equal(r.winner.id,3);assert.equal(r.votes,200);assert.ok(c.calls.every(q=>q['vote_count.gte']>=200));});
