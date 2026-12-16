import {DEFAULT_POLICY, validatePolicy} from './editorial-policy.mjs';
import { checkEditorialBasics } from './editorial-candidate-policy.mjs';
import { buildRecoveryPlan } from './editorial-recovery-plan.mjs';
import {
    TmdbError
} from './editorial-tmdb-client.mjs';

import {
    collectCandidates
} from './editorial-tmdb-candidates.mjs';

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateDatabase(db) {
    for (const method of [
        'claim',
        'heartbeat',
        'getScanWindow',
        'listExistingWorks',
        'recordObservation',
        'finish'
    ]) {
        if (typeof db?.[method] !== 'function') {
            throw new TmdbError(
                'INVALID_DATABASE_ADAPTER'
            );
        }
    }
}

function validateClaim(claim) {
    if (
        !claim ||
        !UUID_PATTERN.test(claim.runId ?? '') ||
        !UUID_PATTERN.test(claim.leaseToken ?? '') ||
        !Number.isInteger(claim.attempt) ||
        claim.attempt < 1 ||
        claim.attempt > 3 ||
        typeof claim.scheduledFor !== 'string' ||
        !Number.isFinite(
            Date.parse(claim.scheduledFor)
        )
    ) {
        throw new TmdbError('INVALID_RUN_CLAIM');
    }
}

function safeErrorCode(error) {
    const code = error?.code;

    return (
        typeof code === 'string' &&
        /^[A-Z0-9_]{1,64}$/.test(code)
    )
        ? code
        : 'REFRESH_INTERNAL_ERROR';
}

function validateScanWindow(window) {
    function parseDate(value) {
        if (
            typeof value !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}$/.test(value)
        ) {
            throw new TmdbError(
                'INVALID_SCAN_WINDOW'
            );
        }

        const timestamp = Date.parse(
            value + 'T00:00:00Z'
        );

        if (
            !Number.isFinite(timestamp) ||
            new Date(timestamp)
                .toISOString().slice(0, 10) !== value
        ) {
            throw new TmdbError(
                'INVALID_SCAN_WINDOW'
            );
        }

        return timestamp;
    }

    const days = (
        parseDate(window?.endDate) -
        parseDate(window?.startDate)
    ) / 86400000 + 1;

    if (days < 1 || days > 366) {
        throw new TmdbError(
            'INVALID_SCAN_WINDOW'
        );
    }

    return {
        startDate: window.startDate,
        endDate: window.endDate
    };
}

export async function runEditorialRefresh({
    db,
    client,
    maxCandidates = 10000,
    includeEligibleDiscovery = true,
    catalogChangesOnly = false,
    validateCandidates = false,
    heartbeatIntervalMs = 60000,
    now = Date.now,
    slice = null
} = {}) {
    validateDatabase(db);

    for (const method of [
        'getDetails',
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

    if (
        !Number.isSafeInteger(maxCandidates) ||
        maxCandidates < 1 ||
        typeof includeEligibleDiscovery !== 'boolean' ||
        typeof catalogChangesOnly !== 'boolean' ||
        typeof validateCandidates !== 'boolean' ||
        (validateCandidates && typeof client.getEditorialEvidence !== 'function') ||
        !Number.isSafeInteger(
            heartbeatIntervalMs
        ) ||
        heartbeatIntervalMs < 1 ||
        heartbeatIntervalMs > 300000 ||
        typeof now !== 'function'
    ) {
        throw new TmdbError(
            'INVALID_WORKER_CONFIG'
        );
    }

    if (
        includeEligibleDiscovery &&
        typeof client.discoverEligible !== 'function'
    ) {
        throw new TmdbError('INVALID_TMDB_CLIENT');
    }

    if (client.getRequestCount() !== 0) {
        throw new TmdbError(
            'TMDB_CLIENT_ALREADY_USED'
        );
    }

    if (slice !== null && (
        !Number.isSafeInteger(slice.maxRequests) || slice.maxRequests < 1 ||
        !Number.isSafeInteger(slice.maxDurationMs) || slice.maxDurationMs < 1 ||
        typeof client.attachCheckpoint !== 'function' ||
        ['loadSlice', 'saveSliceResponse', 'pauseSlice'].some(method => typeof db[method] !== 'function')
    )) throw new TmdbError('INVALID_WORKER_CONFIG');

    const claim = await db.claim();

    if (claim === null) {
        return {
            status: 'idle',
            requestCount: 0,
            observationCount: 0,
            ...(typeof db.recordUnavailable === 'function'
                ? { unavailableCount: 0 }
                : {})
        };
    }

    validateClaim(claim);

    const identity = Object.freeze({
        runId: claim.runId,
        leaseToken: claim.leaseToken
    });

    let lastHeartbeat = now();
    let observationCount = 0;
    let unavailableCount = 0;
    let candidateCount = 0;
    let completionStarted = false;
    let previousRequests = 0;
    const processed = new Map();

    async function heartbeat(force = false) {
        if (
            !force &&
            now() - lastHeartbeat <
                heartbeatIntervalMs
        ) {
            return;
        }

        const accepted = await db.heartbeat(
            identity
        );

        if (accepted !== true) {
            throw new TmdbError('LEASE_LOST');
        }

        lastHeartbeat = now();
    }

    function requestCount() {
        const count = client.getRequestCount();

        if (
            !Number.isSafeInteger(count) ||
            count < 0
        ) {
            throw new TmdbError(
                'INVALID_REQUEST_COUNT'
            );
        }

        return previousRequests + count;
    }

    try {
        await heartbeat(true);
        const policy = validatePolicy(
            typeof db.getRunPolicy === 'function'
                ? await db.getRunPolicy(identity)
                : DEFAULT_POLICY
        );
        if (slice) {
            const saved = await db.loadSlice(identity);
            previousRequests = saved.responses.length;
            for (const work of saved.processed) {
                processed.set(work.media_type + ':' + work.tmdb_id, work.unavailable);
            }
            const responses = new Map(saved.responses.map(item =>
                [item.key, {status: item.status, payload: item.payload}]));
            const deadline = now() + slice.maxDurationMs;
            client.attachCheckpoint({
                responses,
                shouldPause: () => client.getRequestCount() >= slice.maxRequests || now() >= deadline,
                save: async (key, response) => {
                    if (!await db.saveSliceResponse({...identity, key, ...response})) throw new TmdbError('LEASE_LOST');
                    responses.set(key, response);
                }
            });
        }

        let window;
        let recoveryPlan = null;

        function currentUtcDay() {
            const timestamp = now();

            if (
                !Number.isFinite(timestamp) ||
                !Number.isFinite(
                    new Date(timestamp).getTime()
                )
            ) {
                throw new TmdbError(
                    'INVALID_REFRESH_CLOCK'
                );
            }

            return new Date(timestamp)
                .toISOString().slice(0, 10);
        }

        function verifyReferenceDay() {
            if (
                recoveryPlan !== null &&
                currentUtcDay() !==
                    recoveryPlan.referenceDay
            ) {
                throw new TmdbError(
                    'REFRESH_REFERENCE_DAY_EXPIRED'
                );
            }
        }

        if (
            typeof db.getScanPlanWithReference ===
                'function'
        ) {
            const assigned =
                await db.getScanPlanWithReference(
                    identity
                );

            window = validateScanWindow(assigned);

            recoveryPlan = buildRecoveryPlan({
                ...window,
                refreshMode: assigned.refreshMode,
                referenceDay: assigned.referenceDay
            });

            verifyReferenceDay();

        } else {
            window = validateScanWindow(
                await db.getScanWindow(identity)
            );

            // Change Lists only guarantee recent history.
            // Never advance coverage for unavailable history.
            const referenceTime = now();

            if (!Number.isFinite(referenceTime)) {
                throw new TmdbError(
                    'INVALID_REFRESH_CLOCK'
                );
            }

            const referenceDay = Math.floor(
                referenceTime / 86400000
            ) * 86400000;

            const earliestAvailableDay =
                referenceDay - 13 * 86400000;

            const scanStart = Date.parse(
                window.startDate + 'T00:00:00Z'
            );

            const scanEnd = Date.parse(
                window.endDate + 'T00:00:00Z'
            );

            if (scanEnd >= referenceDay) {
                throw new TmdbError(
                    'TMDB_SCAN_WINDOW_NOT_COMPLETED'
                );
            }

            if (scanStart < earliestAvailableDay) {
                throw new TmdbError(
                    'TMDB_HISTORICAL_RECOVERY_REQUIRED'
                );
            }
        }

        const existingWorks =
            await db.listExistingWorks(identity);

        const collection = await collectCandidates({
            client,
            ...window,
            existingWorks,
            maxCandidates,
            maxScanDays: 366,
            recoveryPlan,
            includeEligibleDiscovery,
            catalogChangesOnly,
            policy,
            onProgress: async () => {
                verifyReferenceDay();
                await heartbeat();
                verifyReferenceDay();
            }
        });

        verifyReferenceDay();

        if (
            recoveryPlan !== null &&
            JSON.stringify(collection.recoveryPlan) !==
                JSON.stringify(recoveryPlan)
        ) {
            throw new TmdbError(
                'RECOVERY_PLAN_MISMATCH'
            );
        }

        if (
            includeEligibleDiscovery &&
            (
                !collection.statistics?.eligibleDiscovery?.movie ||
                !collection.statistics?.eligibleDiscovery?.tv
            )
        ) {
            throw new TmdbError(
                'INCOMPLETE_ELIGIBLE_DISCOVERY'
            );
        }

        candidateCount =
            collection.candidates.length;

        for (const candidate of collection.candidates) {
            const key = candidate.media_type + ':' + candidate.tmdb_id;
            if (processed.has(key)) {
                if (processed.get(key)) unavailableCount++;
                else observationCount++;
                continue;
            }
            verifyReferenceDay();
            await heartbeat();
            verifyReferenceDay();

            let observation;

            try {
                observation =
                    await client.getDetails(
                        candidate.media_type,
                        candidate.tmdb_id
                    );
            } catch (error) {
                if (
                    !(error instanceof TmdbError) ||
                    error.status !== 404
                ) {
                    throw error;
                }

                if (
                    typeof db.recordUnavailable !==
                        'function'
                ) {
                    throw new TmdbError(
                        'INVALID_DATABASE_ADAPTER'
                    );
                }

                await heartbeat();
                verifyReferenceDay();

                const accepted =
                    await db.recordUnavailable({
                        ...identity,
                        media_type: candidate.media_type,
                        tmdb_id: candidate.tmdb_id
                    });

                if (accepted !== true) {
                    throw new TmdbError('LEASE_LOST');
                }

                unavailableCount++;
                continue;
            }

            if (
                observation.media_type !==
                    candidate.media_type ||
                observation.tmdb_id !==
                    candidate.tmdb_id
            ) {
                throw new TmdbError(
                    'OBSERVATION_IDENTITY_MISMATCH'
                );
            }

            await heartbeat();

            verifyReferenceDay();

            if (validateCandidates) {
                const referenceDay = recoveryPlan?.referenceDay ?? currentUtcDay();
                const basics = checkEditorialBasics(observation, referenceDay, policy);
                let validation = {checkedOn: referenceDay, decision: basics};
                if (basics.status === 'pending' && candidate.sources.includes('existing')) {
                    validation.decision = {status: 'catalog', category: basics.category};
                } else if (basics.status === 'pending') {
                    try {
                        validation = await client.getEditorialEvidence(candidate.media_type, candidate.tmdb_id, referenceDay, policy);
                    } catch (error) {
                        if (error?.status !== 404) throw error;
                        validation = {checkedOn: referenceDay, decision: {status: 'review', reason: 'EVIDENCE_UNAVAILABLE'}};
                    }
                    verifyReferenceDay();
                }
                observation = {...observation, payload: {...observation.payload, moven_editorial_validation: {...validation, policyVersion: policy.version}}};
            }

            const accepted =
                await db.recordObservation({
                    ...identity,
                    observation
                });

            if (accepted !== true) {
                throw new TmdbError(
                    'LEASE_LOST'
                );
            }

            observationCount++;
        }

        await heartbeat(true);

        verifyReferenceDay();

        if (
            observationCount + unavailableCount !==
                candidateCount
        ) {
            throw new TmdbError(
                'INCOMPLETE_REFRESH_OBSERVATIONS'
            );
        }

        const totalRequests = requestCount();

        completionStarted = true;

        const completed = await db.finish({
            ...identity,
            success: true,
            requestCount: totalRequests,
            errorCode: null
        });

        if (completed !== true) {
            return {
                status: 'lease_lost',
                runId: claim.runId,
                candidateCount,
                observationCount,
                ...(typeof db.recordUnavailable === 'function'
                    ? { unavailableCount }
                    : {}),
                requestCount: totalRequests
            };
        }

        return {
            status: 'succeeded',
            runId: claim.runId,
            attempt: claim.attempt,
            window,
            ...(recoveryPlan === null
                ? {}
                : { recoveryPlan }),
            candidateCount,
            observationCount,
            ...(typeof db.recordUnavailable === 'function'
                ? { unavailableCount }
                : {}),
            requestCount: totalRequests,
            collectionStatistics:
                collection.statistics
        };

    } catch (error) {
        if (slice && error?.code === 'REFRESH_SLICE_COMPLETE') {
            try {
                const paused = await db.pauseSlice(identity);
                return {status: paused ? 'paused' : 'lease_lost', runId: claim.runId, requestCount: requestCount()};
            } catch {
                return {status: 'completion_unknown', runId: claim.runId};
            }
        }
        const errorCode = safeErrorCode(error);

        let totalRequests;

        try {
            totalRequests = requestCount();
        } catch {
            totalRequests = null;
        }

        const result = {
            runId: claim.runId,
            attempt: claim.attempt,
            errorCode,
            candidateCount,
            observationCount,
            ...(typeof db.recordUnavailable === 'function'
                ? { unavailableCount }
                : {}),
            requestCount: totalRequests
        };

        if (completionStarted) {
            return {
                ...result,
                status: 'completion_unknown'
            };
        }

        if (errorCode === 'LEASE_LOST') {
            return {
                ...result,
                status: 'lease_lost'
            };
        }

        if (totalRequests === null) {
            return {
                ...result,
                status: 'completion_unknown'
            };
        }

        try {
            const completed = await db.finish({
                ...identity,
                success: false,
                requestCount: totalRequests,
                errorCode,
                ...(error instanceof TmdbError &&
                    error.retryable &&
                    Number.isSafeInteger(error.retryAfter) &&
                    error.retryAfter >= 0
                    ? { retryAfter: error.retryAfter }
                    : {})
            });

            return {
                ...result,
                status: completed === true
                    ? 'failed'
                    : 'lease_lost'
            };

        } catch {
            return {
                ...result,
                status: 'completion_unknown'
            };
        }
    }
}
