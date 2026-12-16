import { prepareCalendarExtension } from './editorial-calendar-extension.mjs';

// The injected query follows the existing {rows} PostgreSQL transport contract.
// Prepare outside the database lock. Never retry an ambiguous commit automatically.
export async function extendCalendar(input, query) {
    if (typeof query !== 'function') throw new Error('INVALID_DATABASE_TRANSPORT');
    const {today, targetEnd, entries, fetched, reused} = await prepareCalendarExtension(input);
    // Even an empty extension may have elapsed rows to archive.
    const result = input.dispatchId !== undefined ? await query(
        'SELECT moven_refresh_api.commit_daily($1::date, $2::text::jsonb, $3::text, $4::uuid) AS outcome',
        [today, JSON.stringify(entries), input.revision, input.dispatchId]
    ) : input.revision !== undefined ? await query(
        'SELECT moven_refresh_api.commit_calendar($1::date, $2::text::jsonb, $3::text) AS outcome',
        [today, JSON.stringify(entries), input.revision]
    ) : await query(
        'SELECT moven_refresh_api.apply_calendar_extension($1::date, $2::text::jsonb) AS outcome',
        [today, JSON.stringify(entries)]
    );
    const value = result?.rows?.[0]?.outcome;
    if (!Array.isArray(result?.rows) || result.rows.length !== 1 ||
        !Number.isSafeInteger(value?.inserted) || value.inserted < 0 ||
        value.inserted > entries.length || !Number.isSafeInteger(value.archived) ||
        value.archived < 0) {
        throw new Error('CALENDAR_COMMIT_UNCONFIRMED');
    }
    const replaced = entries.filter(row => row.previousId !== undefined).length;
    if (replaced && (value.replaced !== replaced || value.inserted !== entries.length)) {
        throw new Error('CALENDAR_COMMIT_UNCONFIRMED');
    }
    return {today, targetEnd, replaced, planned: entries.length, fetched, reused,
        inserted: value.inserted - replaced, archived: value.archived};
}
