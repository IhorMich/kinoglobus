import {DEFAULT_POLICY} from './editorial-policy.mjs';
import { buildRecoveryPlan } from './editorial-recovery-plan.mjs';
import { scanEligibleCandidates } from './editorial-tmdb-eligible-scan.mjs';
import {
    TmdbError
} from './editorial-tmdb-client.mjs';

const DAY_MS = 86400000;

const MEDIA_TYPES = Object.freeze([
    'movie',
    'tv'
]);

const SOURCE_ORDER = Object.freeze([
    'new_release',
    'changed',
    'eligible',
    'existing'
]);

function parseDate(value) {
    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
        throw new TmdbError('INVALID_DATE');
    }

    const date = new Date(value + 'T00:00:00Z');

    if (
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== value
    ) {
        throw new TmdbError('INVALID_DATE');
    }

    return date.getTime();
}

function formatDate(timestamp) {
    return new Date(timestamp)
        .toISOString()
        .slice(0, 10);
}

function requireIdentity(media, id) {
    if (!MEDIA_TYPES.includes(media)) {
        throw new TmdbError('INVALID_MEDIA_TYPE');
    }

    if (!Number.isSafeInteger(id) || id <= 0) {
        throw new TmdbError('INVALID_TMDB_ID');
    }
}

function requireClient(client) {
    for (const method of [
        'getChanges',
        'discoverReleases',
        'paginate',
        'getRequestCount'
    ]) {
        if (typeof client?.[method] !== 'function') {
            throw new TmdbError(
                'INVALID_TMDB_CLIENT'
            );
        }
    }
}

export function createDateWindows(
    startDate,
    endDate,
    maxDays = 7
) {
    const start = parseDate(startDate);
    const end = parseDate(endDate);

    if (
        end < start ||
        !Number.isInteger(maxDays) ||
        maxDays < 1 ||
        maxDays > 14
    ) {
        throw new TmdbError('INVALID_DATE_WINDOW');
    }

    const windows = [];

    for (
        let cursor = start;
        cursor <= end;
        cursor += maxDays * DAY_MS
    ) {
        const last = Math.min(
            cursor + (maxDays - 1) * DAY_MS,
            end
        );

        windows.push({
            startDate: formatDate(cursor),
            endDate: formatDate(last)
        });
    }

    return windows;
}

function splitWindow(window) {
    const start = parseDate(window.startDate);
    const end = parseDate(window.endDate);

    if (start >= end) {
        throw new TmdbError(
            'TMDB_SINGLE_DAY_PAGE_LIMIT'
        );
    }

    const days = (end - start) / DAY_MS;

    const middle = start +
        Math.floor(days / 2) * DAY_MS;

    return [
        {
            startDate: formatDate(start),
            endDate: formatDate(middle)
        },
        {
            startDate: formatDate(
                middle + DAY_MS
            ),
            endDate: formatDate(end)
        }
    ];
}

export async function collectCandidates({
    client,
    startDate,
    endDate,
    existingWorks = [],
    maxCandidates = 10000,
    maxWindowDays = 7,
    maxScanDays = 366,
    recoveryPlan = null,
    includeEligibleDiscovery = false,
    catalogChangesOnly = false,
    policy = DEFAULT_POLICY,
    onProgress = async () => {}
} = {}) {
    requireClient(client);

    const start = parseDate(startDate);
    const end = parseDate(endDate);

    if (
        end < start ||
        !Number.isSafeInteger(maxCandidates) ||
        maxCandidates < 1 ||
        !Number.isSafeInteger(maxScanDays) ||
        maxScanDays < 1 ||
        (end - start) / DAY_MS + 1 > maxScanDays ||
        !Array.isArray(existingWorks) ||
        typeof includeEligibleDiscovery !== 'boolean' ||
        typeof catalogChangesOnly !== 'boolean' ||
        typeof onProgress !== 'function'
    ) {
        throw new TmdbError(
            'INVALID_COLLECTION_CONFIG'
        );
    }

    if (
        includeEligibleDiscovery &&
        typeof client.discoverEligible !== 'function'
    ) {
        throw new TmdbError('INVALID_TMDB_CLIENT');
    }

    const windows = createDateWindows(
        startDate,
        endDate,
        maxWindowDays
    );

    let validatedRecovery = null;
    let changeWindows = windows;

    if (recoveryPlan !== null) {
        if (
            !recoveryPlan ||
            typeof recoveryPlan !== 'object' ||
            Array.isArray(recoveryPlan)
        ) {
            throw new TmdbError(
                'INVALID_RECOVERY_PLAN'
            );
        }

        validatedRecovery = buildRecoveryPlan({
            startDate,
            endDate,
            refreshMode: recoveryPlan.refreshMode,
            referenceDay: recoveryPlan.referenceDay
        });

        const available =
            validatedRecovery.availableChanges;

        changeWindows = available === null
            ? []
            : createDateWindows(
                available.startDate,
                available.endDate,
                maxWindowDays
            );
    }

    const candidates = new Map();

    const statistics = {
        windowsCompleted: 0,
        windowsSplit: 0,
        pagesProcessed: 0,
        duplicateIdentities: 0,
        existing: 0,
        changed: 0,
        new_release: 0,
        ...(includeEligibleDiscovery
            ? { eligible: 0 }
            : {})
    };

    const eligibleDiscovery = {};

    function add(media, id, source) {
        requireIdentity(media, id);

        const key = `${media}:${id}`;

        let candidate = candidates.get(key);

        if (!candidate) {
            if (candidates.size >= maxCandidates) {
                throw new TmdbError(
                    'TMDB_CANDIDATE_LIMIT'
                );
            }

            candidate = {
                media_type: media,
                tmdb_id: id,
                sources: new Set()
            };

            candidates.set(key, candidate);
        } else {
            statistics.duplicateIdentities++;
        }

        if (!candidate.sources.has(source)) {
            candidate.sources.add(source);
            statistics[source]++;
        }
    }

    const catalogKeys = new Set();
    for (const work of existingWorks) {
        add(
            work?.media_type,
            work?.tmdb_id,
            'existing'
        );
        catalogKeys.add(work.media_type + ':' + work.tmdb_id);
    }

    let dateDrifts = 0;
    async function scanWindow(
        media,
        source,
        window
    ) {
        const collected = [];
        const trackedChanges = new Set();
        let readingPage = true;
        let pageNumber = 0;

        try {
            const loadPage = page => {
                pageNumber = page;
                return source === 'new_release'
                    ? client.discoverReleases(
                        media,
                        window.startDate,
                        window.endDate,
                        page
                    )
                    : client.getChanges(
                        media,
                        window.startDate,
                        window.endDate,
                        page
                    );

            };
            for await (
                const results of client.paginate(loadPage)
            ) {
                readingPage = false;
                statistics.pagesProcessed++;

                for (const item of results) {
                    requireIdentity(media, item?.id);

                    if (
                        item.media_type !== undefined &&
                        item.media_type !== media
                    ) {
                        throw new TmdbError(
                            'TMDB_MEDIA_MISMATCH'
                        );
                    }

                    if (source === 'changed' && catalogChangesOnly) {
                        if (!catalogKeys.has(media + ':' + item.id) || trackedChanges.has(item.id)) continue;
                        trackedChanges.add(item.id);
                    }
                    collected.push(item.id);

                    if (
                        collected.length > maxCandidates
                    ) {
                        throw new TmdbError(
                            'TMDB_CANDIDATE_LIMIT'
                        );
                    }
                }

                await onProgress({
                    phase: 'page',
                    media_type: media,
                    source,
                    requestCount:
                        client.getRequestCount()
                });
                readingPage = true;
            }
        } catch (error) {
            const drift = error?.code === 'TMDB_PAGINATION_CHANGED';
            if (!readingPage || (!drift && error?.code !== 'TMDB_PAGE_BUDGET_EXHAUSTED')) {
                throw error;
            }
            if (drift) {
                dateDrifts++;
                console.warn('DATE_WINDOW_PAGE_DRIFT', {
                    media, source, start: window.startDate, end: window.endDate,
                    page: pageNumber, discarded: collected.length, dateDrifts
                });
                if (dateDrifts > 4) throw error;
                if (window.startDate >= window.endDate) {
                    // For a catalog-only changes feed, every possible matching ID
                    // is already queued for a details fetch via the existing source.
                    if (window.startDate !== window.endDate ||
                        source !== 'changed' || catalogChangesOnly !== true ||
                        includeEligibleDiscovery !== true ||
                        (validatedRecovery !== null && validatedRecovery.refreshMode !== 'incremental') ||
                        !catalogKeys.size) throw error;
                    let verified = 0;
                    for (const key of catalogKeys) {
                        if (!key.startsWith(media + ':')) continue;
                        if (!candidates.get(key)?.sources.has('existing')) throw error;
                        verified++;
                    }
                    if (!verified) throw error;
                    console.warn('CATALOG_RECHECK_AFTER_CHANGE_DRIFT', {
                        media, date: window.startDate, page: pageNumber, verified
                    });
                    statistics.catalogRechecks = (statistics.catalogRechecks ?? 0) + 1;
                    return;
                }
            }
            // Only completed windows reach add(). Discard this partial buffer.
            const parts = splitWindow(window);

            statistics.windowsSplit++;

            for (const part of parts) {
                await scanWindow(
                    media,
                    source,
                    part
                );
            }

            return;
        }

        for (const id of collected) {
            add(media, id, source);
        }

        statistics.windowsCompleted++;

        await onProgress({
            phase: 'window',
            media_type: media,
            source,
            startDate: window.startDate,
            endDate: window.endDate,
            candidateCount: candidates.size,
            requestCount: client.getRequestCount()
        });
    }

    for (const source of [
        'new_release',
        'changed'
    ]) {
        for (const media of MEDIA_TYPES) {
            const selectedWindows =
                source === 'changed'
                    ? changeWindows
                    : windows;

            for (const window of selectedWindows) {
                await scanWindow(
                    media,
                    source,
                    window
                );
            }
        }
    }

    if (includeEligibleDiscovery) {
        for (const media of MEDIA_TYPES) {
            const scan = await scanEligibleCandidates({
                client,
                media,
                maxCandidates,
                policy,
                onProgress: async event => {
                    await onProgress({
                        ...event,
                        media_type: media,
                        source: 'eligible',
                        requestCount: client.getRequestCount()
                    });
                }
            });

            for (const candidate of scan.candidates) {
                add(
                    candidate.media_type,
                    candidate.tmdb_id,
                    'eligible'
                );
            }

            eligibleDiscovery[media] = scan.stats;
            statistics.pagesProcessed +=
                scan.stats.pagesProcessed;

            await onProgress({
                phase: 'eligible_complete',
                media_type: media,
                source: 'eligible',
                candidateCount: candidates.size,
                requestCount: client.getRequestCount()
            });
        }
    }

    const result = Array.from(
        candidates.values(),
        candidate => ({
            media_type: candidate.media_type,
            tmdb_id: candidate.tmdb_id,
            sources: SOURCE_ORDER.filter(
                source => candidate.sources.has(source)
            )
        })
    );

    result.sort((a, b) => {
        const priority =
            SOURCE_ORDER.indexOf(a.sources[0]) -
            SOURCE_ORDER.indexOf(b.sources[0]);

        if (priority !== 0) return priority;

        const mediaOrder =
            MEDIA_TYPES.indexOf(a.media_type) -
            MEDIA_TYPES.indexOf(b.media_type);

        if (mediaOrder !== 0) return mediaOrder;

        return a.tmdb_id - b.tmdb_id;
    });

    return {
        candidates: result,
        ...(validatedRecovery === null
            ? {}
            : { recoveryPlan: validatedRecovery }),
        statistics: {
            ...statistics,
            ...(includeEligibleDiscovery
                ? { eligibleDiscovery }
                : {}),
            uniqueCandidates: result.length,
            requestCount: client.getRequestCount()
        }
    };
}
