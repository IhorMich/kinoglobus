import {planPolicy} from './policy-plan.mjs';
import {prepareManualWork,assignmentDigest} from './manual-work.mjs';
import {classifyEditorial} from '../_shared/editorial-policy.mjs';

const readRoutes = new Set(['status','overview','automation','policy']);
const writeRoutes = new Map([
  ['set-pin','p_date p_media p_expected_id p_pinned p_revision'],
  ['reserve','p_media p_date p_limit p_offset p_category p_available_only'],
  ['replace','p_date p_media p_expected_id p_new_id p_revision'],
  ['reserve-catalog','p_media p_category p_status p_search p_min_rating p_limit p_offset'],
  ['classic-catalog','p_date p_media p_search p_eligible_only p_limit p_offset'],
  ['classic-preview','p_date p_media p_new_id'],
  ['place-classic','p_date p_media p_expected_id p_new_id p_revision'],
  ['history','p_feed p_kind p_media p_before p_limit'],
  ['set-automation','p_daily p_weekly'],
  ['automation-run','p_kind'],
  ['save-policy','p_movie_e_rating p_movie_e_votes p_movie_d_rating p_movie_d_votes p_tv_e_rating p_tv_e_votes p_tv_d_rating p_tv_d_votes p_movie_e_percent p_tv_e_percent']
]);

function exactKeys(body, keys) {
  return Object.keys(body).length === keys.length && keys.every(key => Object.hasOwn(body,key));
}

async function parseBody(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '')) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let text = '';
  let size = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value,{stream:true});
    }
    const body = JSON.parse(text + decoder.decode());
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export function createAdminHandler({supabaseUrl,publicKey,siteOrigin,fetchUpstream=fetch,searchTmdb,loadManualEvidence,writeManualAssignment}) {
  if (!supabaseUrl || !publicKey || !siteOrigin) throw Error('Missing admin configuration');

  const headers = {
    'Access-Control-Allow-Origin':siteOrigin,
    'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':'authorization, content-type',
    'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff',
    'Vary':'Origin'
  };

  function reply(status, body) {
    return body === undefined ? new Response(null,{status,headers})
      : Response.json(body,{status,headers});
  }

  async function send(path, method, body, token) {
    const headers = {apikey:publicKey,Accept:'application/json','Content-Type':'application/json'};
    if (token) headers.Authorization = 'Bearer '+token;
    const response = await fetchUpstream(supabaseUrl+path,{
      method,headers,body:body === undefined ? undefined : JSON.stringify(body),
      redirect:'error',signal:AbortSignal.timeout(10000)
    });
    const data = await response.json().catch(() => null);
    return {status:response.status,data};
  }

  const rpc = (name, body, token) => send('/rest/v1/rpc/moven_editorial_admin_'+name,'POST',body,token);

  function result(response) {
    if (response.status === 200 && response.data !== null) return reply(200,response.data);
    if ([401,403,429].includes(response.status)) return reply(response.status);
    const error = response.data?.message;
    if (typeof error === 'string' && /^EDITORIAL_[A-Z_]{1,80}$/.test(error)) {
      return reply(409,{error});
    }
    return reply(response.status === 400 ? 400 : 502);
  }

  return async request => {
    if (request.headers.get('Origin') !== siteOrigin) return new Response(null,{status:403});
    if (request.method === 'OPTIONS') return reply(204);
    const url = new URL(request.url);
    const route = url.pathname.match(/\/editorial-admin\/([a-z-]+)$/)?.[1];
    if (!route) return reply(404);

    try {
      let body;
      if (request.method === 'POST') {
        body = await parseBody(request);
        if (!body) return reply(400);
      }
      if (request.method === 'POST' && route === 'login') {
        if (!exactKeys(body,['email','password']) || typeof body.email !== 'string' ||
            body.email.length > 254 || !body.email || typeof body.password !== 'string' ||
            !body.password || body.password.length > 1024) return reply(400);
        const login = await send('/auth/v1/token?grant_type=password','POST',body);
        if ([400,401,429].includes(login.status)) return reply(login.status);
        const token = login.data?.access_token;
        if (login.status !== 200 || typeof token !== 'string') return reply(502);
        const access = await rpc('status',{},token);
        if (access.data?.authorized !== true) return result(access);
        return reply(200,{accessToken:token});
      }

      const token = request.headers.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/)?.[1];
      if (!token || token.length > 8192) return reply(401);

      if (request.method === 'GET') {
        if (readRoutes.has(route) && !url.search) return result(await rpc(route,{},token));
        if (route === 'calendar' && url.searchParams.size === 1) {
          const month = url.searchParams.get('month');
          if (!/^\d{4}-\d{2}-01$/.test(month ?? '')) return reply(400);
          return result(await rpc('calendar',{p_month:month},token));
        }
        return reply(404);
      }

      if (request.method !== 'POST' || url.search) return reply(405);
      if (route === 'logout') {
        if (!exactKeys(body,[])) return reply(400);
        const logout = await send('/auth/v1/logout?scope=local','POST',undefined,token);
        return reply([200,204,401,403].includes(logout.status) ? 204 : 502);
      }
      if (route === 'set-password') {
        if (!exactKeys(body,['password']) || typeof body.password !== 'string' ||
            body.password.length < 12 || body.password.length > 1024) return reply(400);
        const access = await rpc('status',{},token);
        if (access.data?.authorized !== true) return result(access);
        const changed = await send('/auth/v1/user','PUT',body,token);
        if (changed.status === 200) return reply(204);
        return reply([400,401,403,422,429].includes(changed.status) ? changed.status : 502);
      }
      if (route === 'policy-preview' || route === 'activate-policy') {
        const activate = route === 'activate-policy';
        const keys = ['today','activeVersion','draftVersion','revision','planDigest'];
        if (!exactKeys(body,activate ? keys : [])) return reply(400);
        const source = await rpc('policy_preview',{},token);
        if (source.status !== 200) return result(source);
        const {entries,...preview} = await planPolicy(source.data);
        if (!activate) return reply(200,preview);
        if (!preview.ready || keys.some(k => preview[k] !== body[k])) {
          return reply(409,{error:'EDITORIAL_STALE_INPUT'});
        }
        return result(await rpc('activate_policy',{
          p_today:preview.today,p_active:preview.activeVersion,p_draft:preview.draftVersion,
          p_revision:preview.revision,p_entries:entries
        },token));
      }

      if (route === 'tmdb-search') {
        if (!exactKeys(body,['media','query','page','mode']) ||
            !['movie','tv'].includes(body.media) ||
            !['title','id'].includes(body.mode) ||
            typeof body.query !== 'string' ||
            !body.query.trim() ||
            body.query.trim().length > 120 ||
            !Number.isInteger(body.page) ||
            body.page < 1 || body.page > 500) {
          return reply(400);
        }

        if (body.mode === 'id' &&
            (body.page !== 1 ||
             !/^[1-9]\d{0,15}$/.test(body.query.trim()) ||
             !Number.isSafeInteger(Number(body.query)))) {
          return reply(400);
        }

        const access=await rpc('status',{},token);

        if (access.status !== 200) return result(access);
        if (access.data?.authorized !== true) return reply(403);

        if (typeof searchTmdb !== 'function') return reply(503);

        try {
          const data=await searchTmdb(
            body.media,body.query.trim(),body.page,body.mode
          );

          return reply(200,data);
        } catch(error) {
          return reply(
            error?.status === 429 ? 429 : 502
          );
        }
      }


      if (['tmdb-preview','tmdb-place',
           'tmdb-move-preview','tmdb-move-place'].includes(route)) {
        const moving=route.startsWith('tmdb-move-');
        const placing=route.endsWith('-place');
        const keys=[
          'p_date','p_media','p_expected_id',
          'p_new_id','p_revision'
        ];

        if (!exactKeys(body,placing
            ?[...keys,'reason','acceptException','previewDigest']
            :keys) ||
            !/^\d{4}-\d{2}-\d{2}$/.test(body.p_date ?? '') ||
            !['movie','tv'].includes(body.p_media) ||
            !Number.isSafeInteger(body.p_expected_id) ||
            body.p_expected_id <= 0 ||
            !Number.isSafeInteger(body.p_new_id) ||
            body.p_new_id <= 0 ||
            !/^[a-f0-9]{32}$/.test(body.p_revision ?? '')) {
          return reply(400);
        }

        if(placing&&(
            typeof body.reason!=='string' ||
            body.reason.trim().length<3 ||
            body.reason.trim().length>240 ||
            typeof body.acceptException!=='boolean' ||
            !/^[a-f0-9]{64}$/.test(body.previewDigest??'')
        )) return reply(400);

        const selection=Object.fromEntries(
            keys.map(key=>[key,body[key]])
        );

        let actor;

        if(placing){
          const access=await rpc('status',{},token);

          if(access.status!==200)return result(access);

          if(access.data?.authorized!==true ||
             !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
               .test(access.data?.userId??'')){
            return reply(403);
          }

          actor=access.data.userId;
        }

        const source=await rpc(
          moving?'tmdb_move_context':'tmdb_context',
          selection,token
        );

        if (source.status !== 200) return result(source);

        const context=source.data;

        if (!context ||
            context.date !== body.p_date ||
            context.media !== body.p_media ||
            context.expectedId !== body.p_expected_id ||
            context.id !== body.p_new_id ||
            context.revision !== body.p_revision ||
            !['E','D'].includes(context.category)) {
          return reply(502);
        }

        if(moving){
          if(!Object.hasOwn(context,'move'))return reply(502);

          const move=context.move;

          if(move!==null&&(
              !move ||
              move.sourceId!==context.id ||
              !/^\d{4}-\d{2}-\d{2}$/.test(move.sourceDate??'') ||
              move.sourceDate<=context.today ||
              move.sourceDate===context.date ||
              !['E','D'].includes(move.sourceCategory) ||
              !Number.isSafeInteger(move.replacement?.id) ||
              move.replacement.id<=0 ||
              move.replacement.id===context.id ||
              move.replacement.id===context.expectedId ||
              move.replacement.category!==move.sourceCategory ||
              move.replacement.reason!==null ||
              typeof move.replacement.title!=='string' ||
              !move.replacement.title.trim() ||
              !Number.isFinite(move.replacement.rating) ||
              !Number.isSafeInteger(move.replacement.votes)
          ))return reply(502);
        }

        if (typeof loadManualEvidence !== 'function') {
          return reply(503);
        }

        let evidence;

        try {
          evidence=await loadManualEvidence(
            context.media,
            context.id,
            context.today,
            context.category
          );
        } catch(error) {
          if (error?.status === 404) {
            return reply(409,{
              error:'EDITORIAL_CANDIDATE_UNAVAILABLE'
            });
          }

          return reply(error?.status === 429 ? 429 : 502);
        }

        const {observation,decision,checkedOn}=evidence;

        if (checkedOn !== context.today ||
            observation.media_type !== context.media ||
            observation.tmdb_id !== context.id) {
          return reply(502);
        }

        const normalCategory=classifyEditorial(
          context.media,
          observation.rating,
          observation.votes,
          context.policy
        );

        const exception=normalCategory !== context.category;

        const payload=observation.payload;

        const originalTitle=context.media==='movie'
          ?payload.original_title
          :payload.original_name;

        const title=decision.localized?.ru?.title ||
          (context.media==='movie'?payload.title:payload.name) ||
          originalTitle;

        const previewDigest=await assignmentDigest(
          context,evidence
        );

        if(placing){
          if(decision.status!=='eligible'){
            return reply(409,{
              error:'EDITORIAL_INVALID_EVIDENCE'
            });
          }

          if(body.previewDigest!==previewDigest){
            return reply(409,{
              error:'EDITORIAL_PREVIEW_CHANGED'
            });
          }

          if(exception&&!body.acceptException){
            return reply(409,{
              error:'EDITORIAL_EXCEPTION_CONFIRMATION_REQUIRED'
            });
          }

          let prepared;

          try{
            prepared=prepareManualWork(evidence,context);
          }catch{
            return reply(409,{
              error:'EDITORIAL_INVALID_EVIDENCE'
            });
          }

          if(typeof writeManualAssignment!=='function'){
            return reply(503);
          }

          return result(await writeManualAssignment({
            ...selection,
            p_actor:actor,
            p_work:prepared.work,
            p_image:prepared.image,
            p_reason:body.reason.trim(),
            p_accept_exception:body.acceptException,
            ...(moving&&context.move
              ?{p_move:context.move}
              :{})
          }));
        }

        return reply(200,{
          previewDigest,
          ...(moving?{move:context.move}:{}),
          replacesEditorial:context.replacesEditorial===true,
          date:context.date,
          media:context.media,
          expectedId:context.expectedId,
          id:context.id,
          category:context.category,
          revision:context.revision,
          alreadyInCatalog:context.alreadyInCatalog,
          title,
          originalTitle,
          rating:observation.rating,
          votes:observation.votes,
          releaseDate:observation.release_date,
          normalCategory,
          exception,
          eligible:decision.status==='eligible',
          reason:decision.reason ?? null,
          requiresPin:true
        });
      }

      const fields = writeRoutes.get(route);
      if (!fields) return reply(404);
      if (!exactKeys(body,fields.split(' '))) return reply(400);
      const name = route === 'automation-run' ? 'run' : route.replaceAll('-','_');
      return result(await rpc(name,body,token));
    } catch {
      return reply(502);
    }
  };
}

