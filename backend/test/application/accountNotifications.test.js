const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const bcrypt = require('bcrypt');
const { contextFromEnvironment, createTestPool } = require('../helpers/application-database');
const { startBackend } = require('../helpers/backend-instance');
const crypto = require('node:crypto');
const { generateTotpCode, generateTotpCodeForStep } = require('../../src/utils/mfaTotp');
const { hashPasswordResetToken } = require('../../src/utils/passwordReset');

// Synthetic MFA key for the disposable worker only (forwarded by
// backend-instance under test isolation, mirroring mfa.test.js).
process.env.MFA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

const context = contextFromEnvironment(); // Fail before any connection if run directly.
const PASSWORD = 'synthetic-notify-password';

// The delivery stub stands in for Resend. The worker receives its
// loopback URL through RESEND_API_BASE_URL, which it honors only
// because it runs isolated; production always uses api.resend.com.
let stubMode = 'ok'; // 'ok' | 'fail'
const delivered = [];
// Every send attempt, including provider failures, so a test whose
// send dispatches after the response can wait for the attempt to
// land before restoring stubMode.
const attempted = [];
let database;
let worker;
let stub;
let stubUrl;
let emailCounter = 0;

test.before(async () => {
    database = await createTestPool(context);
    stub = http.createServer((req, res) => {
        res.on('error', () => {});
        // HIBP k-anonymity range lookup: empty body = not breached.
        // Password change/reset screen against it; no test ever calls
        // the real api.pwnedpasswords.com.
        if (req.method === 'GET' && /^\/[0-9A-F]{5}$/.test(req.url)) {
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            res.end('');
            return;
        }
        if (req.method !== 'POST' || req.url !== '/emails') {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'not found' }));
            return;
        }
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            const payload = JSON.parse(body);
            attempted.push({ to: payload.to, subject: payload.subject });
            if (stubMode === 'fail') {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'synthetic provider failure' }));
                return;
            }
            delivered.push({ to: payload.to, subject: payload.subject, html: payload.html, text: payload.text });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ id: 'synthetic-resend-id' }));
        });
    });
    await new Promise(resolve => stub.listen(0, '127.0.0.1', resolve));
    stubUrl = `http://127.0.0.1:${stub.address().port}`;
    process.env.RESEND_API_BASE_URL = stubUrl;
    process.env.HIBP_API_BASE_URL = stubUrl;
    worker = await startBackend(context);
    await database.pool.query('DELETE FROM rate_limit_attempts');
});
test.beforeEach(async () => {
    await database.pool.query('DELETE FROM rate_limit_attempts');
});
test.after(async () => {
    if (worker) await worker.stop();
    if (database) await database.close();
    if (stub) await new Promise(resolve => stub.close(resolve));
    delete process.env.RESEND_API_BASE_URL;
    delete process.env.HIBP_API_BASE_URL;
});

async function post(path, body, headers = {}) {
    const response = await fetch(`${worker.url}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
    });
    const text = await response.text();
    return { status: response.status, json: text ? JSON.parse(text) : null };
}
function freshEmail(tag) {
    emailCounter += 1;
    // Prefixed so addresses never collide with the other application
    // test files, which share this database and use the same tags.
    return `notify-${tag}-${emailCounter}@example.invalid`;
}
async function seedUser(email) {
    const hash = await bcrypt.hash(PASSWORD, 4);
    const result = await database.pool.query(
        'INSERT INTO users(email, password_hash, first_name, last_name, email_verified_at) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [email, hash, 'Test', 'User', new Date()]);
    return result.rows[0].id;
}
function deliveredTo(email) {
    return delivered.filter((message) => message.to === email);
}

test('a synthetic new-device login delivers the new-device email, and only once', async () => {
    const email = freshEmail('first');
    await seedUser(email);
    const first = await post('/api/auth/login', { email, password: PASSWORD }, { 'User-Agent': 'NotifyTest/1.0' });
    assert.equal(first.status, 200);
    const messages = deliveredTo(email);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].subject, 'New sign-in to your Gnosis account');
    assert.match(messages[0].text, /A new device signed in to your Gnosis account at /);
    assert.match(messages[0].text, /If this was you, you don't need to do anything\./);
    assert.ok(messages[0].text.includes('https://frontend.example.invalid/forgot-password'));
    assert.ok(messages[0].html.includes('https://frontend.example.invalid/forgot-password'));
    // Content policy: no raw IP, no user-agent, no token, no password.
    const combined = `${messages[0].subject}\n${messages[0].html}\n${messages[0].text}`;
    assert.ok(!combined.includes('127.0.0.1'));
    assert.ok(!combined.includes('NotifyTest'));
    assert.ok(!/token|password_hash/i.test(combined));
});

test('a login from a known device delivers no further email', async () => {
    const email = freshEmail('known');
    await seedUser(email);
    const first = await post('/api/auth/login', { email, password: PASSWORD }, { 'User-Agent': 'NotifyTest/1.0' });
    assert.equal(first.status, 200);
    assert.equal(deliveredTo(email).length, 1);
    const second = await post('/api/auth/login', { email, password: PASSWORD }, { 'User-Agent': 'NotifyTest/1.0' });
    assert.equal(second.status, 200);
    assert.equal(deliveredTo(email).length, 1, 'a known device must not re-notify');
});

test('a login from a second new device delivers a second email', async () => {
    const email = freshEmail('second');
    await seedUser(email);
    const first = await post('/api/auth/login', { email, password: PASSWORD }, { 'User-Agent': 'NotifyTest/1.0' });
    assert.equal(first.status, 200);
    const second = await post('/api/auth/login', { email, password: PASSWORD }, { 'User-Agent': 'NotifyTest/2.0' });
    assert.equal(second.status, 200);
    assert.equal(deliveredTo(email).length, 2);
});

test('a provider failure keeps the login at 200 and delivers nothing', async () => {
    const email = freshEmail('fail');
    await seedUser(email);
    stubMode = 'fail';
    try {
        const first = await post('/api/auth/login', { email, password: PASSWORD }, { 'User-Agent': 'NotifyTest/1.0' });
        assert.equal(first.status, 200, 'a failed notification must never break login');
        assert.equal(deliveredTo(email).length, 0);
    } finally {
        stubMode = 'ok';
    }
    // The device was still recorded, so a later login from the same
    // device is known — and still delivers nothing new.
    const second = await post('/api/auth/login', { email, password: PASSWORD }, { 'User-Agent': 'NotifyTest/1.0' });
    assert.equal(second.status, 200);
    assert.equal(deliveredTo(email).length, 0);
});

function subjectsTo(email) {
    return deliveredTo(email).map((message) => message.subject);
}
// The reset-completion notice dispatches after the response, so
// delivery assertions wait for the loopback stub.
async function waitDeliveredTo(email, atLeast) {
    const deadline = Date.now() + 5000;
    while (deliveredTo(email).length < atLeast && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return deliveredTo(email);
}
async function waitAttemptedTo(email, atLeast) {
    const deadline = Date.now() + 5000;
    const count = () => attempted.filter((message) => message.to === email).length;
    while (count() < atLeast && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return attempted.filter((message) => message.to === email);
}
async function seedResetToken(userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    await database.pool.query(
        "INSERT INTO password_reset_tokens(user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')",
        [userId, hashPasswordResetToken(token)]);
    return token;
}
async function loginToken(email) {
    const login = await post('/api/auth/login', { email, password: PASSWORD }, { 'User-Agent': 'NotifyTest/1.0' });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    return login.json.token;
}

test('a password change delivers the password-changed email; provider failure keeps 200', async () => {
    const email = freshEmail('pwchange');
    await seedUser(email);
    const token = await loginToken(email);
    const changed = await post('/api/auth/change-password',
        { currentPassword: PASSWORD, newPassword: 'synthetic-notify-replacement' },
        { Authorization: `Bearer ${token}` });
    assert.equal(changed.status, 200, JSON.stringify(changed.json));
    assert.deepEqual(subjectsTo(email).filter((s) => s.includes('password was changed')),
        ['Your Gnosis password was changed']);
    const message = deliveredTo(email).find((m) => m.subject.includes('password was changed'));
    assert.ok(!`${message.html}\n${message.text}`.includes('synthetic-notify-replacement'));
    // Provider failure: the change still succeeds, nothing delivered.
    stubMode = 'fail';
    try {
        const again = await post('/api/auth/change-password',
            { currentPassword: 'synthetic-notify-replacement', newPassword: 'synthetic-notify-final-pass' },
            { Authorization: `Bearer ${token}` });
        assert.equal(again.status, 200, 'a failed notification must never break password change');
    } finally {
        stubMode = 'ok';
    }
    assert.equal(subjectsTo(email).filter((s) => s.includes('password was changed')).length, 1);
});

test('MFA enrol, recovery regeneration, recovery-code login, and disable each deliver their email', async () => {
    const email = freshEmail('mfa');
    await seedUser(email);
    const token = await loginToken(email);
    const auth = { Authorization: `Bearer ${token}` };
    const started = await post('/api/auth/mfa/enroll', {}, auth);
    assert.equal(started.status, 200, JSON.stringify(started.json));
    const secret = started.json.secret;
    const confirmed = await post('/api/auth/mfa/enroll/confirm',
        { code: await generateTotpCodeForStep(secret, -1) }, auth);
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.json));
    const recoveryCodes = confirmed.json.recoveryCodes;
    assert.ok(subjectsTo(email).includes('Two-factor authentication was turned on for your Gnosis account'));

    const regenerated = await post('/api/auth/mfa/recovery-codes/regenerate',
        { password: PASSWORD, code: await generateTotpCode(secret) }, auth);
    assert.equal(regenerated.status, 200, JSON.stringify(regenerated.json));
    assert.ok(subjectsTo(email).includes('New recovery codes were created for your Gnosis account'));
    const freshCodes = regenerated.json.recoveryCodes;

    // Recovery-code login: password step returns the MFA challenge.
    const challenged = await post('/api/auth/login', { email, password: PASSWORD }, { 'User-Agent': 'NotifyTest/1.0' });
    assert.equal(challenged.status, 401);
    assert.equal(challenged.json.code, 'MFA_REQUIRED');
    const verified = await post('/api/auth/mfa/verify',
        { challenge: challenged.json.challenge, code: freshCodes[0] });
    assert.equal(verified.status, 200, JSON.stringify(verified.json));
    assert.ok(subjectsTo(email).includes('A recovery code was used on your Gnosis account'));

    const disabled = await post('/api/auth/mfa/disable',
        { password: PASSWORD, code: await generateTotpCodeForStep(secret, 1) },
        { Authorization: `Bearer ${verified.json.token}` });
    assert.equal(disabled.status, 200, JSON.stringify(disabled.json));
    assert.ok(subjectsTo(email).includes('Two-factor authentication was turned off for your Gnosis account'));
    // Content policy across every delivered message: no codes/secrets.
    for (const message of deliveredTo(email)) {
        const combined = `${message.subject}\n${message.html}\n${message.text}`;
        assert.ok(!combined.includes(secret), message.subject);
        for (const code of [...recoveryCodes, ...freshCodes]) {
            assert.ok(!combined.includes(code), message.subject);
        }
    }
});

test('a successful password reset delivers the completion email once; invalid and replayed tokens deliver none', async () => {
    const email = freshEmail('pwreset');
    const userId = await seedUser(email);
    const token = await seedResetToken(userId);
    const done = await post('/api/auth/reset-password',
        { token, password: 'synthetic-notify-reset-pass' });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.deepEqual(done.json, { reset: true });
    const messages = await waitDeliveredTo(email, 1);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].subject, 'Your Gnosis password was reset');
    assert.match(messages[0].text, /Your Gnosis password was reset at /);
    assert.match(messages[0].text, /All signed-in sessions were signed out\./);
    assert.ok(messages[0].text.includes('https://frontend.example.invalid/forgot-password'));
    const combined = `${messages[0].subject}\n${messages[0].html}\n${messages[0].text}`;
    assert.ok(!combined.includes(token), 'the completion email must not carry the reset token');
    assert.ok(!combined.includes('synthetic-notify-reset-pass'));
    // Replay and unknown tokens: same generic 400, no further email.
    const replay = await post('/api/auth/reset-password',
        { token, password: 'synthetic-notify-other-pass' });
    assert.equal(replay.status, 400);
    assert.deepEqual(replay.json, { error: 'Invalid or expired password reset link.', code: 'INVALID_RESET_LINK' });
    const unknown = await post('/api/auth/reset-password',
        { token: crypto.randomBytes(32).toString('base64url'), password: 'synthetic-notify-other-pass' });
    assert.equal(unknown.status, 400);
    assert.deepEqual(unknown.json, replay.json);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(deliveredTo(email).length, 1, 'failed resets must not notify');
});

test('a completion-notification provider failure keeps the reset at 200 and the new password works', async () => {
    const email = freshEmail('pwreset-fail');
    const userId = await seedUser(email);
    const token = await seedResetToken(userId);
    stubMode = 'fail';
    try {
        const done = await post('/api/auth/reset-password',
            { token, password: 'synthetic-notify-reset-final' });
        assert.equal(done.status, 200, 'a failed notification must never break password reset');
        assert.deepEqual(done.json, { reset: true });
        // The notice dispatches after the response: keep the stub
        // failing until the attempt actually lands, or it would
        // succeed after stubMode is restored.
        const attempts = await waitAttemptedTo(email, 1);
        assert.equal(attempts.length, 1);
        assert.equal(attempts[0].subject, 'Your Gnosis password was reset');
    } finally {
        stubMode = 'ok';
    }
    assert.equal(deliveredTo(email).length, 0);
    const login = await post('/api/auth/login',
        { email, password: 'synthetic-notify-reset-final' }, { 'User-Agent': 'NotifyTest/1.0' });
    assert.equal(login.status, 200, 'the reset itself must have committed');
});
