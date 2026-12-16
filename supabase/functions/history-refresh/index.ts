import {makeDiscover,expandSlice} from './history-expand.mjs';

import {makeRpc,makeDetail,makeHandler,refresh} from './history-adapter.mjs';
function required(name:string):string {const value=Deno.env.get(name);if(!value)throw new Error('Missing '+name);return value;}
const policySha='a503f5461ae49090ca60e31c0dd886cd69de52dec1418b4b40ed7953a0d6c493';
const rpc=makeRpc({url:required('SUPABASE_URL'),key:required('SUPABASE_SERVICE_ROLE_KEY')});
const fetchDetail=makeDetail({token:required('MOVEN_TMDB_TOKEN')});
Deno.serve(makeHandler({token:required('MOVEN_HISTORY_REFRESH_TOKEN'),run:()=>refresh({rpc,fetchDetail,policySha,expand:({rpc,lease}:{rpc:ReturnType<typeof makeRpc>,lease:string})=>expandSlice({rpc,lease,discover:makeDiscover({token:required('MOVEN_TMDB_TOKEN')})})})}));
