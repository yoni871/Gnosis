// Runtime-role view of legal evidence (Phase 3 Step 6): append and
// purge only through EXECUTE-only definer functions; no direct table
// access to evidence or holds, and no callable trigger functions.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { contextFromEnvironment, createTestPool } = require('../helpers/application-database');
const { withUser } = require('../../src/db/userContext');
const { recordNoticeEvidence } = require('../../src/utils/legalEvidence');
const { startBackend } = require('../helpers/backend-instance');

const context = contextFromEnvironment();
let database;
test.before(async () => { database = await createTestPool(context); });
test.after(async () => { if (database) await database.pool.end(); });

test('runtime role has no direct access to evidence or hold tables', async () => {
    const { pool } = database;
    const updatable = {
        legal_acceptance_evidence: 'subject_ref',
        legal_notice_evidence: 'policy_version',
        legal_evidence_holds: 'reason_category',
    };
    for (const table of Object.keys(updatable)) {
        for (const sql of [
            `SELECT * FROM ${table}`,
            `INSERT INTO ${table} DEFAULT VALUES`,
            `UPDATE ${table} SET ${updatable[table]} = ${updatable[table]}`,
            `DELETE FROM ${table}`,
        ]) {
            await assert.rejects(pool.query(sql), /permission denied/, sql);
        }
        const privileges = (await pool.query(
            `SELECT has_table_privilege(current_user, $1, 'SELECT') AS s,
                    has_table_privilege(current_user, $1, 'INSERT') AS i,
                    has_table_privilege(current_user, $1, 'UPDATE') AS u,
                    has_table_privilege(current_user, $1, 'DELETE') AS d`,
            [table])).rows[0];
        assert.deepEqual(privileges, { s: false, i: false, u: false, d: false }, table);
    }
    // Trigger functions are not callable: evidence cannot be created,
    // stamped, or anonymized for an arbitrary account.
    await assert.rejects(
        pool.query('SELECT record_legal_acceptance_evidence()'),
        /permission denied|does not exist/);
    await assert.rejects(
        pool.query('SELECT stamp_legal_evidence_account_deletion()'),
        /permission denied|does not exist/);
});

test('evidence schema carries no identifying columns', async () => {
    const rows = (await database.pool.query(
        `SELECT c.relname AS table_name, a.attname AS column_name
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND a.attnum > 0 AND NOT a.attisdropped
           AND c.relname IN ('legal_acceptance_evidence', 'legal_notice_evidence')
         ORDER BY c.relname, a.attnum`)).rows;
    const names = rows.map(row => row.column_name);
    for (const forbidden of ['user_id', 'email', 'first_name', 'last_name',
        'name', 'ip', 'ip_address', 'content', 'note']) {
        assert.ok(!names.includes(forbidden), `no ${forbidden} column`);
    }
    assert.ok(names.includes('subject_ref'));
});

test('notice evidence appends through the definer function with a hashed provider reference', async () => {
    const evidence = await recordNoticeEvidence(database.pool, {
        policyKind: 'terms',
        policyVersion: 'draft-launch-v1',
        channel: 'email',
        subjectRef: crypto.randomUUID(),
        deliveryStatus: 'sent',
        providerMessageId: 'synthetic-provider-id',
    });
    assert.equal(evidence.providerRefHash,
        crypto.createHash('sha256').update('synthetic-provider-id').digest('hex'));
    await recordNoticeEvidence(database.pool, {
        policyKind: 'privacy',
        policyVersion: 'privacy-draft-2026-12-18',
        channel: 'website',
        deliveryStatus: 'published',
    });
    // Identifying fields are refused before any database call.
    await assert.rejects(recordNoticeEvidence(database.pool, {
        policyKind: 'terms', policyVersion: 'v', channel: 'email',
        subjectRef: crypto.randomUUID(), deliveryStatus: 'sent',
        email: 'person@example.invalid',
    }), /not permitted/);
});

test('acceptance and account deletion work as runtime; fresh evidence survives purge', async () => {
    const { pool } = database;
    const userId = (await pool.query(
        `INSERT INTO users(first_name, last_name, email, password_hash, email_verified_at)
         VALUES ('Legal', 'Runtime', 'legal-runtime@example.invalid', 'x', now())
         RETURNING id`)).rows[0].id;
    await withUser(pool, userId, client => client.query(
        `INSERT INTO user_terms_acceptances(user_id, terms_version)
         VALUES ($1, 'draft-launch-v1')`, [userId]));
    await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    const purge = (await pool.query('SELECT * FROM purge_legal_evidence()')).rows[0];
    assert.equal(purge.acceptance_deleted_count, 0,
        'evidence is retained after deletion, not purged immediately');
    assert.equal(purge.notice_deleted_count, 0);
    const ledger = await pool.query(
        'SELECT max(finished_at) AS last_success_at FROM legal_evidence_retention_runs');
    assert.ok(ledger.rows[0].last_success_at, 'purge run recorded in the ledger');
});

// D3: HTTP-level coverage of both legal-evidence endpoints, mirroring
// the Step 5 credential/gate model. Synthetic secrets are forwarded
// to the worker only under test isolation (backend-instance.js).
test('legal-evidence endpoints fail closed over HTTP and separate credentials', async () => {
    const cronSecret = 'c'.repeat(40);
    const healthSecret = 'h'.repeat(40);
    const saved = { ...process.env };
    const call = async (worker, pathName, secret) => {
        const response = await fetch(`${worker.url}/api/internal${pathName}`, {
            headers: secret ? { authorization: `Bearer ${secret}` } : {},
            signal: AbortSignal.timeout(5000),
        });
        return { status: response.status, body: await response.json() };
    };
    // All retention endpoints share the retention_ip bucket
    // (10/hour/IP, every request spends); clear it between phases so
    // the 403 matrix cannot trip the limiter instead of the gate.
    const clearBucket = () => database.pool.query('DELETE FROM rate_limit_attempts');
    try {
        process.env.CRON_SECRET = cronSecret;
        process.env.SECURITY_EVENT_RETENTION_HEALTH_SECRET = healthSecret;

        // Gate unset, then gate not exactly "true": even the correct
        // credentials are refused on both endpoints.
        for (const gate of [undefined, 'TRUE', '1']) {
            if (gate === undefined) delete process.env.LEGAL_EVIDENCE_RETENTION_CRON_ENABLED;
            else process.env.LEGAL_EVIDENCE_RETENTION_CRON_ENABLED = gate;
            await clearBucket();
            const worker = await startBackend(context);
            try {
                assert.equal((await call(worker, '/legal-evidence-retention', cronSecret)).status,
                    403, `sweep gate=${gate}`);
                assert.equal((await call(worker, '/legal-evidence-retention/health', healthSecret)).status,
                    403, `health gate=${gate}`);
            } finally { await worker.stop(); }
        }

        process.env.LEGAL_EVIDENCE_RETENTION_CRON_ENABLED = 'true';
        await clearBucket();
        const worker = await startBackend(context);
        try {
            // Unauthenticated and wrong-secret calls.
            for (const [pathName, secret] of [
                ['/legal-evidence-retention', undefined],
                ['/legal-evidence-retention', 'x'.repeat(40)],
                ['/legal-evidence-retention/health', undefined],
                ['/legal-evidence-retention/health', 'x'.repeat(40)],
                // Cross-credential, both ways: the health (monitor)
                // secret cannot invoke the purge, and the scheduler
                // secret cannot use health.
                ['/legal-evidence-retention', healthSecret],
                ['/legal-evidence-retention/health', cronSecret],
            ]) {
                const result = await call(worker, pathName, secret);
                assert.equal(result.status, 403, `${pathName} secret=${secret && secret[0]}`);
                assert.deepEqual(result.body, { error: 'Forbidden.', code: 'FORBIDDEN' });
            }
            await clearBucket();
            // Authorized sweep: sanitized counts/booleans only.
            const sweep = await call(worker, '/legal-evidence-retention', cronSecret);
            assert.equal(sweep.status, 200);
            assert.deepEqual(Object.keys(sweep.body).sort(),
                ['acceptanceDeleted', 'consentDeleted', 'missedRun', 'noticeDeleted', 'overdueAfter', 'overdueBefore']);
            assert.equal(sweep.body.overdueBefore, false);
            assert.equal(sweep.body.overdueAfter, false);
            assert.equal(sweep.body.missedRun, false);
            // Authorized health right after the sweep: healthy, with
            // overdue read from overdue_after (D1), sanitized shape.
            const health = await call(worker, '/legal-evidence-retention/health', healthSecret);
            assert.equal(health.status, 200);
            assert.deepEqual(Object.keys(health.body).sort(),
                ['lastSuccessAt', 'ok', 'overdue', 'stale']);
            assert.equal(health.body.ok, true);
            assert.equal(health.body.stale, false);
            assert.equal(health.body.overdue, false);
            assert.ok(health.body.lastSuccessAt);
        } finally { await worker.stop(); }
    } finally {
        process.env = saved;
    }
});
