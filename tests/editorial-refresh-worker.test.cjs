const test = require('node:test');
const assert = require('node:assert/strict');

const modules = Promise.all([
    import('../supabase/functions/_shared/editorial-tmdb-client.mjs'),
    import('../supabase/functions/_shared/editorial-refresh-worker.mjs')
]);

const claim = {
    runId: '11111111-1111-4111-8111-111111111111',
    leaseToken: '22222222-2222-4222-8222-222222222222',
    scheduledFor: '2026-12-11T12:00:00Z',
    attempt: 1
};

function code(expected) {
    return error => error.code === expected;
}

function response(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'content-type': 'application/json'
        }
    });
}

async function setup(options = {}) {
    const [
        { createTmdbClient },
        { runEditorialRefresh }
    ] = await modules;

    const events = [];
    const requests = [];
    const observations = [];
    const completions = [];

    let clock = options.initialClock ??
        Date.parse('2026-12-11T12:00:00Z');

    const client = createTmdbClient({
        token: 'synthetic-test-token',
        ...options.clientOptions,

        fetchImpl: async (url, init) => {
            const parsed = new URL(url);

            requests.push(parsed.pathname);
            events.push('http:' + parsed.pathname);

            clock += options.requestDuration ?? 100;

            if (options.fetch) {
                const result = await options.fetch(
                    parsed, init, requests.length
                );

                if (result !== undefined) {
                    return result;
                }
            }

            const detail = parsed.pathname.match(
                /^\/3\/(movie|tv)\/(\d+)$/
            );

            if (detail) {
                return response({
                    id: Number(detail[2]),
                    vote_average: 8.2,
                    vote_count: 4000,
                    ...(detail[1] === 'movie'
                        ? { release_date: '2026-12-05' }
                        : { first_air_date: '2026-12-05' })
                });
            }

            return response({
                page: Number(
                    parsed.searchParams.get('page')
                ),
                total_pages: 1,
                results: [{ id: 123 }]
            });
        }
    });

    const db = {
        async claim() {
            events.push('claim');

            return Object.hasOwn(options, 'claim')
                ? options.claim
                : { ...claim };
        },

        async heartbeat(identity) {
            events.push('heartbeat');

            assert.equal(identity.runId, claim.runId);
            assert.equal(
                identity.leaseToken,
                claim.leaseToken
            );

            return options.heartbeat
                ? options.heartbeat(identity, events)
                : true;
        },

        async getScanWindow(identity) {
            assert.equal(identity.runId, claim.runId);
            assert.equal(identity.leaseToken, claim.leaseToken);

            if (options.windowError) {
                throw new Error('window unavailable');
            }

            return Object.hasOwn(options, 'window')
                ? options.window
                : {
                    startDate: '2026-12-04',
                    endDate: '2026-12-10'
                };
        },

        async listExistingWorks(identity) {
            events.push('catalog');

            assert.equal(identity.runId, claim.runId);
            assert.equal(
                identity.leaseToken,
                claim.leaseToken
            );

            if (options.catalogError) {
                throw new Error('catalog unavailable');
            }

            return options.existingWorks ?? [];
        },

        async recordObservation(data) {
            events.push('record');

            assert.equal(data.runId, claim.runId);
            assert.equal(
                data.leaseToken,
                claim.leaseToken
            );

            if (options.record) {
                const accepted = await options.record(
                    data, observations
                );

                if (accepted !== true) return accepted;
            }

            observations.push(data.observation);

            return true;
        },

        async finish(data) {
            events.push('finish');

            assert.equal(data.runId, claim.runId);
            assert.equal(
                data.leaseToken,
                claim.leaseToken
            );

            completions.push(data);

            return options.finish
                ? options.finish(data)
                : true;
        }
    };

    const run = overrides => runEditorialRefresh({
        db,
        client,
        includeEligibleDiscovery: false,
        now: () => clock,
        ...overrides
    });

    return {
        db,
        client,
        run,
        events,
        requests,
        observations,
        completions
    };
}

test('01 Complete successful refresh', async () => {
    const env = await setup();
    const result = await env.run();

    assert.equal(result.status, 'succeeded');
    assert.equal(result.candidateCount, 2);
    assert.equal(result.observationCount, 2);
    assert.equal(result.requestCount, 6);
    assert.equal(env.completions.length, 1);
    assert.equal(env.completions[0].success, true);
    assert.equal(env.completions[0].errorCode, null);
    assert.equal(env.completions[0].requestCount, 6);
});

test('02 Idle scheduler makes no requests', async () => {
    const env = await setup({ claim: null });
    const result = await env.run();

    assert.equal(result.status, 'idle');
    assert.equal(result.requestCount, 0);
    assert.equal(result.observationCount, 0);
    assert.deepEqual(env.events, ['claim']);
});

test('03 Invalid database adapter rejected', async () => {
    const env = await setup();

    await assert.rejects(
        env.run({ db: {} }),
        code('INVALID_DATABASE_ADAPTER')
    );

    assert.equal(env.events.length, 0);
});

test('04 Invalid HTTP client rejected', async () => {
    const env = await setup();

    await assert.rejects(
        env.run({ client: {} }),
        code('INVALID_TMDB_CLIENT')
    );

    assert.equal(env.events.length, 0);
});

test('05 Invalid worker configuration rejected', async () => {
    const env = await setup();

    for (const config of [
        { maxCandidates: 0 },
        { heartbeatIntervalMs: 0 },
        { heartbeatIntervalMs: 300001 }
    ]) {
        await assert.rejects(
            env.run(config),
            code('INVALID_WORKER_CONFIG')
        );
    }

    assert.equal(env.events.length, 0);
});

test('06 Previously used HTTP client rejected', async () => {
    const env = await setup();

    await env.client.getDetails('movie', 123);

    await assert.rejects(
        env.run(),
        code('TMDB_CLIENT_ALREADY_USED')
    );

    assert.equal(env.events.includes('claim'), false);
});

test('07 Invalid claim rejected', async () => {
    const env = await setup({
        claim: { ...claim, leaseToken: 'invalid' }
    });

    await assert.rejects(
        env.run(),
        code('INVALID_RUN_CLAIM')
    );

    assert.equal(env.requests.length, 0);
    assert.equal(env.completions.length, 0);
});

test('08 Invalid attempt rejected', async () => {
    const env = await setup({
        claim: { ...claim, attempt: 4 }
    });

    await assert.rejects(
        env.run(),
        code('INVALID_RUN_CLAIM')
    );
});

test('09 Scan window assigned by PostgreSQL', async () => {
    const env = await setup();

    const result = await env.run();

    assert.deepEqual(result.window, {
        startDate: '2026-12-04',
        endDate: '2026-12-10'
    });
});

test('10 Existing catalog included and deduplicated', async () => {
    const env = await setup({
        existingWorks: [
            { media_type: 'movie', tmdb_id: 123 },
            { media_type: 'movie', tmdb_id: 999 }
        ]
    });

    const result = await env.run();

    assert.equal(result.status, 'succeeded');
    assert.equal(result.candidateCount, 3);

    assert.equal(
        env.requests.filter(
            p => p === '/3/movie/123'
        ).length,
        1
    );

    assert.ok(
        env.requests.includes('/3/movie/999')
    );
});

test('11 Movie and TV observations independent', async () => {
    const env = await setup();

    await env.run();

    assert.deepEqual(
        env.observations.map(o => [
            o.media_type, o.tmdb_id
        ]),
        [['movie', 123], ['tv', 123]]
    );
});

test('12 Initial heartbeat precedes network', async () => {
    const env = await setup();

    await env.run();

    assert.deepEqual(
        env.events.slice(0, 3),
        ['claim', 'heartbeat', 'catalog']
    );
});

test('13 Periodic heartbeat during processing', async () => {
    const env = await setup({
        requestDuration: 61000
    });

    const result = await env.run();

    assert.equal(result.status, 'succeeded');

    assert.ok(
        env.events.filter(
            e => e === 'heartbeat'
        ).length >= 7
    );
});

test('14 Lost initial lease prevents processing', async () => {
    const env = await setup({
        heartbeat: () => false
    });

    const result = await env.run();

    assert.equal(result.status, 'lease_lost');
    assert.equal(result.errorCode, 'LEASE_LOST');
    assert.equal(env.requests.length, 0);
    assert.equal(env.completions.length, 0);
});

test('15 Lost lease during candidate collection', async () => {
    let count = 0;

    const env = await setup({
        requestDuration: 61000,
        heartbeat: () => ++count === 1
    });

    const result = await env.run();

    assert.equal(result.status, 'lease_lost');
    assert.equal(env.requests.length, 1);
    assert.equal(env.observations.length, 0);
    assert.equal(env.completions.length, 0);
});

test('16 Rejected observation stops processing', async () => {
    const env = await setup({
        record: () => false
    });

    const result = await env.run();

    assert.equal(result.status, 'lease_lost');
    assert.equal(result.observationCount, 0);
    assert.equal(env.completions.length, 0);
    assert.equal(env.requests.length, 5);
});

test('17 Catalog failure recorded as failed', async () => {
    const env = await setup({
        catalogError: true
    });

    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(
        result.errorCode,
        'REFRESH_INTERNAL_ERROR'
    );
    assert.equal(env.requests.length, 0);
    assert.equal(env.completions[0].success, false);
});

test('18 Discovery network failure recorded', async () => {
    const env = await setup({
        fetch: () => {
            throw new Error('synthetic-secret');
        }
    });

    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(
        result.errorCode,
        'TMDB_NETWORK_ERROR'
    );
    assert.equal(result.requestCount, 1);
    assert.equal(env.completions[0].success, false);

    assert.ok(
        !JSON.stringify(result).includes(
            'synthetic-secret'
        )
    );
});

test('19 Partial observations never marked successful', async () => {
    const env = await setup({
        fetch: url => {
            if (url.pathname === '/3/tv/123') {
                return response({}, 503);
            }
        }
    });

    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(result.observationCount, 1);
    assert.equal(result.candidateCount, 2);
    assert.equal(result.requestCount, 6);
    assert.equal(result.errorCode, 'TMDB_HTTP_503');
    assert.equal(env.completions.length, 1);
    assert.equal(env.completions[0].success, false);
});

test('20 Request budget failure recorded', async () => {
    const env = await setup({
        clientOptions: { maxRequests: 4 }
    });

    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(
        result.errorCode,
        'TMDB_REQUEST_BUDGET_EXHAUSTED'
    );
    assert.equal(result.requestCount, 4);
    assert.equal(env.observations.length, 0);
});

test('21 Candidate budget failure recorded', async () => {
    const env = await setup();

    const result = await env.run({
        maxCandidates: 1
    });

    assert.equal(result.status, 'failed');
    assert.equal(
        result.errorCode,
        'TMDB_CANDIDATE_LIMIT'
    );
    assert.equal(env.completions[0].success, false);
});

test('22 Successful completion rejected by database', async () => {
    const env = await setup({
        finish: () => false
    });

    const result = await env.run();

    assert.equal(result.status, 'lease_lost');
    assert.equal(env.completions.length, 1);
    assert.equal(result.observationCount, 2);
});

test('23 Ambiguous successful completion not repeated', async () => {
    const env = await setup({
        finish: () => {
            throw new Error('connection lost');
        }
    });

    const result = await env.run();

    assert.equal(
        result.status,
        'completion_unknown'
    );
    assert.equal(env.completions.length, 1);
    assert.equal(env.completions[0].success, true);
});

test('24 Ambiguous failed completion not repeated', async () => {
    const env = await setup({
        catalogError: true,
        finish: () => {
            throw new Error('connection lost');
        }
    });

    const result = await env.run();

    assert.equal(
        result.status,
        'completion_unknown'
    );
    assert.equal(env.completions.length, 1);
    assert.equal(env.completions[0].success, false);
});

test('25 Failed completion rejected after lease loss', async () => {
    const env = await setup({
        catalogError: true,
        finish: () => false
    });

    const result = await env.run();

    assert.equal(result.status, 'lease_lost');
    assert.equal(env.completions.length, 1);
});

test('26 Observation database error recorded', async () => {
    const env = await setup({
        record: () => {
            throw new Error('database unavailable');
        }
    });

    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(result.observationCount, 0);
    assert.equal(
        result.errorCode,
        'REFRESH_INTERNAL_ERROR'
    );
    assert.equal(env.completions[0].success, false);
});

test('27 Empty candidate set completes safely', async () => {
    const env = await setup({
        fetch: url => response({
            page: Number(
                url.searchParams.get('page')
            ),
            total_pages: 0,
            results: []
        })
    });

    const result = await env.run();

    assert.equal(result.status, 'succeeded');
    assert.equal(result.candidateCount, 0);
    assert.equal(result.observationCount, 0);
    assert.equal(result.requestCount, 4);
});

test('28 Lease token excluded from public result', async () => {
    const env = await setup();

    const result = await env.run();

    assert.ok(
        !JSON.stringify(result).includes(
            claim.leaseToken
        )
    );

    assert.ok(
        !JSON.stringify(result).includes(
            'synthetic-test-token'
        )
    );
});

test('29 Final heartbeat required before success', async () => {
    let count = 0;

    const env = await setup({
        heartbeat: () => ++count === 1
    });

    const result = await env.run();

    assert.equal(result.status, 'lease_lost');
    assert.equal(result.observationCount, 2);
    assert.equal(env.completions.length, 0);
});

test('30 Retry attempt preserved in report', async () => {
    const env = await setup({
        claim: { ...claim, attempt: 2 }
    });

    const result = await env.run();

    assert.equal(result.status, 'succeeded');
    assert.equal(result.attempt, 2);
});


test('31 Retry-After forwarded on HTTP 429', async () => {
    const env = await setup({
        fetch: url => {
            if (url.pathname === '/3/tv/123') {
                return new Response('{}', {
                    status: 429,
                    headers: { 'Retry-After': '7200' }
                });
            }
        }
    });

    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(result.errorCode, 'TMDB_HTTP_429');
    assert.equal(env.completions.length, 1);
    assert.equal(env.completions[0].retryAfter, 7200);
});

test('32 Retry-After forwarded on HTTP 503', async () => {
    const env = await setup({
        fetch: url => {
            if (url.pathname === '/3/tv/123') {
                return new Response('{}', {
                    status: 503,
                    headers: { 'Retry-After': '3600' }
                });
            }
        }
    });

    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(env.completions[0].retryAfter, 3600);
});

test('33 Missing Retry-After preserves completion contract', async () => {
    const env = await setup({
        fetch: url => {
            if (url.pathname === '/3/tv/123') {
                return new Response('{}', { status: 503 });
            }
        }
    });

    assert.equal((await env.run()).status, 'failed');
    assert.equal(
        Object.hasOwn(env.completions[0], 'retryAfter'),
        false
    );
});


test('34 Worker preserves available recovery window', async () => {
    const window = {
        startDate: '2026-11-30',
        endDate: '2026-12-10'
    };

    const env = await setup({ window });
    const result = await env.run();

    assert.equal(result.status, 'succeeded');
    assert.deepEqual(result.window, window);
});

test('35 Missing server window fails closed', async () => {
    const env = await setup({ window: null });
    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(result.errorCode, 'INVALID_SCAN_WINDOW');
    assert.equal(result.requestCount, 0);
});

test('36 Invalid server dates rejected before HTTP', async () => {
    for (const window of [
        { startDate: '2026-02-30', endDate: '2026-03-05' },
        { startDate: '2026-12-11', endDate: '2026-12-10' },
        { startDate: '2025-01-01', endDate: '2026-12-10' },
        { startDate: '2026-12-04' }
    ]) {
        const env = await setup({ window });
        const result = await env.run();

        assert.equal(result.status, 'failed');
        assert.equal(result.errorCode, 'INVALID_SCAN_WINDOW');
        assert.equal(result.requestCount, 0);
    }
});

test('37 Window API failure prevents HTTP requests', async () => {
    const env = await setup({ windowError: true });
    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(result.requestCount, 0);
});


test('38 Exact thirteen completed days accepted', async () => {
    const window = {
        startDate: '2026-11-28',
        endDate: '2026-12-10'
    };

    const env = await setup({ window });
    const result = await env.run();

    assert.equal(result.status, 'succeeded');
    assert.deepEqual(result.window, window);
    assert.equal(env.completions[0].success, true);
});

test('39 Fourteen completed days rejected conservatively', async () => {
    const env = await setup({
        window: {
            startDate: '2026-11-27',
            endDate: '2026-12-10'
        }
    });

    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(
        result.errorCode,
        'TMDB_HISTORICAL_RECOVERY_REQUIRED'
    );
    assert.equal(env.requests.length, 0);
    assert.equal(env.observations.length, 0);
    assert.equal(env.completions.length, 1);
    assert.equal(env.completions[0].success, false);
});

test('40 Long historical gap fails closed', async () => {
    const env = await setup({
        window: {
            startDate: '2026-01-01',
            endDate: '2026-12-10'
        }
    });

    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(
        result.errorCode,
        'TMDB_HISTORICAL_RECOVERY_REQUIRED'
    );
    assert.equal(result.requestCount, 0);
    assert.equal(env.completions[0].success, false);
});

test('41 Current incomplete UTC day rejected', async () => {
    const env = await setup({
        window: {
            startDate: '2026-12-05',
            endDate: '2026-12-11'
        }
    });

    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(
        result.errorCode,
        'TMDB_SCAN_WINDOW_NOT_COMPLETED'
    );
    assert.equal(env.requests.length, 0);
});

test('42 Future UTC day rejected', async () => {
    const env = await setup({
        window: {
            startDate: '2026-12-12',
            endDate: '2026-12-13'
        }
    });

    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(
        result.errorCode,
        'TMDB_SCAN_WINDOW_NOT_COMPLETED'
    );
    assert.equal(env.requests.length, 0);
});

test('43 UTC midnight changes historical boundary', async () => {
    const window = {
        startDate: '2026-11-28',
        endDate: '2026-12-10'
    };

    const before = await setup({
        window,
        initialClock: Date.parse(
            '2026-12-11T23:59:59.999Z'
        )
    });

    assert.equal(
        (await before.run()).status,
        'succeeded'
    );

    const after = await setup({
        window,
        initialClock: Date.parse(
            '2026-12-12T00:00:00.000Z'
        )
    });

    const result = await after.run();

    assert.equal(result.status, 'failed');
    assert.equal(
        result.errorCode,
        'TMDB_HISTORICAL_RECOVERY_REQUIRED'
    );
    assert.equal(after.requests.length, 0);
});

test('44 Invalid refresh clock rejected', async () => {
    const env = await setup({
        initialClock: NaN
    });

    const result = await env.run();

    assert.equal(result.status, 'failed');
    assert.equal(
        result.errorCode,
        'INVALID_REFRESH_CLOCK'
    );
    assert.equal(env.requests.length, 0);
    assert.equal(env.completions[0].success, false);
});

test('resumes a bounded TMDB scan with no repeated network requests or observations', async () => {
    const responses = new Map();
    const processed = new Map();
    const fetched = [];
    let completed;
    let pauses = 0;
    for (let invocation = 0; invocation < 20; invocation++) {
        const fixture = await setup({
            fetch(url) {
                assert.ok(!fetched.includes(url.href), 'request should be replayed from the checkpoint');
                fetched.push(url.href);
                if (!/^\/3\/(movie|tv)\/\d+$/.test(url.pathname)) {
                    return response({page: 1, total_pages: 1, results: [{id: 123}, {id: 124}]});
                }
            }
        });
        const db = {
            ...fixture.db,
            loadSlice: async () => ({
                responses: [...responses.values()],
                processed: [...processed.values()]
            }),
            saveSliceResponse: async ({key, status, payload}) => {
                responses.set(key, {key, status, payload});
                return true;
            },
            pauseSlice: async () => {
                pauses++;
                return true;
            },
            recordObservation: async ({observation}) => {
                const {media_type, tmdb_id} = observation;
                const key = media_type + ':' + tmdb_id;
                assert.ok(!processed.has(key), 'observation already persisted');
                processed.set(key, {media_type, tmdb_id, unavailable: false});
                return true;
            }
        };
        completed = await fixture.run({db, slice: {maxRequests: 2, maxDurationMs: 10000}});
        assert.ok(fixture.requests.length <= 2);
        if (completed.status !== 'paused') break;
        assert.equal(fixture.completions.length, 0);
    }
    assert.ok(pauses >= 2);
    assert.equal(completed.status, 'succeeded');
    assert.equal(completed.requestCount, fetched.length);
    assert.equal(completed.observationCount, processed.size);
    assert.ok(processed.size > 2);
});

test('Persists validation evidence with observations and skips enrichment below threshold', async () => {
    const titles = ["ru", "en", "uk", "pl", "de", "fr", "es", "it"];
    const enriched = [];
    const fixture = await setup({
        existingWorks: [{media_type: "movie", tmdb_id: 123}],
        fetch(url) {
            const match = url.pathname.match(/^\/3\/(movie|tv)\/(\d+)$/);
            if (!match) return response({page: 1, total_pages: 1, results: [{id: 456}]});
            const [, media, id] = match;
            const source = {
                id: Number(id), adult: false, vote_average: media === "movie" ? 8.3 : 7.1,
                vote_count: 3500, backdrop_path: "/candidate.jpg", type: "Scripted", genres: [{id: 18}],
                release_date: "2020-06-01", first_air_date: "2020-06-01", original_title: "Original"
            };
            if (url.searchParams.has("append_to_response")) {
                enriched.push(media + ':' + id);
                source.translations = {translations: titles.map(language => ({
                    iso_639_1: language, data: {overview: "Description " + language}
                }))};
                source.images = {backdrops: [{file_path: "/candidate.jpg", width: 1920, height: 1080}]};
            }
            return response(source);
        }
    });
    const result = await fixture.run({validateCandidates: true});
    assert.equal(result.status, "succeeded");
    assert.ok(enriched.length > 0);
    for (const row of fixture.observations) {
        const validation = row.payload.moven_editorial_validation;
        assert.ok(validation);
        if (row.media_type === "movie" && row.tmdb_id === 123) {
            assert.equal(validation.decision.status, "catalog");
            assert.equal(enriched.includes("movie:123"), false);
        } else if (row.media_type === "movie") {
            assert.equal(validation.decision.status, "eligible");
            assert.equal(validation.decision.category, "E");
            assert.equal(enriched.includes("movie:" + row.tmdb_id), true);
        } else {
            assert.equal(validation.decision.reason, "BELOW_ED_THRESHOLD");
            assert.equal(enriched.includes("tv:" + row.tmdb_id), false);
        }
    }
});
