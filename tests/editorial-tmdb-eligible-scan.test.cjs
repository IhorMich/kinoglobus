const test = require('node:test');
const assert = require('node:assert/strict');

const load = import(
    '../supabase/functions/_shared/editorial-tmdb-eligible-scan.mjs'
);

const error = code => Object.assign(
    new Error(code), { code }
);

const code = expected => e => e.code === expected;

const item = (id, votes = 2000, rating = 7.5) => ({
    id,
    vote_count: votes,
    vote_average: rating
});

function mock(handler) {
    const calls = [];

    return {
        calls,
        client: {
            async discoverEligible(media, criteria, page) {
                calls.push({ media, ...criteria, page });
                return handler(media, criteria, page);
            },
            async *paginate(loader) {
                yield await loader(1);
            }
        }
    };
}

async function run(handler, options = {}) {
    const { scanEligibleCandidates } = await load;
    const { client, calls } = mock(handler);

    const result = await scanEligibleCandidates({
        client,
        media: 'movie',
        ...options
    });

    return { ...result, calls };
}

test('01 Movie threshold preserved', async () => {
    const result = await run(() => [item(1)]);

    assert.equal(result.calls[0].minRating, 7.5);
    assert.equal(result.calls[0].minVotes, 2000);
});

test('02 TV threshold preserved', async () => {
    const result = await run(
        () => [item(1, 1000)],
        { media: 'tv' }
    );

    assert.equal(result.calls[0].minVotes, 1000);
});

test('03 No release date restriction', async () => {
    const { calls } = await run(() => []);

    assert.equal('startDate' in calls[0], false);
    assert.equal('endDate' in calls[0], false);
});

test('04 Complete unsplit result', async () => {
    const result = await run(
        () => [item(2), item(1)]
    );

    assert.deepEqual(result.candidates, [
        { media_type: 'movie', tmdb_id: 1 },
        { media_type: 'movie', tmdb_id: 2 }
    ]);

    assert.equal(result.stats.partitionsCompleted, 1);
});

test('05 Oversized result split without gaps', async () => {
    const result = await run((media, range) => {
        if (
            range.minVotes === 2000 &&
            range.maxVotes === null
        ) {
            throw error('TMDB_PAGE_BUDGET_EXHAUSTED');
        }

        return [item(range.minVotes, range.minVotes)];
    });

    assert.equal(result.calls.length, 3);
    assert.equal(result.calls[1].minVotes, 2000);
    assert.equal(result.calls[1].maxVotes, 3999);
    assert.equal(result.calls[2].minVotes, 4000);
    assert.equal(result.calls[2].maxVotes, null);
    assert.equal(result.stats.partitionsSplit, 1);
    assert.equal(result.candidates.length, 2);
});

test('06 Bounded range split recursively', async () => {
    const result = await run((media, range) => {
        if (
            range.minVotes === 2000 &&
            (
                range.maxVotes === null ||
                range.maxVotes === 3999
            )
        ) {
            throw error('TMDB_PAGE_BUDGET_EXHAUSTED');
        }

        return [item(range.minVotes, range.minVotes)];
    });

    assert.equal(result.stats.partitionsSplit, 2);
    assert.equal(result.candidates.length, 3);
    assert.equal(result.calls[2].maxVotes, 2999);
    assert.equal(result.calls[3].minVotes, 3000);
});

test('07 Single vote overflow fails closed', async () => {
    await assert.rejects(run((media, range) => {
        if (range.minVotes === 2000) {
            throw error('TMDB_PAGE_BUDGET_EXHAUSTED');
        }
        return [];
    }), code('ELIGIBLE_SINGLE_VOTE_RANGE_LIMIT'));
});

test('08 Partition budget enforced', async () => {
    await assert.rejects(run(() => {
        throw error('TMDB_PAGE_BUDGET_EXHAUSTED');
    }, {
        maxPartitions: 1
    }), code('ELIGIBLE_PARTITION_BUDGET_EXHAUSTED'));
});

test('09 Candidate budget enforced', async () => {
    await assert.rejects(run(
        () => [item(1), item(2)],
        { maxCandidates: 1 }
    ), code('ELIGIBLE_CANDIDATE_BUDGET_EXHAUSTED'));
});

test('10 Duplicate identity rejected', async () => {
    await assert.rejects(run(
        () => [item(1), item(1)]
    ), code('ELIGIBLE_DUPLICATE_IDENTITY'));
});

test('11 Duplicate across partitions rejected', async () => {
    await assert.rejects(run((media, range) => {
        if (
            range.minVotes === 2000 &&
            range.maxVotes === null
        ) {
            throw error('TMDB_PAGE_BUDGET_EXHAUSTED');
        }

        return [item(1, range.minVotes)];
    }), code('ELIGIBLE_DUPLICATE_IDENTITY'));
});

test('12 Below vote threshold excluded without dropping eligible neighbours', async () => {
    const result = await run(() => [item(1, 1999), item(2, 2000, 7.5)]);
    assert.deepEqual(result.candidates.map(c => c.tmdb_id), [2]);
});

test('13 Below rating threshold excluded without dropping eligible neighbours', async () => {
    const result = await run(() => [item(1, 2000, 7.4), item(2, 2001, 7.6)]);
    assert.deepEqual(result.candidates.map(c => c.tmdb_id), [2]);
});

test('14 Invalid identity rejected', async () => {
    await assert.rejects(run(
        () => [item(0)]
    ), code('INVALID_ELIGIBLE_CANDIDATE'));
});

test('15 Mismatched media rejected', async () => {
    await assert.rejects(run(() => [{
        ...item(1),
        media_type: 'tv'
    }]), code('INVALID_ELIGIBLE_CANDIDATE'));
});

test('16 Invalid media configuration rejected', async () => {
    await assert.rejects(run(
        () => [],
        { media: 'person' }
    ), code('INVALID_ELIGIBLE_SCAN_CONFIGURATION'));
});

test('17 Empty result accepted', async () => {
    const result = await run(() => []);

    assert.deepEqual(result.candidates, []);
    assert.equal(result.stats.uniqueCandidates, 0);
});

test('18 Network failure propagated', async () => {
    await assert.rejects(run(() => {
        throw error('TMDB_NETWORK_ERROR');
    }), code('TMDB_NETWORK_ERROR'));
});

test('19 Progress callback active', async () => {
    const events = [];

    await run(() => [item(1)], {
        onProgress: async event => events.push(event)
    });

    assert.deepEqual(events.map(e => e.phase), [
        'eligible_partition',
        'eligible_page'
    ]);
});

test('20 Progress failure stops scan', async () => {
    await assert.rejects(run(() => [], {
        onProgress: async () => {
            throw error('LEASE_LOST');
        }
    }), code('LEASE_LOST'));
});

test('21 Upper partition boundary enforced', async () => {
    await assert.rejects(run((media, range) => {
        if (range.maxVotes === null) {
            throw error('TMDB_PAGE_BUDGET_EXHAUSTED');
        }

        return [item(1, range.maxVotes + 1)];
    }), code('INVALID_ELIGIBLE_CANDIDATE'));
});

test('22 Partial partition failure rejects entire scan', async () => {
    await assert.rejects(run((media, range) => {
        if (
            range.minVotes === 2000 &&
            range.maxVotes === null
        ) {
            throw error('TMDB_PAGE_BUDGET_EXHAUSTED');
        }

        if (range.maxVotes === null) {
            throw error('TMDB_NETWORK_ERROR');
        }

        return [item(1)];
    }), code('TMDB_NETWORK_ERROR'));
});

test('Discovery malformed rows still abort even below policy', async () => {
    for (const bad of [null, {id: 0}, {vote_count: -1}, {vote_count: 1.5},
        {vote_count: '2500'}, {vote_average: NaN}, {vote_average: -1},
        {vote_average: 11}, {vote_average: null}, {media_type: 'tv'}]) {
        await assert.rejects(run(() => [
            bad === null ? bad : {...item(1, 1999, 7.4), ...bad}
        ]), code('INVALID_ELIGIBLE_CANDIDATE'));
    }
});

test('Discovery consecutive low results stop at five', async () => {
    const low = Array.from({length: 5}, (_, i) => item(i + 1, 1999));
    const ok = await run(() => [...low.slice(0, 4), item(8, 2000, 7.5)]);
    assert.deepEqual(ok.candidates.map(c => c.tmdb_id), [8]);
    await assert.rejects(run(() => low), code('INVALID_ELIGIBLE_CANDIDATE'));
});

test('Discovery cumulative guard applies across mixed responses', async () => {
    const batch = Array.from({length: 25}, (_, i) => [
        item(i * 2 + 1, 1999), item(i * 2 + 2, 2000, 7.5)
    ]).flat();
    await assert.rejects(run(() => batch), code('INVALID_ELIGIBLE_CANDIDATE'));
});

test('Discovery duplicate identities stay fatal after exclusion', async () => {
    await assert.rejects(run(() => [item(1, 1999), item(1, 2000, 8)]),
        code('ELIGIBLE_DUPLICATE_IDENTITY'));
});

test('Discovery lower split partition boundary remains strict', async () => {
    await assert.rejects(run((media, range) => {
        if (range.minVotes === 2000 && range.maxVotes === null) {
            throw error('TMDB_PAGE_BUDGET_EXHAUSTED');
        }
        return range.maxVotes === null ? [item(1, range.minVotes - 1)] : [];
    }), code('INVALID_ELIGIBLE_CANDIDATE'));
});

for (const drift of ['pages', 'count', 'missing', 'added']) {
    test('Discovery discards unstable pages and scans both subranges: ' + drift, async () => {
        const {scanEligibleCandidates} = await import('../supabase/functions/_shared/editorial-tmdb-eligible-scan.mjs');
        const {createTmdbClient} = await import('../supabase/functions/_shared/editorial-tmdb-client.mjs');
        const offline = async () => { throw Error('NO_EXTERNAL_REQUESTS'); };
        const api = createTmdbClient({token: 'offline-pagination-test-only', fetchImpl: offline, fetch: offline});
        const ranges = [];
        const result = await scanEligibleCandidates({
            media: 'movie',
            client: {
                paginate: api.paginate.bind(api),
                async discoverEligible(media, {minVotes, maxVotes}, page) {
                    ranges.push([minVotes, maxVotes, page]);
                    if (minVotes === 2000 && maxVotes === null) {
                        const reply = {page, total_pages: 2, total_results: 2,
                            results: [item(90 + page, 2500, 8)]};
                        if (page === 2 && drift === 'pages') reply.total_pages = 3;
                        if (page === 2 && drift === 'count') reply.total_results = 3;
                        if ((page === 2 && drift === 'missing') || (page === 1 && drift === 'added')) {
                            delete reply.total_results;
                        }
                        return reply;
                    }
                    return {page, total_pages: 1, total_results: 1,
                        results: [item(minVotes === 2000 ? 1 : 2, minVotes === 2000 ? 3999 : 4000, 8)]};
                }
            }
        });
        assert.deepEqual(ranges, [[2000,null,1],[2000,null,2],[2000,3999,1],[4000,null,1]]);
        assert.deepEqual(result.candidates.map(c => c.tmdb_id), [1,2]);
        assert.equal(result.stats.partitionsCompleted, 2);
    });
}

test('Persistent drift is bounded and returns no partial list', async () => {
    await assert.rejects(run(() => { throw error('TMDB_PAGINATION_CHANGED'); }),
        code('TMDB_PAGINATION_CHANGED'));
});
test('Drift respects the partition budget', async () => {
    await assert.rejects(run(() => { throw error('TMDB_PAGINATION_CHANGED'); },
        {maxPartitions: 1}), code('ELIGIBLE_PARTITION_BUDGET_EXHAUSTED'));
});
test('A failed second half still aborts the discovery', async () => {
    await assert.rejects(run((media, range) => {
        if (range.minVotes > 2000) throw error('TMDB_NETWORK_ERROR');
        if (range.maxVotes === null) throw error('TMDB_PAGINATION_CHANGED');
        return [item(1, 2000, 8)];
    }), code('TMDB_NETWORK_ERROR'));
});
test('Progress failures cannot initiate a range split', async () => {
    let calls = 0;
    await assert.rejects(run(() => [item(1)], {onProgress: async event => {
        if (event.phase === 'eligible_page' && ++calls === 1) throw error('TMDB_PAGINATION_CHANGED');
    }}), code('TMDB_PAGINATION_CHANGED'));
    assert.equal(calls, 1);
});
