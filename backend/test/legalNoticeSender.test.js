const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { assertApprovedNotice, noticeSubjectRef, sendLegalNotice } = require('../src/services/legalNoticeSender');

const effectiveAt = '2099-03-01T00:00:00Z';
const noticeAt = '2026-01-01T00:00:00Z';
const plan = { kind: 'privacy', version: 'approved-v2', effectiveAt, noticeAt,
    channels: ['website', 'email'], ownerApprovalRef: 'owner-review-1' };
const records = [{ kind: 'privacy', version: 'approved-v2', status: 'effective', effectiveAt }];
const published = { kind: 'privacy', version: 'approved-v2', effectiveAt, noticeAt,
    ownerApprovalRef: 'owner-review-1', website: true, email: true };
const subjectKey = 'a'.repeat(64);

test('operator CLI is closed by default before reading a plan or connecting to a database', () => {
    const result = spawnSync(process.execPath,
        [path.resolve(__dirname, '../scripts/send-legal-notice.js'), '/nonexistent-plan.json'],
        { env: { PATH: process.env.PATH }, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /delivery stopped/);
    assert.doesNotMatch(result.stderr, /ENOENT|nonexistent-plan/);
});

test('draft, mismatched banner, and missing approval fail before delivery', () => {
    assert.throws(() => assertApprovedNotice(plan, [{ ...records[0], status: 'draft' }], published));
    assert.throws(() => assertApprovedNotice(plan, records, { ...published, version: 'other' }));
    assert.throws(() => assertApprovedNotice({ ...plan, ownerApprovalRef: '' }, records, published));
    assert.throws(() => noticeSubjectRef(1, 'short'));
});

test('ordinary notice cannot be sent with less than 30 days remaining', () => {
    const late = { ...plan, effectiveAt: new Date(Date.now() + 20 * 86400000).toISOString() };
    assert.throws(() => assertApprovedNotice(late,
        [{ ...records[0], effectiveAt: late.effectiveAt }],
        { ...published, effectiveAt: late.effectiveAt }), /30 days/);
});

test('operator sender records website and per-user email evidence; rerun skips sent recipients', async () => {
    const evidence = [];
    const sentTo = [];
    const client = {
        async query(sql, args = []) {
            if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
            if (sql.includes('pg_advisory_unlock')) return { rows: [] };
            if (sql.includes('SELECT u.id')) return { rows: [
                { id: 1, email: 'first@example.invalid' }, { id: 2, email: 'legacy@example.invalid' }], rowCount: 2 };
            if (sql.includes('FROM legal_notice_evidence')) {
                const match = evidence.some((entry) => entry[0] === args[0] && entry[1] === args[1]
                    && entry[2] === (args.length === 3 ? 'email' : 'website')
                    && (args.length !== 3 || entry[3] === args[2])
                    && (args.length === 3 ? entry[4] === 'sent' : entry[4] === 'published'));
                return { rowCount: match ? 1 : 0, rows: match ? [{ delivery_status: args.length === 3 ? 'sent' : 'published' }] : [] };
            }
            if (sql.includes('record_legal_notice_evidence')) { evidence.push(args); return { rows: [] }; }
            throw new Error(`Unexpected query: ${sql}`);
        },
        release() {},
    };
    const db = { async connect() { return client; } };
    const options = { db, plan, records, published, siteUrl: 'https://example.com', subjectKey,
        sendEmail: async ({ to, idempotencyKey }) => { sentTo.push({ to, idempotencyKey }); return { id: `provider-${sentTo.length}` }; } };
    const first = await sendLegalNotice(options);
    assert.deepEqual([first.sent, first.failed, first.pending], [2, 0, 0]);
    assert.equal(first.eligible, first.sent + first.previouslySent + first.failed + first.failedOutstanding + first.pending);
    assert.equal(evidence.length, 3);
    assert.equal(evidence[0][2], 'website');
    assert.equal(evidence[1][2], 'email');
    assert.match(evidence[1][5], /^[a-f0-9]{64}$/);
    assert.notEqual(evidence[1][3], evidence[2][3]);
    const second = await sendLegalNotice(options);
    assert.equal(second.sent, 0);
    assert.equal(second.previouslySent, 2);
    assert.equal(sentTo.length, 2);
});

test('provider failure records failed evidence without claiming success', async () => {
    const entries = [];
    const client = { release() {}, async query(sql, args) {
        if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
        if (sql.includes('pg_advisory_unlock')) return { rows: [] };
        if (sql.includes('SELECT u.id')) return { rows: [{ id: 3, email: 'third@example.invalid' }], rowCount: 1 };
        if (sql.includes('FROM legal_notice_evidence')) return { rowCount: 0, rows: [] };
        if (sql.includes('record_legal_notice_evidence')) { entries.push(args); return { rows: [] }; }
        throw new Error('Unexpected query');
    } };
    const result = await sendLegalNotice({ db: { async connect() { return client; } }, plan,
        records, published, siteUrl: 'https://example.com', subjectKey,
        sendEmail: async () => { throw new Error('provider unavailable'); } });
    assert.equal(result.failed, 1);
    assert.equal(entries.at(-1)[4], 'failed');
});

test('prior failed delivery is held for operator review until explicit retry', async () => {
    let sends = 0;
    const client = { release() {}, async query(sql) {
        if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
        if (sql.includes('pg_advisory_unlock')) return { rows: [] };
        if (sql.includes('SELECT u.id')) return { rows: [{ id: 4, email: 'fourth@example.invalid' }], rowCount: 1 };
        if (sql.includes("channel = 'website'")) return { rowCount: 1, rows: [{}] };
        if (sql.includes("channel = 'email'")) return { rowCount: 1, rows: [{ delivery_status: 'failed' }] };
        if (sql.includes('record_legal_notice_evidence')) return { rows: [] };
        throw new Error('Unexpected query');
    } };
    const options = { db: { async connect() { return client; } }, plan, records, published,
        siteUrl: 'https://example.com', subjectKey,
        sendEmail: async () => { sends++; return { id: 'synthetic-id' }; } };
    const skipped = await sendLegalNotice(options);
    assert.equal(skipped.failedOutstanding, 1);
    assert.equal(sends, 0);
    const retried = await sendLegalNotice({ ...options, retryFailures: true });
    assert.equal(retried.sent, 1);
    assert.equal(sends, 1);
});

test('missing provider reference aborts without falsely recording sent', async () => {
    const entries = [];
    const client = { release() {}, async query(sql, args) {
        if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
        if (sql.includes('pg_advisory_unlock')) return { rows: [] };
        if (sql.includes('SELECT u.id')) return { rows: [{ id: 5, email: 'fifth@example.invalid' }], rowCount: 1 };
        if (sql.includes("channel = 'website'")) return { rowCount: 1, rows: [{}] };
        if (sql.includes("channel = 'email'")) return { rowCount: 0, rows: [] };
        if (sql.includes('record_legal_notice_evidence')) { entries.push(args); return { rows: [] }; }
        throw new Error('Unexpected query');
    } };
    await assert.rejects(sendLegalNotice({ db: { async connect() { return client; } }, plan,
        records, published, siteUrl: 'https://example.com', subjectKey,
        sendEmail: async () => ({}) }), /reconcile/);
    assert.equal(entries.length, 0);
});
