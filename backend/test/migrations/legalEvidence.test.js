// Owner-level legal-evidence behavior (Phase 3 Step 6): the runtime
// role cannot seed or read evidence, so retention/hold behavior is
// proven here against the disposable migration database as owner,
// and runtime denial is proven in
// test/application/legalEvidenceRetention.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Client } = require('pg');
const { connectionFor, projectDir } = require('../../scripts/migrations/config');
const { execute } = require('../../scripts/migrations/runner');

if (process.env.GNOSIS_MIGRATION_TEST_TARGET !== 'test') throw new Error('Use the explicit test-target launcher.');
const config = connectionFor('test', process.env, 'app');
const run = (command, extra = {}) => execute({ command, target: 'test', project: 'app', ...extra });
let db;

test.before(async () => {
    db = new Client({ ...config, connectionTimeoutMillis: 5000 });
    db.on('error', () => {});
    await db.connect();
});
test.after(async () => { if (db) await db.end(); });
test.beforeEach(async () => {
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await run('up');
});

async function createUserWithAcceptance(email) {
    const user = (await db.query(
        `INSERT INTO users(first_name, last_name, email, password_hash)
         VALUES ('Legal', 'Evidence', $1, 'x') RETURNING id`, [email])).rows[0];
    await db.query("SELECT set_config('app.user_id', $1, false)", [String(user.id)]);
    const acceptance = (await db.query(
        `INSERT INTO user_terms_acceptances(user_id, terms_version)
         VALUES ($1, 'launch-v1') RETURNING subject_ref, accepted_at`,
        [user.id])).rows[0];
    await db.query("SELECT set_config('app.user_id', '', false)");
    return { userId: user.id, ...acceptance };
}

test('acceptance creates pseudonymous evidence; deletion stamps the clock and removes the mapping', async () => {
    const { userId, subject_ref } = await createUserWithAcceptance('evidence@example.invalid');
    const evidence = (await db.query(
        'SELECT * FROM legal_acceptance_evidence WHERE subject_ref = $1',
        [subject_ref])).rows;
    assert.equal(evidence.length, 1, 'trigger recorded evidence in the acceptance transaction');
    assert.equal(evidence[0].terms_version, 'launch-v1');
    assert.ok(evidence[0].accepted_at);
    assert.equal(evidence[0].account_deleted_at, null);

    // No identifying columns exist to leak.
    const columns = (await db.query(
        `SELECT table_name, column_name FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name IN ('legal_acceptance_evidence', 'legal_notice_evidence',
                              'legal_evidence_holds')
         ORDER BY table_name, ordinal_position`)).rows;
    assert.deepEqual(columns.map(row => `${row.table_name}.${row.column_name}`), [
        'legal_acceptance_evidence.id', 'legal_acceptance_evidence.subject_ref',
        'legal_acceptance_evidence.terms_version', 'legal_acceptance_evidence.accepted_at',
        'legal_acceptance_evidence.account_deleted_at',
        'legal_acceptance_evidence.eligibility_policy_version',
        'legal_acceptance_evidence.eligibility_geo_country_group',
        'legal_acceptance_evidence.eligibility_declared_country_group',
        'legal_acceptance_evidence.eligibility_effective_country_group',
        'legal_acceptance_evidence.eligibility_age_band',
        'legal_acceptance_evidence.eligibility_outcome',
        'legal_evidence_holds.id', 'legal_evidence_holds.evidence_kind',
        'legal_evidence_holds.evidence_id', 'legal_evidence_holds.reason_category',
        'legal_evidence_holds.placed_at', 'legal_evidence_holds.review_at',
        'legal_evidence_holds.expires_at', 'legal_evidence_holds.released_at',
        'legal_notice_evidence.id', 'legal_notice_evidence.policy_kind',
        'legal_notice_evidence.policy_version', 'legal_notice_evidence.channel',
        'legal_notice_evidence.subject_ref', 'legal_notice_evidence.delivery_status',
        'legal_notice_evidence.provider_ref_hash', 'legal_notice_evidence.notice_at',
    ]);

    await db.query('DELETE FROM users WHERE id = $1', [userId]);
    assert.equal((await db.query(
        'SELECT count(*)::int AS n FROM user_terms_acceptances WHERE user_id = $1',
        [userId])).rows[0].n, 0, 'account mapping cascaded away');
    const after = (await db.query(
        'SELECT account_deleted_at FROM legal_acceptance_evidence WHERE subject_ref = $1',
        [subject_ref])).rows[0];
    assert.ok(after.account_deleted_at, 'evidence remains with the 4-year clock stamped');

    // Fresh evidence is not purged.
    const purge = (await db.query('SELECT * FROM purge_legal_evidence()')).rows[0];
    assert.equal(purge.acceptance_deleted_count, 0);
    assert.equal(purge.overdue_before, false);
});

test('purge deletes only expired unheld evidence; holds block only their row', async () => {
    const seedAcceptance = async (deletedAge) => (await db.query(
        `INSERT INTO legal_acceptance_evidence(subject_ref, terms_version, accepted_at, account_deleted_at)
         VALUES (gen_random_uuid(), 'launch-v1', now() - interval '6 years',
                 now() - ($1::interval)) RETURNING id`, [deletedAge])).rows[0].id;
    const seedNotice = async (age) => (await db.query(
        `INSERT INTO legal_notice_evidence(policy_kind, policy_version, channel, delivery_status, notice_at)
         VALUES ('terms', 'launch-v1', 'website', 'published', now() - ($1::interval))
         RETURNING id`, [age])).rows[0].id;
    const hold = (kind, id, expires) => db.query(
        `INSERT INTO legal_evidence_holds(evidence_kind, evidence_id, reason_category, review_at, expires_at)
         VALUES ($1, $2, 'dispute', now() + interval '30 days', now() + ($3::interval))`,
        [kind, id, expires]);

    const expiredAcceptance = await seedAcceptance('4 years 1 day');
    const freshAcceptance = await seedAcceptance('3 years 364 days');
    const heldAcceptance = await seedAcceptance('5 years');
    const lapsedHoldAcceptance = await seedAcceptance('5 years');
    const activeAccount = (await db.query(
        `INSERT INTO legal_acceptance_evidence(subject_ref, terms_version, accepted_at)
         VALUES (gen_random_uuid(), 'launch-v1', now() - interval '10 years')
         RETURNING id`)).rows[0].id;
    const expiredNotice = await seedNotice('4 years 1 day');
    const freshNotice = await seedNotice('1 year');
    const heldNotice = await seedNotice('5 years');
    await hold('acceptance', heldAcceptance, '6 months');
    await hold('notice', heldNotice, '6 months');
    // Expired (unreleased) hold no longer blocks.
    await db.query(
        `INSERT INTO legal_evidence_holds(evidence_kind, evidence_id, reason_category,
                                          placed_at, review_at, expires_at)
         VALUES ('acceptance', $1, 'litigation', now() - interval '2 years',
                 now() - interval '18 months', now() - interval '1 year')`,
        [lapsedHoldAcceptance]);

    const first = (await db.query('SELECT * FROM purge_legal_evidence()')).rows[0];
    assert.equal(first.acceptance_deleted_count, 2, 'expired + lapsed-hold acceptance deleted');
    assert.equal(first.notice_deleted_count, 1);
    assert.equal(first.overdue_before, true, 'unheld rows >30 days past 4 years flagged');
    assert.equal(first.overdue_after, false,
        'cleanup sweep leaves nothing overdue: health recovers immediately (D1)');
    assert.equal(first.previous_success_at, null);

    const remainingAcceptance = (await db.query(
        'SELECT id FROM legal_acceptance_evidence ORDER BY id')).rows.map(row => Number(row.id));
    assert.deepEqual(remainingAcceptance,
        [freshAcceptance, heldAcceptance, activeAccount].map(Number).sort((a, b) => a - b),
        'unexpired, held, and active-account evidence kept');
    const remainingNotice = (await db.query(
        'SELECT id FROM legal_notice_evidence ORDER BY id')).rows.map(row => Number(row.id));
    assert.deepEqual(remainingNotice, [freshNotice, heldNotice].map(Number).sort((a, b) => a - b));
    assert.ok(expiredAcceptance && expiredNotice);

    const second = (await db.query('SELECT * FROM purge_legal_evidence()')).rows[0];
    assert.equal(second.acceptance_deleted_count, 0, 'idempotent re-run');
    assert.equal(second.notice_deleted_count, 0);
    assert.equal(second.overdue_before, false, 'held rows are never overdue');
    assert.equal(second.overdue_after, false);
    const ledger = (await db.query(
        `SELECT overdue_before, overdue_after FROM legal_evidence_retention_runs
         ORDER BY id`)).rows;
    assert.deepEqual(ledger, [
        { overdue_before: true, overdue_after: false },
        { overdue_before: false, overdue_after: false },
    ], 'ledger stores both, health reads overdue_after');
    assert.ok(second.previous_success_at);
    assert.equal((await db.query(
        'SELECT count(*)::int AS n FROM legal_evidence_retention_runs')).rows[0].n, 2);

    // Releasing the hold makes the row purgeable on the next run.
    await db.query(
        `UPDATE legal_evidence_holds SET released_at = now()
         WHERE evidence_kind = 'acceptance' AND evidence_id = $1`, [heldAcceptance]);
    const third = (await db.query('SELECT * FROM purge_legal_evidence()')).rows[0];
    assert.equal(third.acceptance_deleted_count, 1);
});

test('notice evidence recording validates channel, subject, and status shape', async () => {
    const subject = (await db.query('SELECT gen_random_uuid() AS id')).rows[0].id;
    await db.query(
        "SELECT record_legal_notice_evidence('privacy', 'privacy-draft-2026-12-18', 'website', NULL, 'published', NULL)");
    await db.query(
        "SELECT record_legal_notice_evidence('terms', 'launch-v1', 'email', $1, 'delivered', $2)",
        [subject, 'a'.repeat(64)]);
    assert.equal((await db.query(
        'SELECT count(*)::int AS n FROM legal_notice_evidence')).rows[0].n, 2);
    await assert.rejects(db.query(
        "SELECT record_legal_notice_evidence('terms', 'v', 'website', $1, 'published', NULL)",
        [subject]), /check constraint/);
    await assert.rejects(db.query(
        "SELECT record_legal_notice_evidence('terms', 'v', 'email', NULL, 'sent', NULL)"),
        /check constraint/);
    await assert.rejects(db.query(
        "SELECT record_legal_notice_evidence('terms', 'v', 'email', $1, 'published', NULL)",
        [subject]), /check constraint/);
    await assert.rejects(db.query(
        "SELECT record_legal_notice_evidence('other', 'v', 'website', NULL, 'published', NULL)"),
        /check constraint/);
    // DB cap matches the JS validation cap (200 chars).
    await assert.rejects(db.query(
        "SELECT record_legal_notice_evidence('terms', $1, 'website', NULL, 'published', NULL)",
        ['v'.repeat(201)]), /check constraint/);
    await db.query(
        "SELECT record_legal_notice_evidence('terms', $1, 'website', NULL, 'published', NULL)",
        ['v'.repeat(200)]);
});

test('legal holds require a reason category, review date, and bounded expiry', async () => {
    await assert.rejects(db.query(
        `INSERT INTO legal_evidence_holds(evidence_kind, evidence_id, reason_category, review_at, expires_at)
         VALUES ('acceptance', 1, 'free text reason', now(), now() + interval '1 month')`),
        /check constraint/);
    await assert.rejects(db.query(
        `INSERT INTO legal_evidence_holds(evidence_kind, evidence_id, reason_category, review_at, expires_at)
         VALUES ('acceptance', 1, 'dispute', now(), now() + interval '2 years')`),
        /check constraint/, 'hold expiry is bounded to one year');
    await db.query(
        `INSERT INTO legal_evidence_holds(evidence_kind, evidence_id, reason_category, review_at, expires_at)
         VALUES ('acceptance', 1, 'dispute', now() + interval '30 days', now() + interval '6 months')`);
    await assert.rejects(db.query(
        `INSERT INTO legal_evidence_holds(evidence_kind, evidence_id, reason_category, review_at, expires_at)
         VALUES ('acceptance', 1, 'litigation', now() + interval '30 days', now() + interval '6 months')`),
        /an active legal hold already exists/, 'one active hold per evidence row');
    // Extending the active hold itself is allowed (self excluded).
    await db.query(
        `UPDATE legal_evidence_holds SET expires_at = now() + interval '9 months'
         WHERE evidence_kind = 'acceptance' AND evidence_id = 1`);
});

test('hold renewal succeeds after expiry or release without stamping the lapsed hold', async () => {
    const insertHold = (id, placed, review, expires) => db.query(
        `INSERT INTO legal_evidence_holds(evidence_kind, evidence_id, reason_category,
                                          placed_at, review_at, expires_at)
         VALUES ('notice', $1, 'dispute', now() - ($2::interval),
                 now() - ($3::interval), now() - ($4::interval))`,
        [id, placed, review, expires]);
    const renew = id => db.query(
        `INSERT INTO legal_evidence_holds(evidence_kind, evidence_id, reason_category,
                                          review_at, expires_at)
         VALUES ('notice', $1, 'litigation', now() + interval '30 days',
                 now() + interval '6 months')`, [id]);
    // Expired but never released: renewal must succeed (D2).
    await insertHold(7, '2 years', '18 months', '1 year');
    await renew(7);
    await assert.rejects(renew(7), /an active legal hold already exists/,
        'the renewed hold is now the one active hold');
    // Released: renewal succeeds too.
    await db.query(
        `UPDATE legal_evidence_holds SET released_at = now()
         WHERE evidence_kind = 'notice' AND evidence_id = 7 AND released_at IS NULL
           AND expires_at > now()`);
    await renew(7);
    const rows = (await db.query(
        `SELECT count(*)::int AS n,
                count(*) FILTER (WHERE released_at IS NULL AND expires_at > now())::int AS active
         FROM legal_evidence_holds WHERE evidence_kind = 'notice' AND evidence_id = 7`)).rows[0];
    assert.deepEqual(rows, { n: 3, active: 1 });
});

test('migration backfills evidence for pre-existing acceptances', async () => {
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gnosis-legal-backfill-'));
    try {
        for (const name of await fs.readdir(projectDir('app'))) {
            if (name.endsWith('.sql') && name !== '20261219000000_legal-evidence-retention.sql'
                && name !== '20261220000000_registration-eligibility-evidence.sql'
                && name !== '20261221000000_sensitive-data-consent.sql'
                && name !== '20261222000000_data-integrity-runs.sql'
                && name !== '20261223000000_permission-findings.sql'
                && name !== '20261224000000_data-integrity-search-path.sql'
                && name !== '20261225000000_refresh-reuse-runs.sql'
                && name !== '20261226000000_login-step-up-challenges.sql'
                && name !== '20261227000000_operator-attribution.sql') {
                await fs.copyFile(path.join(projectDir('app'), name), path.join(dir, name));
            }
        }
        await run('up', { dir });
        const user = (await db.query(
            `INSERT INTO users(email, password_hash) VALUES ('backfill@example.invalid', 'x')
             RETURNING id`)).rows[0];
        await db.query("SELECT set_config('app.user_id', $1, false)", [String(user.id)]);
        await db.query(
            `INSERT INTO user_terms_acceptances(user_id, terms_version)
             VALUES ($1, 'launch-v1')`, [user.id]);
        await db.query("SELECT set_config('app.user_id', '', false)");
        await run('up');
        const rows = (await db.query(
            `SELECT e.terms_version, e.account_deleted_at
             FROM legal_acceptance_evidence e
             JOIN user_terms_acceptances a ON a.subject_ref = e.subject_ref`)).rows;
        assert.deepEqual(rows, [{ terms_version: 'launch-v1', account_deleted_at: null }]);
    } finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
});

test('eligibility fields copy into evidence; partial records are rejected', async () => {
    const user = (await db.query(
        `INSERT INTO users(first_name, last_name, email, password_hash)
         VALUES ('Eligibility', 'Evidence', 'eligibility@example.invalid', 'x')
         RETURNING id`)).rows[0];
    await db.query("SELECT set_config('app.user_id', $1, false)", [String(user.id)]);
    const acceptance = (await db.query(
        `INSERT INTO user_terms_acceptances(
            user_id, terms_version, eligibility_policy_version,
            eligibility_geo_country_group, eligibility_declared_country_group,
            eligibility_effective_country_group, eligibility_age_band,
            eligibility_outcome)
         VALUES ($1, 'launch-v1', 'phased-registration-v1',
                 'BR', 'US', 'BR', '18plus', 'eligible')
         RETURNING subject_ref`, [user.id])).rows[0];
    const evidence = (await db.query(
        `SELECT eligibility_policy_version, eligibility_geo_country_group,
                eligibility_declared_country_group,
                eligibility_effective_country_group, eligibility_age_band,
                eligibility_outcome
         FROM legal_acceptance_evidence WHERE subject_ref = $1`,
        [acceptance.subject_ref])).rows;
    assert.deepEqual(evidence, [{
        eligibility_policy_version: 'phased-registration-v1',
        eligibility_geo_country_group: 'BR',
        eligibility_declared_country_group: 'US',
        eligibility_effective_country_group: 'BR',
        eligibility_age_band: '18plus',
        eligibility_outcome: 'eligible',
    }]);
    // All-or-nothing: a partial eligibility record is rejected, and an
    // out-of-matrix group or band cannot be recorded as evidence.
    await assert.rejects(db.query(
        `INSERT INTO user_terms_acceptances(
            user_id, terms_version, eligibility_age_band)
         VALUES ($1, 'launch-v1', '18plus')`, [user.id]), { code: '23514' });
    await assert.rejects(db.query(
        `INSERT INTO user_terms_acceptances(
            user_id, terms_version, eligibility_policy_version,
            eligibility_geo_country_group, eligibility_declared_country_group,
            eligibility_effective_country_group, eligibility_age_band,
            eligibility_outcome)
         VALUES ($1, 'launch-v1', 'phased-registration-v1',
                 'CA', 'US', 'US', '18plus', 'eligible')`, [user.id]), { code: '23514' });
    await db.query("SELECT set_config('app.user_id', '', false)");
});

test('consent evidence: trigger, disposition-change dedup, deletion stamp, hold-aware purge', async () => {
    const user = (await db.query(
        `INSERT INTO users(first_name, last_name, email, password_hash)
         VALUES ('Consent', 'Evidence', 'consent@example.invalid', 'x') RETURNING id`)).rows[0];
    await db.query("SELECT set_config('app.user_id', $1, false)", [String(user.id)]);
    const state = (await db.query(
        `INSERT INTO sensitive_data_consent_state
             (user_id, country_group, status, consent_version, granted_at)
         VALUES ($1, 'BR', 'granted', 'sensitive-notes-v1', clock_timestamp())
         RETURNING subject_ref`, [user.id])).rows[0];
    // Withdraw retain, then repeat withdraw changing disposition to
    // delete: each is a distinct evidence row (dedup includes
    // disposition), while a true no-op update adds none.
    await db.query(
        `UPDATE sensitive_data_consent_state
            SET status = 'withdrawn', notes_disposition = 'retain',
                withdrawn_at = clock_timestamp() WHERE user_id = $1`, [user.id]);
    await db.query(
        `UPDATE sensitive_data_consent_state
            SET notes_disposition = 'delete' WHERE user_id = $1`, [user.id]);
    await db.query(
        `UPDATE sensitive_data_consent_state
            SET updated_at = clock_timestamp() WHERE user_id = $1`, [user.id]);
    await db.query("SELECT set_config('app.user_id', '', false)");
    const evidence = (await db.query(
        `SELECT id, action, notes_disposition, country_group, account_deleted_at
           FROM legal_consent_evidence WHERE subject_ref = $1 ORDER BY id`,
        [state.subject_ref])).rows;
    assert.deepEqual(evidence.map(r => [r.action, r.notes_disposition]),
        [['granted', null], ['withdrawn', 'retain'], ['withdrawn', 'delete']]);
    assert.ok(evidence.every(r => r.country_group === 'BR' && r.account_deleted_at === null));

    // Deletion stamps consent evidence; purge keeps fresh rows, then
    // deletes >4-year rows except a held one.
    await db.query('DELETE FROM users WHERE id = $1', [user.id]);
    const stamped = (await db.query(
        'SELECT count(*)::int AS n FROM legal_consent_evidence WHERE subject_ref = $1 AND account_deleted_at IS NOT NULL',
        [state.subject_ref])).rows[0].n;
    assert.equal(stamped, 3);
    await db.query(
        `UPDATE legal_consent_evidence
            SET occurred_at = now() - interval '6 years',
                account_deleted_at = now() - interval '5 years'
          WHERE subject_ref = $1`, [state.subject_ref]);
    await db.query(
        `INSERT INTO legal_evidence_holds
             (evidence_kind, evidence_id, reason_category, review_at, expires_at)
         VALUES ('consent', $1, 'litigation', now() + interval '1 month',
                 now() + interval '6 months')`, [evidence[0].id]);
    const purge = (await db.query('SELECT * FROM purge_legal_evidence()')).rows[0];
    assert.equal(purge.consent_deleted_count, 2);
    const remaining = (await db.query(
        'SELECT id FROM legal_consent_evidence WHERE subject_ref = $1',
        [state.subject_ref])).rows;
    assert.deepEqual(remaining.map(r => Number(r.id)), [Number(evidence[0].id)]);
});
