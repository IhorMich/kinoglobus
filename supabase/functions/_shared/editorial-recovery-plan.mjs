import { TmdbError } from './editorial-tmdb-client.mjs';

const DAY = 86400000;

function parseDay(value) {
    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
        throw new TmdbError('INVALID_RECOVERY_DATE');
    }

    const time = Date.parse(value + 'T00:00:00Z');

    if (
        !Number.isFinite(time) ||
        new Date(time).toISOString().slice(0, 10) !== value
    ) {
        throw new TmdbError('INVALID_RECOVERY_DATE');
    }

    return time;
}

function formatDay(value) {
    return new Date(value).toISOString().slice(0, 10);
}

function period(start, end) {
    if (start > end) return null;

    return Object.freeze({
        startDate: formatDay(start),
        endDate: formatDay(end),
        days: (end - start) / DAY + 1
    });
}

export function buildRecoveryPlan(input = {}) {
    if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input)
    ) {
        throw new TmdbError('INVALID_RECOVERY_PLAN');
    }

    const {
        startDate,
        endDate,
        refreshMode,
        referenceDay
    } = input;

    if (
        refreshMode !== 'incremental' &&
        refreshMode !== 'recovery'
    ) {
        throw new TmdbError('INVALID_REFRESH_MODE');
    }

    const start = parseDay(startDate);
    const end = parseDay(endDate);
    const reference = parseDay(referenceDay);

    if (end < start || (end - start) / DAY + 1 > 366) {
        throw new TmdbError('INVALID_RECOVERY_WINDOW');
    }

    if (end >= reference) {
        throw new TmdbError('TMDB_SCAN_WINDOW_NOT_COMPLETED');
    }

    const earliestAvailable = reference - 13 * DAY;

    const unavailableHistory = period(
        start,
        Math.min(end, earliestAvailable - DAY)
    );

    const availableChanges = period(
        Math.max(start, earliestAvailable),
        end
    );

    if (
        refreshMode === 'incremental' &&
        unavailableHistory !== null
    ) {
        throw new TmdbError(
            'TMDB_HISTORICAL_RECOVERY_REQUIRED'
        );
    }

    if (
        refreshMode === 'recovery' &&
        unavailableHistory === null
    ) {
        throw new TmdbError('INVALID_RECOVERY_MODE');
    }

    const releaseDiscovery = period(start, end);

    const accountedDays =
        (availableChanges?.days ?? 0) +
        (unavailableHistory?.days ?? 0);

    if (accountedDays !== releaseDiscovery.days) {
        throw new TmdbError('RECOVERY_PERIOD_MISMATCH');
    }

    return Object.freeze({
        refreshMode,
        referenceDay,
        releaseDiscovery,
        availableChanges,
        unavailableHistory,
        refreshExistingCatalog: true
    });
}
