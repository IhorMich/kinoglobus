const test = require('node:test');
const assert = require('node:assert/strict');

const loaded = import(
    '../supabase/functions/_shared/editorial-tmdb-candidates.mjs'
);

function mockClient(options = {}) {
    const calls = [];

    function request(source, media, start, end, page) {
        calls.push({ source, media, start, end, page });

        if (options.fail === source) {
            throw Object.assign(
                new Error('Synthetic failure'),
                { code: 'TMDB_NETWORK_ERROR' }
            );
        }

        return {
            page,
            total_pages: 1,
            results: options.empty
                ? []
                : [{ id: source === 'changed' ? 2 : 1 }]
        };
    }

    return {
        calls,
        getChanges: (...args) =>
            request('changed', ...args),
        discoverReleases: (...args) =>
            request('new_release', ...args),
        async *paginate(loadPage) {
            const response = await loadPage(1);
            yield response.results;
        },
        getRequestCount: () => calls.length
    };
}

const base = {
    startDate: '2026-11-01',
    endDate: '2026-12-10',
    recoveryPlan: {
        refreshMode: 'recovery',
        referenceDay: '2026-12-11'
    },
    existingWorks: [
        { media_type: 'movie', tmdb_id: 3 },
        { media_type: 'tv', tmdb_id: 3 }
    ]
};

async function collect(client, overrides = {}) {
    const { collectCandidates } = await loaded;
    return collectCandidates({
        ...base,
        client,
        ...overrides
    });
}

function days(calls, source, media) {
    const result = [];

    for (const call of calls.filter(
        item => item.source === source &&
                item.media === media
    )) {
        const start = Date.parse(
            call.start + 'T00:00:00Z'
        );
        const end = Date.parse(
            call.end + 'T00:00:00Z'
        );

        for (
            let day = start;
            day <= end;
            day += 86400000
        ) {
            result.push(
                new Date(day).toISOString().slice(0, 10)
            );
        }
    }

    return result;
}

test('01 Recovery discovers full release period', async () => {
    const client = mockClient();
    await collect(client);

    for (const media of ['movie', 'tv']) {
        const dates = days(
            client.calls, 'new_release', media
        );

        assert.equal(dates.length, 40);
        assert.equal(new Set(dates).size, 40);
        assert.equal(dates[0], '2026-11-01');
        assert.equal(dates.at(-1), '2026-12-10');
    }
});

test('02 Only available change history requested', async () => {
    const client = mockClient();
    await collect(client);

    for (const media of ['movie', 'tv']) {
        const dates = days(
            client.calls, 'changed', media
        );

        assert.equal(dates.length, 13);
        assert.equal(new Set(dates).size, 13);
        assert.equal(dates[0], '2026-11-28');
        assert.equal(dates.at(-1), '2026-12-10');
    }
});

test('03 Entire historical gap skips Change Lists', async () => {
    const client = mockClient();

    const result = await collect(client, {
        startDate: '2026-10-01',
        endDate: '2026-10-31'
    });

    assert.equal(
        client.calls.filter(
            item => item.source === 'changed'
        ).length,
        0
    );

    assert.equal(
        result.recoveryPlan.unavailableHistory.days,
        31
    );

    assert.equal(
        result.recoveryPlan.availableChanges,
        null
    );

    for (const media of ['movie', 'tv']) {
        assert.equal(
            days(client.calls, 'new_release', media)
                .length,
            31
        );
    }
});

test('04 Existing catalog identities retained', async () => {
    const result = await collect(mockClient());

    for (const media of ['movie', 'tv']) {
        assert.ok(result.candidates.some(
            item => item.media_type === media &&
                    item.tmdb_id === 3 &&
                    item.sources.includes('existing')
        ));
    }
});

test('05 Repeated discoveries deduplicated', async () => {
    const result = await collect(mockClient());

    assert.equal(result.candidates.length, 6);
    assert.equal(
        result.statistics.uniqueCandidates,
        6
    );
    assert.ok(
        result.statistics.duplicateIdentities > 0
    );
});

test('06 Recovery evidence returned', async () => {
    const result = await collect(mockClient());

    assert.equal(
        result.recoveryPlan.referenceDay,
        '2026-12-11'
    );

    assert.equal(
        result.recoveryPlan.unavailableHistory.days,
        27
    );

    assert.equal(
        result.recoveryPlan.availableChanges.days,
        13
    );
});

test('07 Incremental mode scans full available window', async () => {
    const client = mockClient();

    const result = await collect(client, {
        startDate: '2026-12-04',
        recoveryPlan: {
            refreshMode: 'incremental',
            referenceDay: '2026-12-11'
        }
    });

    assert.equal(
        result.recoveryPlan.unavailableHistory,
        null
    );

    for (const media of ['movie', 'tv']) {
        assert.deepEqual(
            days(client.calls, 'changed', media),
            days(client.calls, 'new_release', media)
        );
    }
});

test('08 Invalid incremental history fails before requests', async () => {
    const client = mockClient();

    await assert.rejects(
        collect(client, {
            recoveryPlan: {
                refreshMode: 'incremental',
                referenceDay: '2026-12-11'
            }
        }),
        error =>
            error.code ===
            'TMDB_HISTORICAL_RECOVERY_REQUIRED'
    );

    assert.equal(client.calls.length, 0);
});

test('09 Invalid reference fails before requests', async () => {
    const client = mockClient();

    await assert.rejects(
        collect(client, {
            recoveryPlan: {
                refreshMode: 'recovery',
                referenceDay: '2026-02-30'
            }
        }),
        error =>
            error.code === 'INVALID_RECOVERY_DATE'
    );

    assert.equal(client.calls.length, 0);
});

test('10 Release discovery failure rejects entire result', async () => {
    await assert.rejects(
        collect(mockClient({ fail: 'new_release' })),
        error => error.code === 'TMDB_NETWORK_ERROR'
    );
});

test('11 Change Lists failure rejects entire result', async () => {
    await assert.rejects(
        collect(mockClient({ fail: 'changed' })),
        error => error.code === 'TMDB_NETWORK_ERROR'
    );
});

test('12 Candidate limit remains enforced', async () => {
    await assert.rejects(
        collect(mockClient(), {
            maxCandidates: 2
        }),
        error => error.code === 'TMDB_CANDIDATE_LIMIT'
    );
});

test('13 Empty remote results retain existing catalog', async () => {
    const result = await collect(
        mockClient({ empty: true })
    );

    assert.equal(result.candidates.length, 2);
    assert.equal(result.statistics.existing, 2);
});

test('14 Legacy result contract unchanged', async () => {
    const client = mockClient();

    const result = await collect(client, {
        startDate: '2026-12-04',
        recoveryPlan: null
    });

    assert.equal(
        Object.hasOwn(result, 'recoveryPlan'),
        false
    );

    for (const media of ['movie', 'tv']) {
        assert.deepEqual(
            days(client.calls, 'changed', media),
            days(client.calls, 'new_release', media)
        );
    }
});

test('15 Invalid recovery plan rejected', async () => {
    const client = mockClient();

    await assert.rejects(
        collect(client, {
            recoveryPlan: 'recovery'
        }),
        error => error.code === 'INVALID_RECOVERY_PLAN'
    );

    assert.equal(client.calls.length, 0);
});

test('16 Progress callback remains active', async () => {
    const events = [];

    await collect(mockClient(), {
        onProgress: async event => {
            events.push(event);
        }
    });

    assert.ok(events.some(
        item => item.phase === 'page'
    ));

    assert.ok(events.some(
        item => item.phase === 'window'
    ));
});

test('17 Caller cannot override historical boundaries', async () => {
    const client = mockClient();

    await collect(client, {
        recoveryPlan: {
            ...base.recoveryPlan,
            availableChanges: {
                startDate: '2026-11-01',
                endDate: '2026-12-10'
            }
        }
    });

    assert.equal(
        days(client.calls, 'changed', 'movie')[0],
        '2026-11-28'
    );
});

test('18 Maximum recovery window remains bounded', async () => {
    const client = mockClient();

    await assert.rejects(
        collect(client, {
            startDate: '2025-12-09'
        }),
        error =>
            error.code === 'INVALID_COLLECTION_CONFIG'
    );

    assert.equal(client.calls.length, 0);
});
