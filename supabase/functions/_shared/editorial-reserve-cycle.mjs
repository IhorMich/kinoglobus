import {runCalendarCycle} from './editorial-calendar-source.mjs';

// Commit the reserve separately. A failed calendar run can reuse it without reimporting.
export async function runDailyEditorialCycle(input) {
    if (typeof input?.query !== 'function') throw new Error('INVALID_DATABASE_TRANSPORT');
    const reply = await input.query('SELECT moven_refresh_api.import_editorial_reserve() AS outcome', []);
    const reserve = reply?.rows?.[0]?.outcome;
    if (!Array.isArray(reply?.rows) || reply.rows.length !== 1 ||
        ![reserve?.considered, reserve?.inserted, reserve?.deferred].every(
            value => Number.isSafeInteger(value) && value >= 0
        ) || reserve.inserted + reserve.deferred !== reserve.considered) {
        throw new Error('RESERVE_COMMIT_UNCONFIRMED');
    }
    const calendar = await runCalendarCycle({...input, prioritizeReleases: true});
    return {reserve,calendar};
}
