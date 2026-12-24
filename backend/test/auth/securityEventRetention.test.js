const test = require('node:test');
const assert = require('node:assert/strict');
const { purgeSecurityEvents } = require('../../scripts/purge-security-events');

const purgeBefore = new Date('2026-01-16T00:00:00.000Z');
const maxBefore = new Date('2025-12-16T00:00:00.000Z');

function database({ owner = true, overdue = false, remaining = false, deleted = 2 } = {}) {
    const calls = [];
    const results = [
        { rows: [{ owns: owner }] },
        { rows: [{ purge_before: purgeBefore, max_before: maxBefore }] },
        { rows: [{ found: overdue }] },
        { rowCount: deleted },
        { rows: [{ found: remaining }] },
    ];
    return {
        calls,
        query: async (sql, params) => {
            calls.push({ sql, params });
            return results[calls.length - 1];
        },
    };
}

test('owner sweep uses database time, an 11-month buffer, and checks the 12-month maximum', async () => {
    const db = database();
    assert.deepEqual(await purgeSecurityEvents(db), { deleted: 2, overdueBefore: false });
    assert.match(db.calls[0].sql, /relowner.*current_user/);
    assert.match(db.calls[1].sql, /interval '11 months'/);
    assert.match(db.calls[1].sql, /interval '12 months'/);
    assert.deepEqual(db.calls[2].params, [maxBefore]);
    assert.match(db.calls[3].sql, /^DELETE FROM security_events WHERE created_at < \$1$/);
    assert.deepEqual(db.calls[3].params, [purgeBefore]);
    assert.deepEqual(db.calls[4].params, [purgeBefore]);
});

test('nonowner cannot run a security-event purge', async () => {
    const db = database({ owner: false });
    await assert.rejects(purgeSecurityEvents(db), /requires the table owner/);
    assert.equal(db.calls.length, 1);
});

test('sweep reports an already-breached maximum after deleting old rows', async () => {
    const db = database({ overdue: true });
    assert.deepEqual(await purgeSecurityEvents(db), { deleted: 2, overdueBefore: true });
    assert.equal(db.calls.length, 5);
});

test('sweep fails when expired rows remain after deletion', async () => {
    const db = database({ remaining: true });
    await assert.rejects(purgeSecurityEvents(db), /left expired rows/);
});

const fs = require('node:fs');
const path = require('node:path');
const retention = require('../../src/routes/retentionRoutes');

test('retention cron gate fails closed unless exactly enabled with a strong secret', () => {
    const saved = { ...process.env };
    try {
        delete process.env.SECURITY_EVENT_RETENTION_CRON_ENABLED;
        assert.equal(retention.retentionCronEnabled(), false);
        for (const value of ['false', 'TRUE', '1', ' true', 'yes']) {
            process.env.SECURITY_EVENT_RETENTION_CRON_ENABLED = value;
            assert.equal(retention.retentionCronEnabled(), false, value);
        }
        process.env.SECURITY_EVENT_RETENTION_CRON_ENABLED = 'true';
        assert.equal(retention.retentionCronEnabled(), true);

        const req = header => ({ get: () => header });
        delete process.env.CRON_SECRET;
        assert.equal(retention.sweepBearerMatches(req('Bearer anything')), false);
        process.env.CRON_SECRET = 'short';
        assert.equal(retention.sweepBearerMatches(req('Bearer short')), false, 'weak secret rejected');
        process.env.CRON_SECRET = 'x'.repeat(40);
        assert.equal(retention.sweepBearerMatches(req(`Bearer ${'x'.repeat(40)}`)), true);
        assert.equal(retention.sweepBearerMatches(req(`Bearer ${'y'.repeat(40)}`)), false);
        assert.equal(retention.sweepBearerMatches(req(undefined)), false);
    } finally {
        process.env = saved;
    }
    assert.equal(retention.MISSED_RUN_GAP_MS, 36 * 60 * 60 * 1000);
});

test('monitor credential is separate and read-only: cross-credential rejected both ways', () => {
    const saved = { ...process.env };
    try {
        const req = header => ({ get: () => header });
        const cron = 'c'.repeat(40);
        const health = 'h'.repeat(40);
        process.env.CRON_SECRET = cron;
        process.env.SECURITY_EVENT_RETENTION_HEALTH_SECRET = health;
        // Each credential works only on its own endpoint.
        assert.equal(retention.sweepBearerMatches(req(`Bearer ${cron}`)), true);
        assert.equal(retention.healthBearerMatches(req(`Bearer ${health}`)), true);
        // Monitor credential cannot invoke the sweep/purge.
        assert.equal(retention.sweepBearerMatches(req(`Bearer ${health}`)), false);
        // Scheduler credential cannot use the health endpoint.
        assert.equal(retention.healthBearerMatches(req(`Bearer ${cron}`)), false);
        // Health secret fail-closed: missing, short, wrong, absent header.
        delete process.env.SECURITY_EVENT_RETENTION_HEALTH_SECRET;
        assert.equal(retention.healthBearerMatches(req(`Bearer ${health}`)), false);
        process.env.SECURITY_EVENT_RETENTION_HEALTH_SECRET = 'short';
        assert.equal(retention.healthBearerMatches(req('Bearer short')), false, 'weak health secret rejected');
        process.env.SECURITY_EVENT_RETENTION_HEALTH_SECRET = health;
        assert.equal(retention.healthBearerMatches(req(`Bearer ${'z'.repeat(40)}`)), false);
        assert.equal(retention.healthBearerMatches(req(undefined)), false);
        // Route wiring: sweep handler uses sweep gate, health uses health gate.
        const route = fs.readFileSync(path.join(__dirname,
            '../../src/routes/retentionRoutes.js'), 'utf8');
        assert.match(route, /security-event-retention", retentionRateLimit,[\s\S]*?!sweepBearerMatches\(req\)/);
        assert.match(route, /security-event-retention\/health", retentionRateLimit,[\s\S]*?!healthBearerMatches\(req\)/);
    } finally {
        process.env = saved;
    }
});

test('retention migration is execute-only, definer-scoped, and records runs', () => {
    const sql = fs.readFileSync(path.join(__dirname,
        '../../../database/migrations/app/20261218000000_security-event-retention.sql'), 'utf8');
    assert.match(sql, /SECURITY DEFINER/);
    assert.match(sql, /interval '11 months'/);
    assert.match(sql, /interval '12 months'/);
    assert.match(sql, /REVOKE ALL ON FUNCTION purge_security_events\(\) FROM PUBLIC/);
    // No callable anonymize function: de-identification is trigger-only,
    // so the runtime role cannot anonymize arbitrary user ids.
    assert.doesNotMatch(sql, /anonymize_security_events\(p_user_id/);
    assert.match(sql, /CREATE TRIGGER users_anonymize_security_events\s+BEFORE DELETE ON users/);
    assert.match(sql, /UPDATE security_events SET user_id = NULL WHERE user_id = OLD\.id/);
    assert.match(sql, /REVOKE ALL ON FUNCTION anonymize_deleted_user_security_events\(\) FROM PUBLIC/);
    assert.doesNotMatch(sql, /GRANT .* ON security_events/);
    // Vercel Schedules (not legacy Cron, which is Production-only):
    // static path schedule, daily, GET, UTC.
    const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, '../../vercel.json'), 'utf8'));
    assert.equal(vercel.crons, undefined);
    assert.deepEqual(vercel.schedules, {
        'security-event-retention': {
            schedule: '17 3 * * *', timezone: 'UTC',
            path: '/api/internal/security-event-retention', requestMethod: 'GET',
        },
        'legal-evidence-retention': {
            schedule: '47 3 * * *', timezone: 'UTC',
            path: '/api/internal/legal-evidence-retention', requestMethod: 'GET',
        },
        // Phase 5 PR 3: ships not activated (env gate defaults off).
        'data-integrity': {
            schedule: '17 4 * * *', timezone: 'UTC',
            path: '/api/internal/data-integrity', requestMethod: 'GET',
        },
        // Phase 7 Req 3: ships not activated (env gate defaults off).
        'refresh-reuse': {
            schedule: '47 4 * * *', timezone: 'UTC',
            path: '/api/internal/refresh-reuse', requestMethod: 'GET',
        },
    });
});

test('operator attribution migration adds actor/count and strips either identifier', () => {
    const sql = fs.readFileSync(path.join(__dirname,
        '../../../database/migrations/app/20261227000000_operator-attribution.sql'), 'utf8');
    assert.match(sql, /ADD COLUMN actor_user_id INTEGER/);
    assert.match(sql, /ADD COLUMN event_count INTEGER/);
    assert.match(sql, /CHECK \(actor_user_id IS NULL OR actor_user_id > 0\)/);
    assert.match(sql, /CHECK \(event_count IS NULL OR event_count >= 0\)/);
    assert.match(sql, /WHERE user_id = OLD\.id OR actor_user_id = OLD\.id/);
    assert.match(sql, /REVOKE ALL ON FUNCTION anonymize_deleted_user_security_events\(\) FROM PUBLIC/);
    assert.doesNotMatch(sql, /GRANT .* ON security_events/);
    assert.doesNotMatch(sql, /REFERENCES users/);
});

const { sendRetentionAlert } = require('../../src/utils/retentionAlerts');
const { POLICIES } = require('../../src/utils/rateLimit');

test('retention endpoint rate limit policy is 10/hour/IP (CodeQL evidence)', () => {
    assert.deepEqual(POLICIES.retention_ip, { windowMs: 60 * 60 * 1000, limit: 10 });
    const route = fs.readFileSync(path.join(__dirname,
        '../../src/routes/retentionRoutes.js'), 'utf8');
    // Limiter middleware runs before both handlers; bearer gate inside.
    assert.match(route, /router\.get\("\/security-event-retention", retentionRateLimit,/);
    assert.match(route, /router\.get\("\/security-event-retention\/health", retentionRateLimit,/);
});

test('retention alert email is sanitized and addressed to the ops mailbox', async () => {
    let captured;
    const fetchImpl = async (url, options) => {
        captured = { url, body: JSON.parse(options.body) };
        return { ok: true };
    };
    const env = { RESEND_API_KEY: 'test-key', EMAIL_FROM: 'Gnosis <alerts@example.invalid>' };
    const result = await sendRetentionAlert('missed-run', { fetchImpl, env });
    assert.equal(result.sent, true);
    assert.deepEqual(captured.body.to, ['studygnosis.general@gmail.com']);
    assert.match(captured.body.subject, /missed-run/);
    assert.doesNotMatch(captured.body.text, /user_id|Bearer|test-key/);
    // D1 regression: EMAIL_FROM unset falls back to DEFAULT_EMAIL_FROM.
    const fallback = await sendRetentionAlert('missed-run',
        { fetchImpl, env: { RESEND_API_KEY: 'test-key' } });
    assert.equal(fallback.sent, true);
    assert.equal(captured.body.from, 'Gnosis <noreply@mail.studygnosis.com>');
    // Unconfigured email never throws and reports not-configured.
    assert.deepEqual(await sendRetentionAlert('overdue', { fetchImpl, env: {} }),
        { sent: false, reason: 'not-configured' });
    assert.deepEqual(await sendRetentionAlert('bogus', { fetchImpl, env }),
        { sent: false, reason: 'unknown-kind' });
});
