import {DEFAULT_POLICY, policyQuota} from './editorial-policy.mjs';
import {
    rankCandidates
} from './editorial-selection.mjs';

const DAY = 86400000;

function stamp(date) {
    const value = Date.parse(date + 'T00:00:00Z');

    if (!Number.isFinite(value) ||
        new Date(value).toISOString().slice(0,10) !== date) {
        throw new Error('INVALID_DATE');
    }

    return value;
}

function addDays(date, days) {
    return new Date(
        stamp(date) + days * DAY
    ).toISOString().slice(0,10);
}

export function planExtension({
    media,
    today,
    candidates,
    calendar,
    history,
    scanStart,
    scanEnd,
    policy = DEFAULT_POLICY
}) {
    const quota = policyQuota(media, policy);

    if (!quota) throw new Error('INVALID_MEDIA');

    stamp(today);

    const targetEnd = addDays(today, 365);

    const existing = calendar
        .filter(row => row.media === media)
        .sort((a,b) => a.date.localeCompare(b.date));

    const past = history.filter(row => row.media === media);

    const occupied = new Map();

    for (const row of existing) {
        stamp(row.date);

        if (occupied.has(row.date)) {
            throw new Error('DUPLICATE_CALENDAR_DATE');
        }

        occupied.set(row.date, row);
    }

    const counts = {E:0, D:0};
    const missing = [];

    for (let offset = 1; offset <= 365; offset++) {
        const date = addDays(today, offset);
        const row = occupied.get(date);

        if (!row) {
            if (offset <= 7) {
                throw new Error('PROTECTED_CALENDAR_GAP');
            }

            missing.push(date);
            continue;
        }

        if (!['E','D'].includes(row.category)) {
            throw new Error('INVALID_CALENDAR_CATEGORY');
        }

        counts[row.category]++;
    }

    if (!occupied.has(today)) {
        throw new Error('CURRENT_DAY_MISSING');
    }

    if (counts.E > quota.E || counts.D > quota.D) {
        throw new Error('EXISTING_QUOTA_EXCEEDED');
    }

    const pool = candidates.filter(
        row => row.media === media
    );

    const byId = new Map(
        pool.map(row => [row.id, row])
    );

    if (byId.size !== pool.length) {
        throw new Error('DUPLICATE_CANDIDATE');
    }

    const showings = [...existing, ...past];
    const additions = [];

    function search(index) {
        if (index === missing.length) {
            return counts.E === quota.E &&
                   counts.D === quota.D;
        }

        const date = missing[index];

        const available = pool.filter(row =>
            !showings.some(previous =>
                previous.id === row.id &&
                Math.abs(
                    stamp(previous.date) - stamp(date)
                ) < 365 * DAY
            )
        );

        const recent = showings
            .filter(row => row.date < date)
            .sort((a,b) => a.date.localeCompare(b.date))
            .slice(-7)
            .map(row => byId.get(row.id))
            .filter(Boolean);

        const categories = ['E','D']
            .filter(category =>
                counts[category] < quota[category]
            )
            .sort((a,b) =>
                (quota[b] - counts[b]) -
                (quota[a] - counts[a])
            );

        for (const category of categories) {
            const ranked = rankCandidates({
                media,
                category,
                candidates: available,
                recent,
                referenceDay: today,
                scanStart,
                scanEnd
            });

            for (const candidate of ranked) {
                const entry = {
                    ...candidate,
                    date
                };

                additions.push(entry);
                showings.push(entry);
                counts[category]++;

                if (search(index + 1)) return true;

                counts[category]--;
                showings.pop();
                additions.pop();
            }
        }

        return false;
    }

    if (missing.length > 14) {
        throw new Error('EXTENSION_REQUIRES_RECOVERY');
    }

    if (!search(0)) {
        throw new Error('INSUFFICIENT_ELIGIBLE_RESERVE');
    }

    return {
        media,
        today,
        targetEnd,
        additions,
        counts,
        futureDays: 365
    };
}
