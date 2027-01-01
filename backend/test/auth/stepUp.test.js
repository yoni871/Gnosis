const test = require('node:test');
const assert = require('node:assert/strict');
const {
    STEP_UP_MAX_ATTEMPTS,
    generateStepUpToken,
    hashStepUpToken,
    generateStepUpCode,
    hashStepUpCode,
    matchesStepUpCode,
    isValidStepUpTokenFormat,
    isValidStepUpCodeFormat,
    stepUpEnabled,
} = require('../../src/utils/stepUpChallenge');
const { isKnownDevice, computeDeviceKey } = require('../../src/services/loginDevices');
const stepUp = require('../../src/services/stepUpService');

const SECRETS = require('../helpers/syntheticSecrets');
test.before(() => {
    process.env.RATE_LIMIT_KEY_SECRET = SECRETS.RATE_LIMIT_KEY_SECRET;
    process.env.JWT_SECRET = SECRETS.JWT_SECRET;
});
test.after(() => {
    delete process.env.RATE_LIMIT_KEY_SECRET;
    delete process.env.JWT_SECRET;
});

test('challenge token and code shapes', () => {
    const { token, tokenHash } = generateStepUpToken();
    assert.ok(isValidStepUpTokenFormat(token));
    assert.equal(token.length, 43);
    assert.deepEqual(tokenHash, hashStepUpToken(token));
    assert.ok(!isValidStepUpTokenFormat(token + 'x'));
    assert.ok(!isValidStepUpTokenFormat(123456));
    for (let i = 0; i < 50; i++) {
        assert.ok(isValidStepUpCodeFormat(generateStepUpCode()));
    }
    assert.ok(!isValidStepUpCodeFormat('12345'));
    assert.ok(!isValidStepUpCodeFormat('12345a'));
});

test('code hash is challenge-bound and compared in constant time shape', () => {
    const a = generateStepUpToken();
    const b = generateStepUpToken();
    const stored = hashStepUpCode(a.tokenHash, '123456');
    assert.ok(matchesStepUpCode(a.tokenHash, '123456', stored));
    assert.ok(!matchesStepUpCode(a.tokenHash, '123457', stored));
    // Same code on a different challenge does not match.
    assert.ok(!matchesStepUpCode(b.tokenHash, '123456', stored));
    assert.ok(!matchesStepUpCode(a.tokenHash, '123456', Buffer.alloc(16)));
    assert.ok(!matchesStepUpCode(a.tokenHash, '123456', null));
});

test('the gate is exact-"true" only', () => {
    assert.equal(stepUpEnabled({ NEW_DEVICE_STEP_UP_ENABLED: 'true' }), true);
    for (const value of [undefined, '', '1', 'TRUE', ' true', 'false']) {
        assert.equal(stepUpEnabled({ NEW_DEVICE_STEP_UP_ENABLED: value }), false);
    }
});

// In-memory fake: one user, a challenge table keyed by token hash
// hex, known devices, audit kinds, and session inserts. Answers the
// exact SQL shapes stepUpService / isKnownDevice /
// createSessionInTransaction issue.
function fakeDb() {
    const user = { id: 7, email: 'reader@example.invalid', password_hash: 'verified-hash' };
    const challenges = new Map();
    const devices = new Set();
    const audits = [];
    const sessions = [];
    let nextId = 1;
    const query = async (sql, params = []) => {
        const text = sql.replace(/\s+/g, ' ').trim();
        if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(text)) return { rows: [] };
        if (text.includes('set_config')) return { rows: [{ set_config: String(params[0]) }] };
        if (text.startsWith('SELECT 1 FROM known_login_devices')) {
            const key = `${params[0]}:${params[1].toString('hex')}`;
            return { rows: devices.has(key) ? [{ '?column?': 1 }] : [] };
        }
        if (text.startsWith('SELECT id, password_hash FROM users') || text.startsWith('SELECT id, email, password_hash FROM users')
            || text.startsWith('SELECT password_hash, email FROM users')) {
            return { rows: params[0] === user.id ? [user] : [] };
        }
        if (text.startsWith('SELECT enrolled, mfa_generation FROM user_mfa')) return { rows: [] };
        if (text.startsWith('DELETE FROM login_step_up_challenges WHERE user_id')) {
            for (const [key, row] of challenges) if (row.user_id === params[0]) challenges.delete(key);
            return { rowCount: 1 };
        }
        if (text.startsWith('DELETE FROM login_step_up_challenges WHERE token_hash')) {
            const key = params[0].toString('hex');
            const row = challenges.get(key);
            if (row && row.consumed_reason === null) challenges.delete(key);
            return { rowCount: row ? 1 : 0 };
        }
        if (text.startsWith('INSERT INTO login_step_up_challenges')) {
            const [userId, tokenHash, codeHash, passwordHash, expiresAt] = params;
            challenges.set(tokenHash.toString('hex'), {
                id: nextId++, user_id: userId, token_hash: tokenHash, code_hash: codeHash,
                password_hash: passwordHash, attempts: 0, expires_at: expiresAt,
                used_at: null, consumed_reason: null,
            });
            return { rowCount: 1 };
        }
        if (text.startsWith('SELECT user_id FROM login_step_up_challenges')) {
            const row = challenges.get(params[0].toString('hex'));
            return { rows: row ? [{ user_id: row.user_id }] : [] };
        }
        if (text.startsWith('SELECT id, user_id, code_hash') || text.startsWith('SELECT id, password_hash, expires_at')) {
            const row = challenges.get(params[0].toString('hex'));
            return { rows: row ? [{ ...row }] : [] };
        }
        if (text.startsWith('UPDATE login_step_up_challenges SET used_at')) {
            for (const row of challenges.values()) {
                if (row.id === params[0]) {
                    row.used_at = new Date();
                    row.consumed_reason = text.includes("'used'") ? 'used' : 'superseded';
                }
            }
            return { rowCount: 1 };
        }
        if (text.startsWith('UPDATE login_step_up_challenges SET attempts')) {
            for (const row of challenges.values()) {
                if (row.id === params[0]) {
                    row.attempts = params[1];
                    if (text.includes('attempts_exceeded')) {
                        row.used_at = new Date();
                        row.consumed_reason = 'attempts_exceeded';
                    }
                }
            }
            return { rowCount: 1 };
        }
        if (text.startsWith('INSERT INTO auth_sessions')) {
            sessions.push(params);
            return { rowCount: 1 };
        }
        if (text.startsWith('INSERT INTO auth_refresh_tokens')) return { rowCount: 1 };
        if (text.startsWith('INSERT INTO security_events')) {
            audits.push(params[0]);
            return { rowCount: 1 };
        }
        throw new Error(`unexpected query: ${text}`);
    };
    return {
        user, challenges, devices, audits, sessions, query,
        connect: async () => ({ query, release: () => {} }),
    };
}

test('isKnownDevice: known, unseen, and uncheckable (null fails closed)', async () => {
    const db = fakeDb();
    const key = computeDeviceKey('203.0.113.7', 'SyntheticAgent/1.0', SECRETS.RATE_LIMIT_KEY_SECRET);
    assert.equal(await isKnownDevice(db, 7, '203.0.113.7', 'SyntheticAgent/1.0'), false);
    db.devices.add(`7:${key.toString('hex')}`);
    assert.equal(await isKnownDevice(db, 7, '203.0.113.7', 'SyntheticAgent/1.0'), true);
    assert.equal(await isKnownDevice(db, 7, '', 'SyntheticAgent/1.0'), null);
    assert.equal(await isKnownDevice(db, 'x', '203.0.113.7', 'SyntheticAgent/1.0'), null);
    const broken = { connect: async () => { throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' }); } };
    assert.equal(await isKnownDevice(broken, 7, '203.0.113.7', 'SyntheticAgent/1.0'), null);
});

test('issue + verify: correct code issues a session exactly once', async () => {
    const db = fakeDb();
    const issued = await stepUp.issueStepUpChallenge(db, 7, 'verified-hash');
    assert.ok(isValidStepUpTokenFormat(issued.challenge));
    assert.ok(isValidStepUpCodeFormat(issued.code));
    // Only hashes are stored.
    const [row] = db.challenges.values();
    assert.ok(Buffer.isBuffer(row.token_hash) && Buffer.isBuffer(row.code_hash));
    assert.ok(!row.code_hash.toString('utf8').includes(issued.code));

    const result = await stepUp.verifyStepUpChallenge(db, issued.challenge, issued.code);
    assert.equal(result.ok, true);
    assert.equal(result.userId, 7);
    assert.ok(result.session.token && result.session.refresh);
    assert.equal(db.sessions.length, 1);
    assert.deepEqual(db.audits, ['login.step_up_verified', 'login.success']);

    // Replay is a generic failure and issues nothing.
    assert.deepEqual(await stepUp.verifyStepUpChallenge(db, issued.challenge, issued.code), { ok: false });
    assert.equal(db.sessions.length, 1);
});

test('issue refuses a credential that changed since verification', async () => {
    const db = fakeDb();
    assert.equal(await stepUp.issueStepUpChallenge(db, 7, 'stale-hash'), null);
    assert.equal(db.challenges.size, 0);
});

test('wrong codes count attempts and the cap consumes the challenge', async () => {
    const db = fakeDb();
    const issued = await stepUp.issueStepUpChallenge(db, 7, 'verified-hash');
    const wrong = issued.code === '000000' ? '000001' : '000000';
    for (let i = 0; i < STEP_UP_MAX_ATTEMPTS; i++) {
        assert.deepEqual(await stepUp.verifyStepUpChallenge(db, issued.challenge, wrong), { ok: false });
    }
    const [row] = db.challenges.values();
    assert.equal(row.attempts, STEP_UP_MAX_ATTEMPTS);
    assert.equal(row.consumed_reason, 'attempts_exceeded');
    // Even the right code is dead now.
    assert.deepEqual(await stepUp.verifyStepUpChallenge(db, issued.challenge, issued.code), { ok: false });
    assert.equal(db.sessions.length, 0);
    assert.equal(db.audits.filter((kind) => kind === 'login.step_up_failed').length, STEP_UP_MAX_ATTEMPTS);
});

test('a password change after issuance kills the challenge', async () => {
    const db = fakeDb();
    const issued = await stepUp.issueStepUpChallenge(db, 7, 'verified-hash');
    db.user.password_hash = 'reset-hash';
    assert.deepEqual(await stepUp.verifyStepUpChallenge(db, issued.challenge, issued.code), { ok: false });
    const [row] = db.challenges.values();
    assert.equal(row.consumed_reason, 'superseded');
    assert.equal(db.sessions.length, 0);
});

test('expired and unknown challenges fail generically', async () => {
    const db = fakeDb();
    const issued = await stepUp.issueStepUpChallenge(db, 7, 'verified-hash');
    const [row] = db.challenges.values();
    row.expires_at = new Date(Date.now() - 1000);
    assert.deepEqual(await stepUp.verifyStepUpChallenge(db, issued.challenge, issued.code), { ok: false });
    const unknown = generateStepUpToken().token;
    assert.deepEqual(await stepUp.verifyStepUpChallenge(db, unknown, '123456'), { ok: false });
});

test('reissue supersedes: only the newest challenge is live', async () => {
    const db = fakeDb();
    const first = await stepUp.issueStepUpChallenge(db, 7, 'verified-hash');
    const second = await stepUp.issueStepUpChallenge(db, 7, 'verified-hash');
    assert.equal(db.challenges.size, 1);
    assert.deepEqual(await stepUp.verifyStepUpChallenge(db, first.challenge, first.code), { ok: false });
    assert.equal((await stepUp.verifyStepUpChallenge(db, second.challenge, second.code)).ok, true);
});

test('resend supersedes and returns a fresh challenge + code', async () => {
    const db = fakeDb();
    const issued = await stepUp.issueStepUpChallenge(db, 7, 'verified-hash');
    const resent = await stepUp.resendStepUpChallenge(db, issued.challenge);
    assert.ok(resent.challenge !== issued.challenge);
    assert.equal(resent.email, db.user.email);
    assert.equal(db.challenges.size, 1);
    assert.deepEqual(await stepUp.verifyStepUpChallenge(db, issued.challenge, issued.code), { ok: false });
    assert.equal((await stepUp.verifyStepUpChallenge(db, resent.challenge, resent.code)).ok, true);
    // A consumed challenge cannot be resent.
    assert.equal(await stepUp.resendStepUpChallenge(db, resent.challenge), null);
});

test('cancel removes an unconsumed challenge', async () => {
    const db = fakeDb();
    const issued = await stepUp.issueStepUpChallenge(db, 7, 'verified-hash');
    await stepUp.cancelStepUpChallenge(db, issued.challenge);
    assert.equal(db.challenges.size, 0);
    assert.deepEqual(await stepUp.verifyStepUpChallenge(db, issued.challenge, issued.code), { ok: false });
});
