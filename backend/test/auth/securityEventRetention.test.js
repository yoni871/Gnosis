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
