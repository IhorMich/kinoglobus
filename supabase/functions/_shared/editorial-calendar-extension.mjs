import {DEFAULT_POLICY} from './editorial-policy.mjs';
import { prioritize } from './editorial-priority.mjs';
import { planExtension } from './editorial-rolling-calendar.mjs';
import { buildCalendarPayload } from './editorial-calendar-payload.mjs';

// Prepare both media together. The caller owns persistence and transaction checks.
export async function prepareCalendarExtension({
    today, scanStart, scanEnd, candidates, calendar, history, client, loadSelected, prioritizeReleases = false, policy = DEFAULT_POLICY
}) {
    if (![candidates, calendar, history].every(Array.isArray)) {
        throw new Error('INVALID_CALENDAR_INPUT');
    }

    const catalog = new Map();
    for (const work of candidates) {
        const key = work.media + ':' + work.id;
        if (catalog.has(key)) throw new Error('DUPLICATE_CANDIDATE');
        catalog.set(key, work);
    }

    const propose = prioritizeReleases
        ? prioritize({today, scanStart, scanEnd, candidates, calendar, history})
        : {changes: [], calendar};
    const plans = ['movie', 'tv'].map(media => {
        const changes = propose.changes.filter(change => change.media === media);
        const displaced = new Set(changes.map(change => change.previousId));
        let plan;
        try {
            plan = planExtension({
                media, today, scanStart, scanEnd, history, calendar: propose.calendar, policy,
                candidates: candidates.filter(w => w.media !== media || !displaced.has(w.id))
            });
        } catch (error) {
            // If replacement would prevent filling a gap, retain the original calendar for this medium.
            if (!changes.length || error.message !== 'INSUFFICIENT_ELIGIBLE_RESERVE') throw error;
            return planExtension({media, today, scanStart, scanEnd, history, calendar, candidates, policy});
        }
        plan.additions = [...changes, ...plan.additions];
        return plan;
    });

    const selectedKeys = plans.flatMap(plan => plan.additions.map(({id}) => ({media: plan.media, id})));
    if (loadSelected && selectedKeys.length) {
        const requested = new Set(selectedKeys.map(x => x.media + ':' + x.id));
        const records = await loadSelected(selectedKeys);
        if (!Array.isArray(records)) throw new Error('INVALID_SELECTED_WORKS');
        for (const row of records) {
            const key = row.media + ':' + row.id;
            if (!requested.delete(key) || row.release !== catalog.get(key)?.release) {
                throw new Error('UNEXPECTED_SELECTED_WORK');
            }
            catalog.set(key, row);
        }
        if (requested.size) throw new Error('MISSING_SELECTED_WORK');
    }

    const entries = [];
    let fetched = 0;
    for (const plan of plans) {
        for (const {id, date, category, previousId} of plan.additions) {
            // Ranking normalizes genre objects to numbers. Use the original record.
            const media = plan.media;
            const work = catalog.get(media + ':' + id);
            if (!work) throw new Error('CATALOG_WORK_MISSING');
            if (work.category !== category) throw new Error('CATEGORY_CHANGED_REPLAN_REQUIRED');
            if (!Array.isArray(work.genres) || !work.genres.length ||
                work.genres.some(g => !Number.isSafeInteger(g?.id) || g.id <= 0)) {
                throw new Error('INVALID_CATALOG_GENRES');
            }
            if (!Array.isArray(work.countries) || !work.countries.length) {
                throw new Error('INVALID_CATALOG_COUNTRIES');
            }

            let detail = work.detailSnapshot;
            if (detail == null) {
                if (typeof client?.getDetails !== 'function') throw new Error('TMDB_CLIENT_REQUIRED');
                const observation = await client.getDetails(media, id);
                if (observation?.media_type !== media || observation.tmdb_id !== id) {
                    throw new Error('TMDB_IDENTITY_MISMATCH');
                }
                detail = observation.payload;
                fetched++;
            }
            if (detail?.id !== id || (detail.media_type !== undefined && detail.media_type !== media)) {
                throw new Error('TMDB_IDENTITY_MISMATCH');
            }
            const payload = buildCalendarPayload({...work, detailSnapshot: detail}, policy);
            entries.push({media, date, id, category, payload,
                ...(previousId === undefined ? {} : {previousId, scanStart, scanEnd})});
        }
    }

    return {
        today, targetEnd: plans[0].targetEnd, entries,
        fetched, reused: entries.length - fetched,
        counts: Object.fromEntries(plans.map(p => [p.media, {...p.counts}]))
    };
}
