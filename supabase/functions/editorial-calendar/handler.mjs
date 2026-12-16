export function calendarHandler({supabaseUrl,publicKey,siteOrigin,requestUpstream=fetch}) {
    if (!supabaseUrl || !publicKey || !siteOrigin) throw Error('Missing calendar configuration');

    return async request => {
        const headers = {
            'Access-Control-Allow-Origin':siteOrigin,
            'Access-Control-Allow-Methods':'GET, OPTIONS',
            'Cache-Control':'no-store',
            'X-Content-Type-Options':'nosniff'
        };
        if (request.method==='OPTIONS') return new Response(null,{status:204,headers});
        if (request.method!=='GET') return new Response(null,{status:405,headers});
        const query = new URL(request.url).searchParams;
        const generation = query.get('generation');
        if (query.size && (query.size!==1 || !/^[1-9][0-9]{0,18}$/.test(generation ?? ''))) {
            return new Response(null,{status:400,headers});
        }
        try {
            const upstream = await requestUpstream(supabaseUrl+'/rest/v1/rpc/moven_editorial_calendar_publication',{
                method:'POST', headers:{apikey:publicKey,'Content-Type':'application/json'},
                body:JSON.stringify({p_known_generation:generation}),
                redirect:'error',signal:AbortSignal.timeout(8000)
            });
            if (!upstream.ok || !upstream.body) return new Response(null,{status:503,headers});
            headers['Content-Type']='application/json; charset=utf-8';
            return new Response(upstream.body,{headers});
        } catch {
            return new Response(null,{status:503,headers});
        }
    };
}
