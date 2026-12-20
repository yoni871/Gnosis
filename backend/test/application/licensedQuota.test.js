const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { contextFromEnvironment, createTestPool } = require('../helpers/application-database');
const { reserveProviderCall } = require('../../src/services/licensed/licensedCache');

test('separate application pools atomically admit only the remaining provider slots', async () => {
    const context = contextFromEnvironment();
    const first = await createTestPool(context);
    const second = await createTestPool(context);
    const period = `test-${crypto.randomUUID()}`;
    try {
        const attempts = await Promise.all(Array.from({ length: 12 }, (_, index) =>
            reserveProviderCall(index % 2 ? first.pool : second.pool, 'esv', period, 3)));
        assert.equal(attempts.filter(value => value !== null).length, 3);
        assert.deepEqual(attempts.filter(value => value !== null).sort(), [1, 2, 3]);
        assert.equal((await first.pool.query(
            'SELECT calls FROM licensed_api_usage WHERE provider=$1 AND period=$2',
            ['esv', period])).rows[0].calls, 3);
    } finally {
        await Promise.all([first.close(), second.close()]);
    }
});
