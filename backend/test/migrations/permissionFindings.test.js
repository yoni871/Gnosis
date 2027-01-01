// Phase 5 permission findings (docs/DatabasePermissions.md): the
// grant-conversion migration against a disposable cluster, with the
// Preview grant shape recreated (table-level UPDATE on user_mfa and
// mfa_recovery_codes for gnosis_preview_app_next, column grants
// elsewhere, default PUBLIC EXECUTE on the search-vector trigger
// functions). Proves the conversion reaches exactly the 17 Q4b
// pairs, runtime-shaped UPDATEs still succeed, forbidden UPDATEs
// fail, and the down migration restores the prior shape.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Client } = require('pg');
const { connectionFor } = require('../../scripts/migrations/config');
const { execute } = require('../../scripts/migrations/runner');

if (process.env.GNOSIS_MIGRATION_TEST_TARGET !== 'test') throw new Error('Use the explicit test-target launcher.');
const config = connectionFor('test', process.env, 'app');
const run = (command, extra = {}) => execute({ command, target: 'test', project: 'app', ...extra });
let db;
let upSql;
let downSql;

const SENSITIVE_TABLES = [
    'users', 'email_verification_tokens', 'password_reset_tokens',
    'mfa_challenges', 'user_mfa', 'mfa_recovery_codes', 'known_login_devices',
];

async function sensitivePairs() {
    const rows = (await db.query(
        `SELECT DISTINCT table_name, column_name
         FROM information_schema.role_column_grants
         WHERE privilege_type = 'UPDATE'
           AND grantee IN ('gnosis_app', 'gnosis_preview_app_next')
           AND table_name = ANY($1)
         ORDER BY 1, 2`, [SENSITIVE_TABLES])).rows;
    return rows.map((row) => `${row.table_name}.${row.column_name}`);
}

async function publicExecute(functionName) {
    const row = (await db.query(
        `SELECT p.proacl IS NULL OR EXISTS (
             SELECT 1 FROM aclexplode(p.proacl) x
             WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE') AS public_execute
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = $1`, [functionName])).rows[0];
    return row ? row.public_execute : null;
}

test.before(async () => {
    db = new Client({ ...config, connectionTimeoutMillis: 5000 });
    db.on('error', () => {});
    await db.connect();
    const sql = await fs.readFile(path.resolve(
        __dirname,
        '../../../database/migrations/app/20261223000000_permission-findings.sql',
    ), 'utf8');
    [upSql, downSql] = sql.split('-- Down Migration');
});

test.after(async () => {
    if (!db) return;
    await db.query('RESET ROLE').catch(() => {});
    for (const role of ['gnosis_preview_app_next', 'gnosis_app']) {
        await db.query(`DROP OWNED BY ${role}`).catch(() => {});
        await db.query(`DROP ROLE IF EXISTS ${role}`).catch(() => {});
    }
    await db.end();
});

test.beforeEach(async () => {
    await db.query('RESET ROLE').catch(() => {});
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await run('up');
    // Recreate the Preview grant shape found 2026-12-20. The migration
    // above already ran as a no-op (roles absent); the conversion SQL
    // is applied directly below, exactly as a hosted apply would.
    await db.query(`
        DO $$ BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gnosis_app') THEN
                CREATE ROLE gnosis_app LOGIN NOSUPERUSER NOBYPASSRLS;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gnosis_preview_app_next') THEN
                CREATE ROLE gnosis_preview_app_next LOGIN NOSUPERUSER NOBYPASSRLS;
            END IF;
        END $$;
        GRANT gnosis_app TO gnosis_preview_app_next;
        GRANT USAGE ON SCHEMA public TO gnosis_app, gnosis_preview_app_next;
        GRANT SELECT, INSERT ON user_mfa, mfa_recovery_codes
            TO gnosis_app, gnosis_preview_app_next;
        GRANT UPDATE ON user_mfa, mfa_recovery_codes TO gnosis_preview_app_next;
        GRANT UPDATE (email_verified_at, password_hash) ON users TO gnosis_app;
        GRANT UPDATE (used_at, consumed_reason) ON email_verification_tokens TO gnosis_app;
        GRANT UPDATE (used_at, consumed_reason) ON password_reset_tokens TO gnosis_app;
        GRANT UPDATE (used_at, consumed_reason) ON mfa_challenges TO gnosis_app;
        GRANT UPDATE (last_seen_at) ON known_login_devices TO gnosis_app;
        CREATE FUNCTION update_bible_search_vector() RETURNS trigger
            LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
        CREATE FUNCTION update_commentary_search_vector() RETURNS trigger
            LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
    `);
});

test('conversion reaches exactly 17 Q4b pairs and revokes PUBLIC EXECUTE', async () => {
    assert.equal((await sensitivePairs()).length, 24, 'Preview shape starts at 24 pairs');
    assert.equal(await publicExecute('update_bible_search_vector'), true);
    assert.equal(await publicExecute('update_commentary_search_vector'), true);

    await db.query(upSql);

    const pairs = await sensitivePairs();
    assert.equal(pairs.length, 17, `expected 17 pairs, got ${pairs.join(', ')}`);
    for (const forbidden of [
        'user_mfa.created_at', 'user_mfa.user_id',
        'mfa_recovery_codes.id', 'mfa_recovery_codes.user_id',
        'mfa_recovery_codes.code_hash', 'mfa_recovery_codes.code_salt',
        'mfa_recovery_codes.created_at',
    ]) {
        assert.ok(!pairs.includes(forbidden), `${forbidden} must be gone`);
    }
    assert.equal(await publicExecute('update_bible_search_vector'), false);
    assert.equal(await publicExecute('update_commentary_search_vector'), false);

    // Idempotent: a second apply changes nothing.
    await db.query(upSql);
    assert.equal((await sensitivePairs()).length, 17);
});

test('runtime-shaped UPDATEs succeed and forbidden UPDATEs fail after conversion', async () => {
    const user = (await db.query(
        `INSERT INTO users(first_name, last_name, email, password_hash)
         VALUES ('Perm', 'Test', 'perm@example.invalid', 'x') RETURNING id`)).rows[0];
    await db.query(
        `INSERT INTO user_mfa(user_id, secret_encrypted, key_version)
         VALUES ($1, 'ciphertext', 1)`, [user.id]);
    const code = (await db.query(
        `INSERT INTO mfa_recovery_codes(user_id, code_hash, code_salt)
         VALUES ($1, 'hash', 'salt') RETURNING id`, [user.id])).rows[0];

    await db.query(upSql);
    await db.query('SET ROLE gnosis_preview_app_next');
    await db.query("SELECT set_config('app.user_id', $1, false)", [String(user.id)]);
    try {
        // Every runtime UPDATE shape from mfaService.js / rotate-mfa-key.js.
        await db.query(
            'UPDATE user_mfa SET last_totp_step = 1, updated_at = now() WHERE user_id = $1',
            [user.id]);
        await db.query(
            `INSERT INTO user_mfa(user_id, secret_encrypted, key_version, enrolled, enrolled_at, updated_at)
             VALUES ($1, 'ciphertext2', 1, FALSE, NULL, now())
             ON CONFLICT (user_id) DO UPDATE
             SET secret_encrypted = EXCLUDED.secret_encrypted,
                 key_version = EXCLUDED.key_version,
                 enrolled = FALSE, enrolled_at = NULL, last_totp_step = NULL,
                 mfa_generation = gen_random_uuid(), updated_at = now()`,
            [user.id]);
        await db.query(
            'UPDATE user_mfa SET enrolled = TRUE, enrolled_at = now(), updated_at = now() WHERE user_id = $1',
            [user.id]);
        await db.query(
            "UPDATE user_mfa SET enrolled = FALSE, enrolled_at = NULL, secret_encrypted = '', updated_at = now() WHERE user_id = $1",
            [user.id]);
        await db.query(
            'UPDATE mfa_recovery_codes SET used_at = now() WHERE id = $1', [code.id]);

        // The excess columns are now denied (42501 insufficient_privilege).
        for (const [statement, params] of [
            ['UPDATE mfa_recovery_codes SET code_hash = $1 WHERE id = $2', ['x', code.id]],
            ['UPDATE mfa_recovery_codes SET code_salt = $1 WHERE id = $2', ['x', code.id]],
            ['UPDATE mfa_recovery_codes SET user_id = $1 WHERE id = $2', [user.id, code.id]],
            ['UPDATE user_mfa SET user_id = $1 WHERE user_id = $2', [user.id, user.id]],
            ['UPDATE user_mfa SET created_at = now() WHERE user_id = $1', [user.id]],
        ]) {
            await assert.rejects(
                () => db.query(statement, params),
                (error) => error.code === '42501',
                statement);
        }
    } finally {
        await db.query('RESET ROLE');
        await db.query("SELECT set_config('app.user_id', '', false)");
    }
});

test('down migration restores table-level UPDATE and PUBLIC EXECUTE', async () => {
    await db.query(upSql);
    assert.equal((await sensitivePairs()).length, 17);
    await db.query(downSql);
    assert.equal((await sensitivePairs()).length, 24);
    assert.equal(await publicExecute('update_bible_search_vector'), true);
    assert.equal(await publicExecute('update_commentary_search_vector'), true);
});
