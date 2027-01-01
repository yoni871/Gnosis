const test = require('node:test');
const assert = require('node:assert/strict');
Object.assign(process.env, require('../../scripts/test').testEnvironment());
const SECRETS = require('../helpers/syntheticSecrets');
process.env.JWT_SECRET = SECRETS.JWT_SECRET;
process.env.RATE_LIMIT_KEY_SECRET = SECRETS.RATE_LIMIT_KEY_SECRET;
const pool = require('../../src/db/db');
const stepUpService = require('../../src/services/stepUpService');
const app = require('../../src/app');

let server, origin, full = false;
const sql = [];
const client = { async query(query, params) {
    sql.push([query, params]);
    if (query.includes('INSERT INTO rate_limit_attempts')) return { rows: [{ id: sql.length }] };
    if (query.includes('COUNT(*)')) return { rows: [{ count: full ? 1000 : 1, oldest: new Date() }] };
    return { rows: [{ last_swept_at: new Date(), locked: true }] };
}, release() {} };

const CHALLENGE = 'A'.repeat(43);
test.before(async () => {
    test.mock.method(pool, 'connect', async () => client);
    test.mock.method(pool, 'query', async (query, params) => { sql.push([query, params]); return { rows: [] }; });
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
    delete process.env.NEW_DEVICE_STEP_UP_ENABLED;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await pool.end();
});
test.beforeEach(() => { sql.length = 0; full = false; delete process.env.NEW_DEVICE_STEP_UP_ENABLED; });

async function post(path, body) {
    return fetch(origin + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify(body),
    });
}

test('flag off: verify and resend fail closed generic 401 with no store access', async t => {
    const verify = t.mock.method(stepUpService, 'verifyStepUpChallenge',
        () => assert.fail('service must not run while flag is off'));
    const resend = t.mock.method(stepUpService, 'resendStepUpChallenge',
        () => assert.fail('service must not run while flag is off'));
    for (const [path, body] of [
        ['/api/auth/step-up/verify', { challenge: CHALLENGE, code: '123456' }],
        ['/api/auth/step-up/resend', { challenge: CHALLENGE }],
        // Even malformed input gets the same generic body (no oracle).
        ['/api/auth/step-up/verify', {}],
        ['/api/auth/step-up/resend', {}],
    ]) {
        const res = await post(path, body);
        assert.equal(res.status, 401);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.deepEqual(await res.json(),
            { error: 'Invalid verification code.', code: 'INVALID_STEP_UP_CODE' });
    }
    assert.equal(sql.length, 0);
    assert.equal(verify.mock.callCount(), 0);
    assert.equal(resend.mock.callCount(), 0);
});

test('flag on: exhausted verify bucket is 429 and cannot reach the service', async t => {
    process.env.NEW_DEVICE_STEP_UP_ENABLED = 'true';
    full = true;
    const verify = t.mock.method(stepUpService, 'verifyStepUpChallenge',
        () => assert.fail('service must not run when rate limited'));
    const res = await post('/api/auth/step-up/verify', { challenge: CHALLENGE, code: '123456' });
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get('retry-after')) > 0);
    assert.equal(verify.mock.callCount(), 0);
});

test('flag on: exhausted resend bucket is 429 and cannot reach the service', async t => {
    process.env.NEW_DEVICE_STEP_UP_ENABLED = 'true';
    full = true;
    const resend = t.mock.method(stepUpService, 'resendStepUpChallenge',
        () => assert.fail('service must not run when rate limited'));
    const res = await post('/api/auth/step-up/resend', { challenge: CHALLENGE });
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get('retry-after')) > 0);
    assert.equal(resend.mock.callCount(), 0);
});

test('flag on pre-migration: missing challenge table is generic counted 401, not 500', async t => {
    process.env.NEW_DEVICE_STEP_UP_ENABLED = 'true';
    const missing = Object.assign(new Error('relation does not exist'), { code: '42P01' });
    t.mock.method(stepUpService, 'verifyStepUpChallenge', async () => { throw missing; });
    t.mock.method(stepUpService, 'resendStepUpChallenge', async () => { throw missing; });
    for (const [path, body] of [
        ['/api/auth/step-up/verify', { challenge: CHALLENGE, code: '123456' }],
        ['/api/auth/step-up/resend', { challenge: CHALLENGE }],
    ]) {
        const res = await post(path, body);
        assert.equal(res.status, 401);
        assert.deepEqual(await res.json(),
            { error: 'Invalid verification code.', code: 'INVALID_STEP_UP_CODE' });
    }
    // Reservations counted (not released): no DELETE of attempts.
    assert.ok(!sql.some(([query]) => query.startsWith('DELETE FROM rate_limit_attempts WHERE id =')));
});
