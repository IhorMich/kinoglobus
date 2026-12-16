
import {plan,runSlice} from './history-worker.mjs';
import {movieCatalog} from './history-policy.mjs';
export const makeRpc=({url,key,fetcher=fetch})=>async(name,args)=>{
 const response=await fetcher(`${url.replace(/\/$/,'')}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify(args),signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw new Error('RPC_FAILED');
 const text=await response.text();return text?JSON.parse(text):null;
};
export function makeDetail({token,fetcher=fetch}){return async(r,timeout)=>{
 if(!['movie','tv'].includes(r.media_type)||!Number.isSafeInteger(r.tmdb_id)||r.tmdb_id<=0)throw Error('BAD_ID');
 const response=await fetcher(`https://api.themoviedb.org/3/${r.media_type}/${r.tmdb_id}?language=en-US&append_to_response=keywords,translations`,{headers:{Authorization:`Bearer ${token}`,Accept:'application/json'},signal:AbortSignal.timeout(timeout)});
 if(!response.ok)throw Object.assign(Error('TMDB_FAILED'),{status:response.status});return response.json();
};}
export async function refresh({rpc,fetchDetail,policySha,expand}){
 const started=Date.now();
 const lease=await rpc('moven_history_claim',{p_policy:policySha});
 if(lease===null)return {status:'not_acquired'};
 if(typeof lease!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(lease))throw Error('INVALID_LEASE');
 try{
  const snapshot=await rpc('moven_history_plan',{p_token:lease});
  if(snapshot?.policySha!==policySha||!Array.isArray(snapshot.candidates)||!Array.isArray(snapshot.records))throw Error('BAD_PLAN');
  const jobs=plan({...snapshot,allows:movieCatalog.allows});
  const result=await runSlice({jobs,fetchDetail,policySha,allows:movieCatalog.allows,save:record=>rpc('moven_history_save',{p_token:lease,p_record:record})});
  const expansion=expand&&!result.unresolved&&Date.now()-started<45000?await expand({rpc,lease}):null;
  return {status:result.unresolved?'partial':'complete',...result,...(expansion?{expansion}:{})};
 }finally{if(await rpc('moven_history_release',{p_token:lease})!==true)throw Error('LEASE_RELEASE_FAILED');}
}
const encoder=new TextEncoder();
async function equal(a,b){const [x,y]=await Promise.all([a,b].map(s=>crypto.subtle.digest('SHA-256',encoder.encode(s))));const u=new Uint8Array(x),v=new Uint8Array(y);let diff=0;for(let i=0;i<u.length;i++)diff|=u[i]^v[i];return diff===0;}
export function makeHandler({token,run}){
 if(typeof token!=='string'||token.length<32||/\s/.test(token))throw Error('INVALID_DISPATCH_TOKEN');
 return async request=>{
  if(request.method!=='POST')return new Response(null,{status:405});
  if(!await equal(request.headers.get('authorization')||'',`Bearer ${token}`))return new Response(null,{status:401});
  try{const result=await run();return Response.json(result,{status:200,headers:{'Cache-Control':'no-store'}});}
  catch{return Response.json({status:'failed'},{status:500,headers:{'Cache-Control':'no-store'}});}
 };
}
