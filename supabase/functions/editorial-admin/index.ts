import {createAdminHandler} from './handler.mjs';
import {createTmdbClient} from '../_shared/editorial-tmdb-client.mjs';

Deno.serve(createAdminHandler({
  supabaseUrl:Deno.env.get('SUPABASE_URL'),
  publicKey:Deno.env.get('SUPABASE_ANON_KEY'),
  searchTmdb:(...args)=>{
    const client=createTmdbClient({
      token:Deno.env.get('MOVEN_TMDB_TOKEN'),
      maxRequests:1,
      timeoutMs:6500
    });
    return client.searchTitles(...args);
  },
  loadManualEvidence:(...args)=>{
    const client=createTmdbClient({
      token:Deno.env.get('MOVEN_TMDB_TOKEN'),
      maxRequests:1,
      timeoutMs:6500
    });
    return client.getManualEditorialEvidence(...args);
  },
  writeManualAssignment:async(body)=>{
    const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const url=Deno.env.get('SUPABASE_URL');

    if(!key||!url)throw Error('Missing writer configuration');

    const rpc=Object.hasOwn(body,'p_move')
      ?'moven_editorial_admin_move_tmdb'
      :'moven_editorial_admin_place_tmdb';

    const response=await fetch(
      url+'/rest/v1/rpc/'+rpc,
      {
        method:'POST',
        headers:{
          apikey:key,
          Authorization:'Bearer '+key,
          'Content-Type':'application/json',
          Accept:'application/json'
        },
        body:JSON.stringify(body),
        redirect:'error',
        signal:AbortSignal.timeout(10000)
      }
    );

    return {
      status:response.status,
      data:await response.json().catch(()=>null)
    };
  },
  siteOrigin:'https://ihormich.github.io'
}));
