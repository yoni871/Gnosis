const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const { diagnoseSecret, decodeSecret } = require('../../src/utils/secretStrength');
const { logSecretValidationResults } = require('../../src/utils/secretDiagnostics');
const { testEnvironment } = require('../../scripts/test');

const backendDir = path.join(__dirname, '..', '..');

// TEMPORARY diagnostic for the Preview startup outage (Item #3, PR #375).
// These tests pin the contract Yonatan set: field names, check names, and
// pass/fail ONLY — never a secret value, length, hash, byte content, or
// connection string — and only on Preview (VERCEL_ENV=preview). They use
// synthetic secrets only; no real credential ever appears here.

const ALL_CHECKS = ['present', 'notPlaceholder', 'canonicalEncoding', 'minBytes', 'distinctBytes', 'notAllPrintable', 'noShortPeriod'];

function allPass(results) {
    return ALL_CHECKS.every(check => results[check] === true);
}

test('diagnoseSecret passes every check for canonical 32-byte values', () => {
    const jwt = randomBytes(32);
    const rate = randomBytes(32);
    assert.deepEqual(diagnoseSecret(jwt.toString('hex')), Object.fromEntries(ALL_CHECKS.map(check => [check, true])));
    assert.equal(allPass(diagnoseSecret(rate.toString('base64url'))), true);
});

test('diagnoseSecret attributes each failure to the check that failed', () => {
    assert.equal(diagnoseSecret(undefined).present, false);
    assert.equal(diagnoseSecret('').present, false);
    assert.equal(diagnoseSecret('test-secret-value-1234567890').notPlaceholder, false);
    // 42 base64url chars decode to 31 bytes: canonical, but too short.
    assert.equal(diagnoseSecret('A'.repeat(42)).canonicalEncoding, true);
    assert.equal(diagnoseSecret('A'.repeat(42)).minBytes, false);
    // 43 base64url chars decode to 32 bytes of one repeated byte.
    assert.equal(diagnoseSecret('A'.repeat(43)).minBytes, true);
    assert.equal(diagnoseSecret('A'.repeat(43)).distinctBytes, false);
    // 32 printable ASCII bytes, encoded: distinct enough, but all printable.
    const printable = Buffer.from('A'.repeat(32)).toString('base64url');
    assert.equal(diagnoseSecret(printable).notAllPrintable, false);
    // Hex of a 4-byte block repeated: short repeating period.
    assert.equal(diagnoseSecret(Buffer.from('abcd'.repeat(8)).toString('hex')).noShortPeriod, false);
    // Trailing padding breaks the canonical round-trip.
    assert.equal(diagnoseSecret('A'.repeat(43) + '=').canonicalEncoding, false);
});

test('decodeSecret round-trips canonical encodings and rejects the rest', () => {
    const bytes = randomBytes(32);
    assert.equal(decodeSecret(bytes.toString('hex')).equals(bytes), true);
    assert.equal(decodeSecret(bytes.toString('base64url')).equals(bytes), true);
    assert.equal(decodeSecret('A'.repeat(43) + '='), null);
    assert.equal(decodeSecret('not canonical!'), null);
    assert.equal(decodeSecret(undefined), null);
});

function captureStderr(fn) {
    const lines = [];
    const original = console.error;
    console.error = (...args) => { lines.push(args.join(' ')); };
    try {
        fn();
    } finally {
        console.error = original;
    }
    return lines;
}

function withEnv(extra, fn) {
    const saved = {};
    for (const key of Object.keys(extra)) {
        saved[key] = process.env[key];
        if (extra[key] === undefined) delete process.env[key];
        else process.env[key] = extra[key];
    }
    try {
        return fn();
    } finally {
        for (const key of Object.keys(extra)) {
            if (saved[key] === undefined) delete process.env[key];
            else process.env[key] = saved[key];
        }
    }
}

const DIAGNOSTIC_LINE = /^secret-diagnostic (JWT_SECRET|RATE_LIMIT_KEY_SECRET) (present|notPlaceholder|canonicalEncoding|minBytes|distinctBytes|notAllPrintable|noShortPeriod): (pass|fail)$/;

test('logSecretValidationResults logs only whitelisted field/check/pass-fail lines on Preview', () => {
    const bytes = randomBytes(32);
    const jwtHex = bytes.toString('hex');
    const rateB64 = bytes.toString('base64url');
    const lines = withEnv({ VERCEL_ENV: 'preview', JWT_SECRET: jwtHex, RATE_LIMIT_KEY_SECRET: rateB64 }, () => captureStderr(logSecretValidationResults));
    // Header + 7 lines per field + distinctness line.
    assert.equal(lines.length, 16, lines.join('\n'));
    assert.ok(lines[0].startsWith('secret-diagnostic startup validation failed'), lines[0]);
    for (const line of lines.slice(1, 15)) assert.match(line, DIAGNOSTIC_LINE, line);
    assert.equal(lines[15], 'secret-diagnostic secrets-distinct: fail');
    // Identical decoded bytes: every per-field check passes, distinctness fails.
    for (const field of ['JWT_SECRET', 'RATE_LIMIT_KEY_SECRET']) {
        for (const check of ALL_CHECKS) {
            assert.ok(lines.includes(`secret-diagnostic ${field} ${check}: pass`), `${field} ${check}`);
        }
    }
    // No value material anywhere in the output, not even a fragment.
    const joined = lines.join('\n');
    assert.ok(!joined.includes(jwtHex), joined);
    assert.ok(!joined.includes(rateB64), joined);
    assert.ok(!joined.includes(jwtHex.slice(0, 16)), joined);
    assert.ok(!joined.includes(rateB64.slice(0, 16)), joined);
});

test('logSecretValidationResults is silent outside Preview', () => {
    for (const vercelEnv of [undefined, 'production', 'development']) {
        const lines = withEnv({ VERCEL_ENV: vercelEnv, JWT_SECRET: 'x'.repeat(64), RATE_LIMIT_KEY_SECRET: 'y'.repeat(64) }, () => captureStderr(logSecretValidationResults));
        assert.equal(lines.length, 0, `VERCEL_ENV=${vercelEnv}: ${lines.join('\n')}`);
    }
});

function childEnv(extra) {
    const env = testEnvironment();
    for (const [key, value] of Object.entries(extra)) {
        if (value === undefined) delete env[key];
        else env[key] = value;
    }
    return env;
}

test('serverless app import logs the failing check on Preview and stays generic otherwise', () => {
    const jwt = 'too-short';
    const rate = require('../helpers/syntheticSecrets').RATE_LIMIT_KEY_SECRET;
    const preview = spawnSync(process.execPath, ['-e', "require('./src/app')"], {
        cwd: backendDir, encoding: 'utf8',
        env: childEnv({ NODE_ENV: 'production', VERCEL_ENV: 'preview', JWT_SECRET: jwt, RATE_LIMIT_KEY_SECRET: rate }),
    });
    assert.notEqual(preview.status, 0);
    assert.ok(preview.stderr.includes('secret-diagnostic JWT_SECRET minBytes: fail'), preview.stderr);
    assert.ok(preview.stderr.includes('secret-diagnostic JWT_SECRET present: pass'), preview.stderr);
    assert.ok(preview.stderr.includes('Server configuration error'), preview.stderr);
    assert.ok(!preview.stderr.includes(jwt), preview.stderr);

    const plain = spawnSync(process.execPath, ['-e', "require('./src/app')"], {
        cwd: backendDir, encoding: 'utf8',
        env: childEnv({ NODE_ENV: 'production', JWT_SECRET: jwt, RATE_LIMIT_KEY_SECRET: rate }),
    });
    assert.notEqual(plain.status, 0);
    assert.ok(plain.stderr.includes('Server configuration error'), plain.stderr);
    assert.ok(!plain.stderr.includes('secret-diagnostic'), plain.stderr);
    assert.ok(!plain.stderr.includes(jwt), plain.stderr);
});

test('serverless app import reports identical secrets as a distinctness failure on Preview', () => {
    const same = require('../helpers/syntheticSecrets').JWT_SECRET;
    const result = spawnSync(process.execPath, ['-e', "require('./src/app')"], {
        cwd: backendDir, encoding: 'utf8',
        env: childEnv({ NODE_ENV: 'production', VERCEL_ENV: 'preview', JWT_SECRET: same, RATE_LIMIT_KEY_SECRET: same }),
    });
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.includes('secret-diagnostic secrets-distinct: fail'), result.stderr);
    assert.ok(result.stderr.includes('secret-diagnostic JWT_SECRET minBytes: pass'), result.stderr);
    assert.ok(!result.stderr.includes(same), result.stderr);
});

test('server.js logs the failing check on Preview before exiting', async () => {
    const jwt = 'too-short';
    const rate = require('../helpers/syntheticSecrets').RATE_LIMIT_KEY_SECRET;
    const child = spawn(process.execPath, ['src/server.js'], {
        cwd: backendDir, env: childEnv({ NODE_ENV: 'production', VERCEL_ENV: 'preview', JWT_SECRET: jwt, RATE_LIMIT_KEY_SECRET: rate }),
    });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    const code = await new Promise(resolve => child.once('exit', resolve));
    assert.notEqual(code, 0);
    assert.ok(stderr.includes('secret-diagnostic JWT_SECRET minBytes: fail'), stderr);
    assert.ok(stderr.includes('Server configuration error'), stderr);
    assert.ok(!stderr.includes(jwt), stderr);
});
