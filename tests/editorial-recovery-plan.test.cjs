const test = require('node:test');
const assert = require('node:assert/strict');

const loaded = import(
    '../supabase/functions/_shared/editorial-recovery-plan.mjs'
);

const base = {
    startDate: '2026-12-04',
    endDate: '2026-12-10',
    referenceDay: '2026-12-11',
    refreshMode: 'incremental'
};

async function plan(overrides = {}) {
    const { buildRecoveryPlan } = await loaded;
    return buildRecoveryPlan({ ...base, ...overrides });
}

async function rejects(overrides, code) {
    await assert.rejects(
        plan(overrides),
        error => error.code === code
    );
}

test('01 Weekly incremental period', async () => {
    const result = await plan();
    assert.equal(result.releaseDiscovery.days, 7);
    assert.deepEqual(
        result.availableChanges,
        result.releaseDiscovery
    );
    assert.equal(result.unavailableHistory, null);
});

test('02 Exact 13-day available history', async () => {
    const result = await plan({
        startDate: '2026-11-28'
    });
    assert.equal(result.availableChanges.days, 13);
});

test('03 Incremental 14-day period rejected', async () => {
    await rejects({
        startDate: '2026-11-27'
    }, 'TMDB_HISTORICAL_RECOVERY_REQUIRED');
});

test('04 Recovery separates historical gap', async () => {
    const result = await plan({
        startDate: '2026-11-01',
        refreshMode: 'recovery'
    });

    assert.deepEqual(result.unavailableHistory, {
        startDate: '2026-11-01',
        endDate: '2026-11-27',
        days: 27
    });

    assert.deepEqual(result.availableChanges, {
        startDate: '2026-11-28',
        endDate: '2026-12-10',
        days: 13
    });

    assert.equal(result.releaseDiscovery.days, 40);
});

test('05 Entire window outside history', async () => {
    const result = await plan({
        startDate: '2026-10-01',
        endDate: '2026-10-31',
        refreshMode: 'recovery'
    });

    assert.equal(result.availableChanges, null);
    assert.equal(result.unavailableHistory.days, 31);
    assert.equal(result.releaseDiscovery.days, 31);
});

test('06 Recovery with one unavailable day', async () => {
    const result = await plan({
        startDate: '2026-11-27',
        refreshMode: 'recovery'
    });

    assert.equal(result.unavailableHistory.days, 1);
    assert.equal(result.availableChanges.days, 13);
});

test('07 Unnecessary recovery rejected', async () => {
    await rejects({
        refreshMode: 'recovery'
    }, 'INVALID_RECOVERY_MODE');
});

test('08 Current UTC day rejected', async () => {
    await rejects({
        endDate: '2026-12-11'
    }, 'TMDB_SCAN_WINDOW_NOT_COMPLETED');
});

test('09 Future UTC day rejected', async () => {
    await rejects({
        endDate: '2026-12-12'
    }, 'TMDB_SCAN_WINDOW_NOT_COMPLETED');
});

test('10 Reversed dates rejected', async () => {
    await rejects({
        startDate: '2026-12-10',
        endDate: '2026-12-09'
    }, 'INVALID_RECOVERY_WINDOW');
});

test('11 Invalid calendar date rejected', async () => {
    await rejects({
        startDate: '2026-02-30'
    }, 'INVALID_RECOVERY_DATE');
});

test('12 Missing reference rejected', async () => {
    await rejects({
        referenceDay: null
    }, 'INVALID_RECOVERY_DATE');
});

test('13 Timestamp reference rejected', async () => {
    await rejects({
        referenceDay: '2026-12-11T00:00:00Z'
    }, 'INVALID_RECOVERY_DATE');
});

test('14 Unknown mode rejected', async () => {
    await rejects({
        refreshMode: 'unknown'
    }, 'INVALID_REFRESH_MODE');
});

test('15 Maximum 366-day period', async () => {
    const result = await plan({
        startDate: '2025-12-10',
        refreshMode: 'recovery'
    });

    assert.equal(result.releaseDiscovery.days, 366);
    assert.equal(
        result.unavailableHistory.days +
        result.availableChanges.days,
        366
    );
});

test('16 Excessive period rejected', async () => {
    await rejects({
        startDate: '2025-12-09',
        refreshMode: 'recovery'
    }, 'INVALID_RECOVERY_WINDOW');
});

test('17 Leap day handled correctly', async () => {
    const result = await plan({
        startDate: '2028-02-28',
        endDate: '2028-03-01',
        referenceDay: '2028-03-02'
    });

    assert.equal(result.availableChanges.days, 3);
});

test('18 Existing catalog always refreshed', async () => {
    assert.equal(
        (await plan()).refreshExistingCatalog,
        true
    );

    assert.equal(
        (await plan({
            startDate: '2026-10-01',
            refreshMode: 'recovery'
        })).refreshExistingCatalog,
        true
    );
});

test('19 Plan and periods immutable', async () => {
    const result = await plan({
        startDate: '2026-11-01',
        refreshMode: 'recovery'
    });

    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.releaseDiscovery));
    assert.ok(Object.isFrozen(result.availableChanges));
    assert.ok(Object.isFrozen(result.unavailableHistory));
});

test('20 Reference independent of local clock', async () => {
    const result = await plan({
        startDate: '2026-11-01',
        refreshMode: 'recovery'
    });

    assert.equal(result.referenceDay, '2026-12-11');
    assert.equal(
        result.unavailableHistory.endDate,
        '2026-11-27'
    );
});
