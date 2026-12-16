import {calendarHandler} from './handler.mjs';

Deno.serve(calendarHandler({
    supabaseUrl:Deno.env.get('SUPABASE_URL'),
    publicKey:Deno.env.get('SUPABASE_ANON_KEY'),
    siteOrigin:'https://ihormich.github.io'
}));
