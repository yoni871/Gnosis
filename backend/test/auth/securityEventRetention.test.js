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
        assert.equal(retention.bearerMatches(req('Bearer anything')), false);
        process.env.CRON_SECRET = 'short';
        assert.equal(retention.bearerMatches(req('Bearer short')), false, 'weak secret rejected');
        process.env.CRON_SECRET = 'x'.repeat(40);
        assert.equal(retention.bearerMatches(req(`Bearer ${'x'.repeat(40)}`)), true);
        assert.equal(retention.bearerMatches(req(`Bearer ${'y'.repeat(40)}`)), false);
        assert.equal(retention.bearerMatches(req(undefined)), false);
    } finally {
        process.env = saved;
    }
    assert.equal(retention.MISSED_RUN_GAP_MS, 36 * 60 * 60 * 1000);
});

test('retention migration is execute-only, definer-scoped, and records runs', () => {
    const sql = fs.readFileSync(path.join(__dirname,
        '../../../database/migrations/app/20261218000000_security-event-retention.sql'), 'utf8');
    assert.match(sql, /SECURITY DEFINER/);
    assert.match(sql, /interval '11 months'/);
    assert.match(sql, /interval '12 months'/);
    assert.match(sql, /REVOKE ALL ON FUNCTION purge_security_events\(\) FROM PUBLIC/);
    assert.match(sql, /REVOKE ALL ON FUNCTION anonymize_security_events\(INTEGER\) FROM PUBLIC/);
    assert.match(sql, /UPDATE security_events SET user_id = NULL WHERE user_id = p_user_id/);
    assert.doesNotMatch(sql, /GRANT .* ON security_events/);
    const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, '../../vercel.json'), 'utf8'));
    assert.deepEqual(vercel.crons, [{ path: '/api/internal/security-event-retention', schedule: '17 3 * * *' }]);
});
