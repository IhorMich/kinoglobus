import {
    validatePolicy,
    classifyEditorial,
    policyQuota
} from './editorial-policy.mjs';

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

export function planPolicyRebalance({
    media,
    today,
    candidates,
    calendar,
    history,
    pins = [],
    policy
}) {
    validatePolicy(policy);

    const quota = policyQuota(media, policy);
    const protectedEnd = addDays(today,7);
    const targetEnd = addDays(today,365);

    const existing = calendar
        .filter(row => row.media === media)
        .sort((a,b) => a.date.localeCompare(b.date));

    const protectedRows = existing.filter(
        row => row.date >= today &&
               row.date <= protectedEnd
    );

    const past = [
        ...history.filter(row => row.media === media),
        ...existing.filter(row => row.date < today)
    ];

    const counts = {E:0,D:0};
    const positions = new Map(
        existing.map(row => [row.date,row])
    );

    if (positions.size !== existing.length) {
        throw new Error('DUPLICATE_CALENDAR_DATE');
    }

    for (let offset=0; offset<=7; offset++) {
        const row = positions.get(addDays(today,offset));

        if (!row) {
            throw new Error('PROTECTED_CALENDAR_GAP');
        }

        if (!['E','D'].includes(row.category)) {
            throw new Error('INVALID_CALENDAR_CATEGORY');
        }

        if (offset > 0) counts[row.category]++;
    }

    if (counts.E > quota.E || counts.D > quota.D) {
        throw new Error('PROTECTED_QUOTA_CONFLICT');
    }

    // A server-approved exception belongs to exactly one pin. Never rank it.
    const classicByDate = new Map();
    for (const w of candidates) {
        if (w.media !== media || w.classicDate == null) continue;
        stamp(w.classicDate);
        if (classicByDate.has(w.classicDate)) throw new Error('DUPLICATE_CLASSIC_DATE');
        classicByDate.set(w.classicDate,w);
    }
    const pool = candidates
        .filter(row => row.media === media && row.classicDate == null)
        .map(row => ({
            ...row,
            category: classifyEditorial(
                media,row.rating,row.votes,policy
            )
        }))
        .filter(row => row.category);

    const byId = new Map(
        pool.map(row => [row.id,row])
    );

    if (byId.size !== pool.length) {
        throw new Error('DUPLICATE_CANDIDATE');
    }

    const fixed = [...past,...protectedRows];
    // Reserve all pinned slots before either planner can spend their quota.
    const pinned = new Map();
    const pinnedIds = new Set();
    function conflict(reason, date) {
        const error = new Error('EDITORIAL_PIN_CONFLICT');
        Object.assign(error, {code: error.message, reason, media, date});
        throw error;
    }
    const failQuota = () => {
        if (counts.E > quota.E || counts.D > quota.D) {
            conflict('QUOTA_EXCEEDED');
        }
    };
    if (!Array.isArray(pins)) conflict('INVALID_PINS');
    const requested = new Map();
    const classicPins = new Set();
    const editorialPins = new Set();
    for (const pin of pins) {
        if (!pin || !['movie','tv'].includes(pin.media) ||
            !Number.isSafeInteger(pin.id) || pin.id <= 0 ||
            typeof pin.date !== 'string') conflict('INVALID_PIN');
        try { stamp(pin.date); } catch { conflict('INVALID_DATE',pin.date); }
        if (pin.media !== media || pin.date < today || pin.date > targetEnd) continue;
        if (requested.has(pin.date)) conflict('DUPLICATE_DATE',pin.date);
        requested.set(pin.date,pin.id);
        if (pin.classic === true && pin.editorial === true) {
            conflict('INVALID_PIN',pin.date);
        }
        if (pin.classic === true) classicPins.add(pin.date);
        if (pin.editorial === true) editorialPins.add(pin.date);
    }
    for (const row of existing) {
        if (row.date < today || row.date > targetEnd) continue;
        if (row.pinned !== undefined && typeof row.pinned !== 'boolean') {
            conflict('INVALID_FLAG',row.date);
        }
        if (row.pinned && !requested.has(row.date)) requested.set(row.date,row.id);
    }
    for (const [date,id] of requested) {
        const current = positions.get(date);
        if (!current || current.id !== id) conflict('POSITION_MISMATCH',date);
        // Today and +1..+7 are already protected and counted above.
        if (date <= protectedEnd) continue;
        let candidate = byId.get(id);
        if (editorialPins.has(date)) {
            const w = classicByDate.get(date);

            if (!w || w.id !== id ||
                w.category !== current.category ||
                !['E','D'].includes(w.category) ||
                !Number.isFinite(w.rating) ||
                w.rating < 0 || w.rating > 10 ||
                !Number.isSafeInteger(w.votes) ||
                w.votes < 0) {
                conflict('EDITORIAL_INELIGIBLE',date);
            }

            candidate = w;
        } else if (classicPins.has(date)) {
            const w = classicByDate.get(date);
            const level = policy[media][current.category];
            if (!w || !level || w.id !== id || w.category !== current.category ||
                !Number.isFinite(w.rating) || w.rating > 10 || w.rating < level.rating ||
                !Number.isSafeInteger(w.votes) || w.votes < 0 ||
                (w.category === 'D' && classifyEditorial(media,w.rating,w.votes,policy) === 'E')) {
                conflict('CLASSIC_INELIGIBLE',date);
            }
            candidate = w;
        }
        if (!candidate) conflict('NOT_ELIGIBLE',date);
        if (stamp(candidate.release) > stamp(today)) conflict('UNRELEASED',date);
        if (pinnedIds.has(id) || fixed.some(row =>
            row.id === id && Math.abs(stamp(row.date)-stamp(date)) < 365*DAY
        )) conflict('REPEAT',date);
        pinned.set(date,{...candidate,date});
        pinnedIds.add(id);
        counts[candidate.category]++;
    }
    for (const date of classicByDate.keys()) {
        if ((!classicPins.has(date) && !editorialPins.has(date))
            || !pinned.has(date)) conflict('CLASSIC_PIN_REQUIRED',date);
    }
    failQuota();
    const retained = new Map(pinned);
    const retainedIds = new Set(pinnedIds);
    const retainedCounts = {...counts};

    // Preserve existing eligible positions first.
    for (let offset=8; offset<=365; offset++) {
        const date = addDays(today,offset);
        const previous = positions.get(date);

        if (!previous || pinned.has(date)) continue;

        const candidate = byId.get(previous.id);

        if (!candidate ||
            retainedIds.has(candidate.id) ||
            retainedCounts[candidate.category] >=
                quota[candidate.category]) {
            continue;
        }

        const blocked = fixed.some(row =>
            row.id === candidate.id &&
            Math.abs(stamp(row.date)-stamp(date))
                < 365*DAY
        );

        if (blocked || candidate.release > today) continue;

        retained.set(date,{...candidate,date});
        retainedIds.add(candidate.id);
        retainedCounts[candidate.category]++;
    }

    const preservedPlan = [];
    const preservedCounts = {...retainedCounts};
    const reserved = new Set(retainedIds);
    const preservedShowings = [...fixed];

    let preserveFailed = false;

    for (let offset=8; offset<=365; offset++) {
        const date = addDays(today,offset);
        let entry = retained.get(date);

        if (!entry) {
            const available = pool.filter(row =>
                !reserved.has(row.id) &&
                !fixed.some(previous =>
                    previous.id === row.id &&
                    Math.abs(
                        stamp(previous.date)-stamp(date)
                    ) < 365*DAY
                )
            );

            const recent = preservedShowings
                .filter(row => row.date < date)
                .sort((a,b) => a.date.localeCompare(b.date))
                .slice(-7)
                .map(row => byId.get(row.id))
                .filter(Boolean);

            const categories = ['E','D']
                .filter(category =>
                    preservedCounts[category] <
                        quota[category]
                )
                .sort((a,b) =>
                    (quota[b]-preservedCounts[b]) -
                    (quota[a]-preservedCounts[a])
                );

            for (const category of categories) {
                const ranked = rankCandidates({
                    media,
                    category,
                    candidates: available,
                    recent,
                    referenceDay: today,
                    scanStart: addDays(today,-7),
                    scanEnd: addDays(today,-1)
                });

                if (ranked.length) {
                    entry = {...ranked[0],date};
                    break;
                }
            }

            if (!entry) {
                preserveFailed = true;
                break;
            }

            reserved.add(entry.id);
            preservedCounts[entry.category]++;
        }

        preservedPlan.push(entry);
        preservedShowings.push(entry);
    }

    if (!preserveFailed &&
        preservedPlan.length === 358 &&
        preservedCounts.E === quota.E &&
        preservedCounts.D === quota.D) {

        const changes = preservedPlan.filter(row => {
            const previous = positions.get(row.date);

            return !previous ||
                previous.id !== row.id ||
                previous.category !== row.category;
        });

        return {
            media,
            today,
            targetEnd,
            protectedEnd,
            policyVersion: policy.version,
            protectedRows,
            planned: preservedPlan,
            changes,
            counts: preservedCounts
        };
    }

    // Fall back to the original complete planner.
    const showings = [...past,...protectedRows];
    const planned = [];

    for (let offset=8; offset<=365; offset++) {
        const date = addDays(today,offset);
        if (pinned.has(date)) {
            const entry = pinned.get(date);
            planned.push(entry);
            showings.push(entry);
            continue;
        }
        const dateStamp = stamp(date);

        const blocked = new Set(
            showings.filter(previous =>
                Math.abs(
                    stamp(previous.date)-dateStamp
                ) < 365*DAY
            ).map(previous => previous.id)
        );

        const available = pool.filter(
            row => !pinnedIds.has(row.id) && !blocked.has(row.id)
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
                (quota[b]-counts[b]) -
                (quota[a]-counts[a])
            );

        let selected;

        for (const category of categories) {
            const ranked = rankCandidates({
                media,
                category,
                candidates: available,
                recent,
                referenceDay: today,
                scanStart: addDays(today,-7),
                scanEnd: addDays(today,-1)
            });

            if (ranked.length) {
                selected = ranked[0];
                break;
            }
        }

        if (!selected) {
            throw new Error(
                'REBALANCE_PLAN_UNAVAILABLE:' + date
            );
        }

        const entry = {
            ...selected,
            date
        };

        planned.push(entry);
        showings.push(entry);
        counts[entry.category]++;
    }

    if (counts.E !== quota.E ||
        counts.D !== quota.D ||
        planned.length !== 358) {
        throw new Error('REBALANCE_QUOTA_MISMATCH');
    }

    const changes = planned.filter(row => {
        const previous = positions.get(row.date);

        return !previous ||
            previous.id !== row.id ||
            previous.category !== row.category;
    });

    return {
        media,
        today,
        targetEnd,
        protectedEnd,
        policyVersion: policy.version,
        protectedRows,
        planned,
        changes,
        counts
    };
}
