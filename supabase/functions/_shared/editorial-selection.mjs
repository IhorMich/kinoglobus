const DAY = 86400000;

export const QUOTAS = Object.freeze({
    movie: Object.freeze({E: 146, D: 219}),
    tv: Object.freeze({E: 201, D: 164})
});

function stamp(date) {
    if (typeof date !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new Error('INVALID_DATE');
    }

    const value = Date.parse(date + 'T00:00:00Z');

    if (!Number.isFinite(value) ||
        new Date(value).toISOString().slice(0,10) !== date) {
        throw new Error('INVALID_DATE');
    }

    return value;
}

function overlaps(a, b) {
    return a.some(value => b.includes(value));
}

export function diversityPenalty(candidate, recent) {
    let penalty = 0;

    recent.slice(-7).forEach((previous, index) => {
        const weight = index + 1;

        if (overlaps(candidate.genres, previous.genres)) {
            penalty += 3 * weight;
        }

        if (overlaps(candidate.countries, previous.countries)) {
            penalty += 3 * weight;
        }

        if (candidate.decade === previous.decade) {
            penalty += weight;
        }
    });

    return penalty;
}

function normalize(row, media, referenceDay) {
    if (row.media !== media ||
        !Number.isSafeInteger(row.id) ||
        row.id <= 0 ||
        !['E', 'D'].includes(row.category)) {
        throw new Error('INVALID_VERIFIED_CANDIDATE');
    }

    const release = stamp(row.release);

    if (release > stamp(referenceDay)) {
        throw new Error('UNRELEASED_CANDIDATE');
    }

    if (!Array.isArray(row.genres) ||
        !Array.isArray(row.countries)) {
        throw new Error('INVALID_DIVERSITY_METADATA');
    }

    return {
        ...row,
        genres: [...new Set(
            row.genres.map(g => typeof g === 'object' ? g.id : g)
        )].sort((a,b) => a-b),
        countries: [...new Set(row.countries)].sort(),
        decade: Math.floor(Number(row.release.slice(0,4))/10)*10
    };
}

export function rankCandidates({
    media,
    category,
    candidates,
    recent = [],
    referenceDay,
    scanStart,
    scanEnd
}) {
    const reference = stamp(referenceDay);
    const start = stamp(scanStart);
    const end = stamp(scanEnd);

    if (!QUOTAS[media] ||
        !['E','D'].includes(category) ||
        start > end ||
        end > reference) {
        throw new Error('INVALID_SELECTION_CONTEXT');
    }

    const seen = new Set();

    const pool = candidates.map(row => {
        const candidate = normalize(row, media, referenceDay);

        if (seen.has(candidate.id)) {
            throw new Error('DUPLICATE_CANDIDATE');
        }

        seen.add(candidate.id);
        return candidate;
    });

    const history = recent.slice(-7).map(
        row => normalize(row, media, referenceDay)
    );

    return pool
        .filter(row => row.category === category)
        .map(row => ({
            ...row,
            newRelease:
                stamp(row.release) >= start &&
                stamp(row.release) <= end,
            penalty: diversityPenalty(row, history)
        }))
        .sort((a,b) =>
            Number(b.newRelease) - Number(a.newRelease) ||
            a.penalty - b.penalty ||
            b.rating - a.rating ||
            b.votes - a.votes ||
            a.id - b.id
        );
}

export function previewSelection({
    media,
    candidates,
    referenceDay,
    scanStart,
    scanEnd
}) {
    const quota = QUOTAS[media];

    if (!quota) throw new Error('INVALID_MEDIA');

    const remaining = candidates.map(
        row => normalize(row, media, referenceDay)
    );

    if (new Set(remaining.map(row => row.id)).size !== remaining.length) {
        throw new Error('DUPLICATE_CANDIDATE');
    }

    for (const category of ['E','D']) {
        const available = remaining.filter(
            row => row.category === category
        ).length;

        if (available < quota[category]) {
            throw new Error('INSUFFICIENT_CATEGORY_' + category);
        }
    }

    const selected = [];
    let usedE = 0;

    for (let index = 0; index < 365; index++) {
        const targetE = Math.round(
            (index + 1) * quota.E / 365
        );

        const category = targetE > usedE ? 'E' : 'D';

        const ranked = rankCandidates({
            media,
            category,
            candidates: remaining,
            recent: selected,
            referenceDay,
            scanStart,
            scanEnd
        });

        const best = ranked[0];

        if (!best) throw new Error('SELECTION_EXHAUSTED');

        selected.push(best);

        remaining.splice(
            remaining.findIndex(row => row.id === best.id), 1
        );

        if (category === 'E') usedE++;
    }

    return selected;
}
