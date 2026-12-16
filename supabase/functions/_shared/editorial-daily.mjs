import {runDailyEditorialCycle} from './editorial-reserve-cycle.mjs';

export async function runDailyDispatch({dispatchId,query,client}) {
    const claim=await query('SELECT moven_refresh_api.claim_daily($1::uuid) AS outcome',[dispatchId]);
    const accepted=claim?.rows?.[0]?.outcome;
    if (!Array.isArray(claim?.rows) || claim.rows.length!==1 || typeof accepted!=='boolean') {
        throw new Error('INVALID_DAILY_CLAIM');
    }
    if (!accepted) return {status:'skipped'};
    try {
        const result=await runDailyEditorialCycle({query,client,dispatchId});
        return {status:'succeeded',...result};
    } catch (error) {
        // A lost response after COMMIT must not undo the committed status.
        try { await query('SELECT moven_refresh_api.fail_daily($1::uuid) AS outcome',[dispatchId]); }
        catch { /* The lease timeout also enables recovery. */ }
        throw error;
    }
}
