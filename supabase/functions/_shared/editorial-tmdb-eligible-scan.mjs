import {DEFAULT_POLICY, discoveryCriteria} from './editorial-policy.mjs';
import { TmdbError } from './editorial-tmdb-client.mjs';

export const ELIGIBLE_DISCOVERY_CRITERIA = Object.freeze({
    movie: Object.freeze({
        minRating: 7.5,
        minVotes: 2000
    }),
    tv: Object.freeze({
        minRating: 7.5,
        minVotes: 1000
    })
});

function fail(code) {
    throw new TmdbError(code);
}

export async function scanEligibleCandidates({
    client,
    media,
    maxCandidates = 10000,
    maxPartitions = 256,
    policy = DEFAULT_POLICY,
    onProgress = async () => {}
} = {}) {
    if (
        !client ||
        typeof client.discoverEligible !== 'function' ||
        typeof client.paginate !== 'function' ||
        !Object.hasOwn(ELIGIBLE_DISCOVERY_CRITERIA, media) ||
        !Number.isSafeInteger(maxCandidates) ||
        maxCandidates < 1 ||
        !Number.isSafeInteger(maxPartitions) ||
        maxPartitions < 1 ||
        typeof onProgress !== 'function'
    ) {
        fail('INVALID_ELIGIBLE_SCAN_CONFIGURATION');
    }

    const criteria = discoveryCriteria(media, policy);
    const candidates = new Map();
    const skipped = new Set();
    let unstableRanges = 0;

    const stats = {
        partitionsAttempted: 0,
        partitionsCompleted: 0,
        partitionsSplit: 0,
        pagesProcessed: 0
    };

    async function scan(minVotes, maxVotes = null) {
        if (++stats.partitionsAttempted > maxPartitions) {
            fail('ELIGIBLE_PARTITION_BUDGET_EXHAUSTED');
        }

        const local = new Map();
        const rejected = new Set();
        let consecutive = 0;

        await onProgress({
            phase: 'eligible_partition',
            media,
            minVotes,
            maxVotes
        });

        let loadingPage = true;
        try {
            for await (
                const page of client.paginate(number =>
                    client.discoverEligible(media, {
                        minRating: criteria.minRating,
                        minVotes,
                        maxVotes
                    }, number)
                )
            ) {
                loadingPage = false;
                stats.pagesProcessed++;

                for (const item of page) {
                    let reason;
                    if (!item || !Number.isSafeInteger(item.id) || item.id < 1) {
                        reason = 'identity';
                    } else if (item.media_type !== undefined && item.media_type !== media) {
                        reason = 'media';
                    } else if (!Number.isSafeInteger(item.vote_count) || item.vote_count < 0) {
                        reason = 'votes';
                    } else if (!Number.isFinite(item.vote_average) ||
                               item.vote_average < 0 || item.vote_average > 10) {
                        reason = 'rating';
                    } else if ((maxVotes !== null && item.vote_count > maxVotes) ||
                               (minVotes > criteria.minVotes && item.vote_count < minVotes)) {
                        reason = 'partition';
                    }
                    if (reason) {
                        console.warn('INVALID_ELIGIBLE_CANDIDATE', {
                            media, reason, minVotes, maxVotes, page: stats.pagesProcessed,
                            id: Number.isSafeInteger(item?.id) ? item.id : null
                        });
                        fail('INVALID_ELIGIBLE_CANDIDATE');
                    }

                    if (local.has(item.id) || rejected.has(item.id)) {
                        fail('ELIGIBLE_DUPLICATE_IDENTITY');
                    }

                    // A valid TMDB row may fall below the requested discovery floor.
                    // Exclude it from this source without weakening the evidence policy.
                    if (item.vote_count < criteria.minVotes ||
                        item.vote_average < criteria.minRating) {
                        rejected.add(item.id);
                        consecutive++;
                        const excessive = consecutive >= 5 ||
                            skipped.size + rejected.size >= 25;
                        if (rejected.size === 1 || excessive) {
                            console.warn('ELIGIBLE_DISCOVERY_BELOW_POLICY', {
                                media, id: item.id, votes: item.vote_count,
                                rating: item.vote_average, minVotes, maxVotes,
                                minRating: criteria.minRating, excessive
                            });
                        }
                        if (excessive) fail('INVALID_ELIGIBLE_CANDIDATE');
                        continue;
                    }
                    consecutive = 0;

                    local.set(item.id, {
                        media_type: media,
                        tmdb_id: item.id
                    });

                    if (local.size > maxCandidates) {
                        fail('ELIGIBLE_CANDIDATE_BUDGET_EXHAUSTED');
                    }
                }

                await onProgress({
                    phase: 'eligible_page',
                    media,
                    minVotes,
                    maxVotes
                });
                loadingPage = true;
            }
        } catch (error) {
            // The paginator stays strict. Only discovery has disjoint vote ranges.
            const drift = error?.code === 'TMDB_PAGINATION_CHANGED';
            if (!loadingPage || (!drift && error?.code !== 'TMDB_PAGE_BUDGET_EXHAUSTED')) {
                throw error;
            }
            if (drift) {
                unstableRanges++;
                console.warn('ELIGIBLE_DISCOVERY_PAGE_DRIFT', {
                    media, minVotes, maxVotes, unstableRanges, discarded: local.size
                });
                if (unstableRanges > 4 || minVotes === maxVotes) throw error;
            }
            if (maxVotes !== null && minVotes === maxVotes) {
                fail('ELIGIBLE_SINGLE_VOTE_RANGE_LIMIT');
            }

            const middle = maxVotes === null
                ? Math.min(
                    Number.MAX_SAFE_INTEGER - 1,
                    minVotes * 2 - 1
                )
                : minVotes + Math.floor(
                    (maxVotes - minVotes) / 2
                );

            if (
                !Number.isSafeInteger(middle) ||
                middle < minVotes ||
                middle >= Number.MAX_SAFE_INTEGER
            ) {
                fail('ELIGIBLE_RANGE_OVERFLOW');
            }

            stats.partitionsSplit++;

            await scan(minVotes, middle);
            await scan(middle + 1, maxVotes);
            return;
        }

        // Merge only completed partitions. A split discards the parent page set.
        for (const id of rejected) {
            if (candidates.has(id) || skipped.has(id)) {
                fail('ELIGIBLE_DUPLICATE_IDENTITY');
            }
            skipped.add(id);
        }

        for (const [id, candidate] of local) {
            if (candidates.has(id) || skipped.has(id)) {
                fail('ELIGIBLE_DUPLICATE_IDENTITY');
            }

            candidates.set(id, candidate);

            if (candidates.size > maxCandidates) {
                fail('ELIGIBLE_CANDIDATE_BUDGET_EXHAUSTED');
            }
        }

        stats.partitionsCompleted++;
    }

    await scan(criteria.minVotes);

    return {
        candidates: [...candidates.values()].sort(
            (a, b) => a.tmdb_id - b.tmdb_id
        ),
        stats: {
            ...stats,
            uniqueCandidates: candidates.size
        }
    };
}
