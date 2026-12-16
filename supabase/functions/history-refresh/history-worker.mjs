import {selectTranslations,localizations} from './history-localization.mjs';

export const LIMITS=Object.freeze({window:14,perDay:12,requests:28,concurrency:2,maxMs:45000,timeout:10000,freshDays:90});
const DAY=86400000;
const dateString=t=>new Date(t).toISOString().slice(0,10);
const identity=r=>`${r.media_type}:${r.tmdb_id}`;
const validDay=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&dateString(Date.parse(s))===s;
const eligible=(media,p)=>p?.adult===false&&Number.isFinite(p.vote_average)&&p.vote_average>=7&&p.vote_average<=10&&Number.isInteger(p.vote_count)&&p.vote_count>=(media==='movie'?100:50)&&typeof p.poster_path==='string'&&/^\/[A-Za-z0-9_.-]+$/.test(p.poster_path);
function validateCandidate(r){
  const field=r.media_type==='movie'?'release_date':'first_air_date';
  return ['movie','tv'].includes(r.media_type)&&Number.isSafeInteger(r.tmdb_id)&&r.tmdb_id>0&&validDay(r.release_date)&&r.calendar_day===r.release_date.slice(5)&&r.payload?.id===r.tmdb_id&&r.payload[field]===r.release_date;
}
export function plan({candidates,records,now,policySha,allows}){
  const t=Date.parse(now);if(!Number.isFinite(t)||!/^[a-f0-9]{64}$/.test(policySha))throw new Error('BAD_INPUT');
  const today=dateString(t), days=Array.from({length:LIMITS.window},(_,i)=>dateString(Date.parse(today)+i*DAY));
  const state=new Map(records.map(r=>[identity(r),r]));
  const groups=new Map(days.flatMap(d=>['movie','tv'].map(m=>[`${d}:${m}`,[]])));
  const seen=new Set();
  for(const r of candidates){
    if(!validateCandidate(r)||!eligible(r.media_type,r.payload)||!allows(r.payload)||seen.has(identity(r)))continue;
    seen.add(identity(r));
    for(const d of days)if(d.slice(5)===r.calendar_day&&r.release_date<d)groups.get(`${d}:${r.media_type}`).push(r);
  }
  const jobs=[];
  for(const [group,rows] of groups){
    rows.sort((a,b)=>b.payload.vote_count-a.payload.vote_count||b.payload.vote_average-a.payload.vote_average||a.tmdb_id-b.tmdb_id);
    // Skip current exclusions, and consider reserve rows below the first 12.
    let slots=0;
    for(const r of rows){
      const rec=state.get(identity(r));
      const age=t-Date.parse(rec?.verified_at);
      const fresh=rec?.policy_sha256===policySha&&rec.release_date===r.release_date&&age>=0&&age<LIMITS.freshDays*DAY;
      if(fresh&&rec.status==='excluded')continue;
      if(slots++>=LIMITS.perDay)break;
      if(fresh&&rec.status==='verified')continue;
      jobs.push({...r,target_day:group.slice(0,10)});
    }
  }
  return jobs;
}
export function evaluate(r,detail,allows){
  if(!validateCandidate(r))throw new Error('INVALID_CANDIDATE');
  const field=r.media_type==='movie'?'release_date':'first_air_date';
  const kwField=r.media_type==='movie'?'keywords':'results';
  if(detail?.id!==r.tmdb_id||typeof detail.adult!=='boolean'||detail[field]!==r.release_date)throw new Error('METADATA_MISMATCH');
  const keywords=detail.keywords?.[kwField];
  if(!Array.isArray(keywords)||!keywords.every(k=>k&&typeof k.name==='string'))throw new Error('INVALID_KEYWORDS');
  const payload={...r.payload,keywords:{[kwField]:keywords}};
  for(const k of ['adult','title','name','original_title','original_name','vote_average','vote_count','poster_path'])if(Object.hasOwn(detail,k))payload[k]=detail[k];
  const status=eligible(r.media_type,payload)&&allows(payload)?'verified':'excluded';
  if(status==='verified')payload.history_localizations=localizations(r.media_type,payload,selectTranslations(r.media_type,detail.translations?.translations),allows);
  return {status,payload};
}
// save must atomically persist each outcome, and remove any previous public verified row on exclusion.
// A future SQL lease must fence all saves; this core alone does not provide cross-process locking.
export async function runSlice({jobs,fetchDetail,save,allows,policySha,now=()=>Date.now()}){
  const start=now();let requests=0,verified=0,excluded=0,errors=0,stopped=null;
  for(let i=0;i<jobs.length&&requests<LIMITS.requests;i+=LIMITS.concurrency){
    if(now()-start>LIMITS.maxMs-LIMITS.timeout){stopped='TIME_BUDGET';break;}
    const batch=jobs.slice(i,i+Math.min(LIMITS.concurrency,LIMITS.requests-requests));requests+=batch.length;
    const results=await Promise.all(batch.map(async r=>{
      try{const detail=await fetchDetail(r,LIMITS.timeout);return {r,...evaluate(r,detail,allows)};}
      catch(e){return {r,error:Number(e?.status)||0};}
    }));
    for(const x of results){
      if(Object.hasOwn(x,'error')){errors++;if([401,403,429].includes(x.error))stopped=`HTTP_${x.error}`;continue;}
      await save({media_type:x.r.media_type,tmdb_id:x.r.tmdb_id,release_date:x.r.release_date,calendar_day:x.r.calendar_day,status:x.status,payload:x.payload,verified_at:new Date(now()).toISOString(),policy_sha256:policySha});
      if(x.status==='verified')verified++;else excluded++;
    }
    if(stopped)break;
  }
  return {requests,verified,excluded,errors,unresolved:jobs.length-verified-excluded,stopped};
}
