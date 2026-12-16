import {DEFAULT_POLICY, validatePolicy} from './editorial-policy.mjs';
import { extendCalendar } from './editorial-calendar-store.mjs';

export async function runCalendarCycle({query, client, dispatchId, scanStart, scanEnd, prioritizeReleases = false}) {
    if (typeof query !== 'function') throw new Error('INVALID_DATABASE_TRANSPORT');
    async function read(statement, args) {
        const reply = await query(statement, args);
        if (!Array.isArray(reply?.rows) || reply.rows.length !== 1 || reply.rows[0]?.value == null) {
            throw new Error('INVALID_CALENDAR_RESPONSE');
        }
        return reply.rows[0].value;
    }
    const source = await read('SELECT moven_refresh_api.calendar_inputs() AS value', []);
    const {today, revision, candidates, calendar, history} = source;
    const policy = validatePolicy(source.policy ?? DEFAULT_POLICY);
    if (typeof revision !== 'string' || !/^[0-9a-f]{32}$/.test(revision)) {
        throw new Error('INVALID_CALENDAR_REVISION');
    }
    // Default priority window is the seven completed UTC days. No refresh state is advanced.
    const day = Date.parse(today + 'T00:00:00Z');
    const ago = n => new Date(day - n * 86400000).toISOString().slice(0,10);
    if ((scanStart == null) !== (scanEnd == null)) throw new Error('INCOMPLETE_PRIORITY_WINDOW');
    return extendCalendar({
        today, revision, candidates, calendar, history, client, dispatchId, prioritizeReleases, policy,
        scanStart: scanStart ?? ago(7), scanEnd: scanEnd ?? ago(1),
        loadSelected: keys => read(
            'SELECT moven_refresh_api.calendar_details($1::text::jsonb, $2::text) AS value',
            [JSON.stringify(keys), revision]
        )
    }, query);
}
