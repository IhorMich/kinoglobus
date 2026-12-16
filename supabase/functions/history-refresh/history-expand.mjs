
import {movieCatalog} from './history-policy.mjs';
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
function validCursor(c){return c&&['movie','tv'].includes(c.media)&&validDate(c.start)&&validDate(c.end)&&c.start<=c.end&&Number.isInteger(c.page)&&c.page>=1&&c.page<=500;}
export function makeDiscover({token,fetcher=fetch}){return async c=>{
 if(!validCursor(c))throw Error('BAD_CURSOR');
 const f=c.media==='movie'?'primary_release_date':'first_air_date';
 const q=new URLSearchParams({language:'en-US',include_adult:'false',sort_by:'vote_count.desc','vote_average.gte':'7','vote_count.gte':c.media==='movie'?'100':'50',page:String(c.page),[f+'.gte']:c.start,[f+'.lte']:c.end});
 const r=await fetcher(`https://api.themoviedb.org/3/discover/${c.media}?${q}`,{headers:{Authorization:`Bearer ${token}`,Accept:'application/json'},signal:AbortSignal.timeout(6000)});
 if(!r.ok)throw Object.assign(Error('DISCOVER_FAILED'),{status:r.status});return r.json();
};}
export async function expandSlice({rpc,lease,discover,maxPages=2,allows=movieCatalog.allows}){
 if(!Number.isInteger(maxPages)||maxPages<1||maxPages>2)throw Error('BAD_BUDGET');
 let requests=0,added=0;
 while(requests<maxPages){
  const c=await rpc('moven_history_expansion_plan',{p_token:lease});if(c===null)return {status:'caught_up',requests,added};if(!validCursor(c))throw Error('BAD_CURSOR');
  requests++;let page;try{page=await discover(c);}catch(e){return {status:'retry',requests,added,http:Number(e?.status)||0};}
  if(page?.page!==c.page||!Number.isInteger(page.total_pages)||page.total_pages<0||page.total_pages>500||!Array.isArray(page.results)||page.results.length>20||((page.total_pages===0||c.page>page.total_pages)&&page.results.length))throw Error('BAD_PAGE');
  const seen=new Set(),field=c.media==='movie'?'release_date':'first_air_date';
  const rows=page.results.filter(r=>{const d=r?.[field];if(!r||!Number.isSafeInteger(r.id)||r.id<=0||seen.has(r.id)||!validDate(d)||d<c.start||d>c.end||r.adult!==false||!Number.isFinite(r.vote_average)||r.vote_average<7||r.vote_average>10||!Number.isInteger(r.vote_count)||r.vote_count<(c.media==='movie'?100:50)||typeof r.poster_path!=='string'||!/^\/[A-Za-z0-9_.-]+$/.test(r.poster_path)||!allows(r))return false;seen.add(r.id);return true;});
  const out=await rpc('moven_history_expansion_apply',{p_token:lease,p_cursor:c,p_total_pages:page.total_pages,p_rows:rows});
  if(!Number.isInteger(out?.added)||out.added<0||out.added>rows.length||out.received!==rows.length)throw Error('BAD_SAVE');added+=out.added;
 }
 return {status:'budget',requests,added};
}
