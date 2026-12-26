#!/usr/bin/env node
'use strict';

// Disposable local-only rehearsal. Does not read a caller's database URLs.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { Client } = require('pg');
const backup = require('./encrypted-backup');

function docker(args) {
    const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 120000 });
    if (result.status !== 0) throw new Error('Disposable Docker operation failed.');
    return result.stdout.trim();
}

function postgresClientMajor(binary) {
    const result = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: 10000 });
    const match = /^pg_(?:dump|restore) \(PostgreSQL\) (\d+)\./.exec(result.stdout || '');
    if (result.status !== 0 || !match) throw new Error(`${binary} client is unavailable.`);
    return match[1];
}

function verifyRestore(sourceUrl, targetUrl) {
    return spawnSync(process.execPath, [path.join(__dirname, 'verify-restore.js')], {
        encoding: 'utf8', timeout: 120000,
        env: { ...process.env, RESTORE_SOURCE_DATABASE_URL: sourceUrl, RESTORE_TARGET_DATABASE_URL: targetUrl },
    });
}

async function main() {
    delete process.env.GNOSIS_BACKUP_ALLOW_REMOTE;
    assert.throws(() => backup.connection('postgresql://u:p@db.example.invalid/app?sslmode=verify-full', 'app'), /explicit opt-in/);
    assert.throws(() => backup.connection('postgresql://u:p@db.example.invalid/app?sslmode=verify-full', 'app', true), /loopback/);
    assert.throws(() => backup.connection('postgresql://u:p@127.0.0.1/app?sslmode=disable', 'app'), /unsupported/);
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gnosis-backup-test-'));
    await fs.chmod(root, 0o700);
    let container;
    try {
        const major = postgresClientMajor('pg_dump');
        if (major !== postgresClientMajor('pg_restore') || !['14', '18'].includes(major)) {
            throw new Error('The rehearsal requires matching PostgreSQL 14 or 18 client tools.');
        }
        container = docker(['run', '--detach', '--rm', '--publish', '127.0.0.1::5432',
            '--env', 'POSTGRES_HOST_AUTH_METHOD=trust', `postgres:${major}`]);
        const port = Number(docker(['port', container, '5432/tcp']).split(':').at(-1));
        assert.ok(Number.isInteger(port) && port > 0);
        const url = name => `postgresql://postgres:synthetic@127.0.0.1:${port}/${name}`;
        let admin;
        for (let attempt = 0; attempt < 60; attempt++) {
            try {
                admin = new Client({ connectionString: url('postgres'), connectionTimeoutMillis: 1000 });
                await admin.connect(); break;
            } catch { await admin?.end().catch(() => {}); await new Promise(resolve => setTimeout(resolve, 250)); }
        }
        if (!admin) throw new Error('Disposable PostgreSQL did not start.');
        try {
            for (const name of ['app_source','bible_source','commentary_source','app_target','bible_target','commentary_target']) {
                await admin.query(`CREATE DATABASE ${name}`);
            }
            await admin.query("CREATE ROLE backup_reader LOGIN PASSWORD 'synthetic'; CREATE ROLE verify_bypass LOGIN BYPASSRLS PASSWORD 'synthetic'");
        } finally { await admin.end(); }
        const clients = {};
        try {
            for (const project of ['app', 'bible', 'commentary']) {
                clients[project] = new Client({ connectionString: url(`${project}_source`) });
                await clients[project].connect();
            }
            await clients.bible.query(`CREATE TABLE bible_books(id integer PRIMARY KEY, name text);
                CREATE TABLE bible_translations(id integer PRIMARY KEY, abbreviation text);
                CREATE TABLE bible_verses(id integer PRIMARY KEY, text text);
                INSERT INTO bible_books VALUES (1,'Synthetic Book');
                INSERT INTO bible_translations VALUES (1,'SYN');`);
            await clients.commentary.query(`CREATE TABLE bible_books(id integer PRIMARY KEY, name text);
                CREATE TABLE sources(id integer PRIMARY KEY, title text);
                CREATE TABLE commentaries(id integer PRIMARY KEY, title text);
                CREATE TABLE commentary_entries(id integer PRIMARY KEY, book_id integer, content text);
                INSERT INTO bible_books VALUES (1,'Synthetic Book');
                INSERT INTO commentaries VALUES (1,'Synthetic Commentary');
                INSERT INTO commentary_entries VALUES (1,1,'Synthetic entry');`);
            await clients.app.query(`CREATE TABLE users(id integer PRIMARY KEY, email text);
                CREATE TABLE notes(id integer PRIMARY KEY, user_id integer, book_id integer, content text);
                CREATE TABLE bookmarks(id integer PRIMARY KEY, user_id integer, book_id integer);
                CREATE TABLE highlights(id integer PRIMARY KEY, user_id integer, book_id integer);
                CREATE TABLE user_reading_state(user_id integer PRIMARY KEY, book_id integer, commentary_id integer);
                CREATE TABLE licensed_chapter_cache(id integer PRIMARY KEY, book_id integer, translation_id integer);
                ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
                ALTER TABLE notes FORCE ROW LEVEL SECURITY;
                CREATE POLICY user_isolation ON notes USING (user_id = current_setting('app.user_id', true)::integer);
                INSERT INTO notes VALUES (1,7,1,'synthetic private note');
                INSERT INTO bookmarks VALUES (1,7,1);
                INSERT INTO highlights VALUES (1,7,1);
                INSERT INTO user_reading_state VALUES (7,1,1);
                INSERT INTO licensed_chapter_cache VALUES (1,1,1);
                GRANT USAGE ON SCHEMA public TO backup_reader;
                GRANT SELECT ON notes TO backup_reader;`);
        } finally { await Promise.all(Object.values(clients).map(client => client.end())); }

        const key = crypto.randomBytes(32);
        process.env.GNOSIS_BACKUP_KEY_HEX = key.toString('hex');
        for (const project of ['app','bible','commentary']) {
            process.env[`GNOSIS_BACKUP_${project.toUpperCase()}_URL`] = url(`${project}_source`);
            process.env[`GNOSIS_RESTORE_${project.toUpperCase()}_URL`] = url(`${project}_target`);
        }
        // A normal app-like role cannot silently dump FORCE RLS rows.
        const appUrl = process.env.GNOSIS_BACKUP_APP_URL;
        process.env.GNOSIS_BACKUP_APP_URL = appUrl.replace('postgres:synthetic', 'backup_reader:synthetic');
        await assert.rejects(backup.backup(root, key), /cannot bypass FORCE RLS/);
        process.env.GNOSIS_BACKUP_APP_URL = appUrl;
        process.env.GNOSIS_BACKUP_COMMENTARY_URL = process.env.GNOSIS_BACKUP_BIBLE_URL;
        await assert.rejects(backup.backup(root, key), /distinct source database/);
        process.env.GNOSIS_BACKUP_COMMENTARY_URL = url('commentary_source');
        process.env.GNOSIS_BACKUP_APP_URL = url('bible_source');
        await assert.rejects(backup.backup(root, key), /distinct source database/);
        process.env.GNOSIS_BACKUP_BIBLE_URL = url('commentary_source');
        process.env.GNOSIS_BACKUP_COMMENTARY_URL = url('app_source');
        await assert.rejects(backup.backup(root, key), /expected project tables are missing/);
        process.env.GNOSIS_BACKUP_APP_URL = appUrl;
        process.env.GNOSIS_BACKUP_BIBLE_URL = url('bible_source');
        process.env.GNOSIS_BACKUP_COMMENTARY_URL = url('commentary_source');

        const bundle = await backup.backup(root, key);
        assert.equal((await fs.stat(bundle)).mode & 0o777, 0o700);
        assert.equal((await fs.stat(path.join(bundle, 'app.dump.gnb'))).mode & 0o777, 0o600);
        const result = await backup.openedBundle(bundle, key, async manifest => manifest);
        assert.equal(result.projects.app.counts.notes, '1');
        assert.deepEqual(result.projects.app.forced, ['notes']);
        const occupied = new Client({ connectionString: url('bible_target') });
        await occupied.connect();
        try {
            await occupied.query('CREATE TABLE rehearsal_obstacle(id integer)');
            await assert.rejects(backup.restore(bundle, key), /bible: restore target must be empty/);
            const untouched = new Client({ connectionString: url('app_target') });
            await untouched.connect();
            try {
                assert.equal((await untouched.query("SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='public' AND c.relkind='r'")).rows[0].n, 0);
            } finally { await untouched.end(); }
            await occupied.query('DROP TABLE rehearsal_obstacle');
        } finally { await occupied.end(); }
        assert.equal((await backup.restore(bundle, key)).verified, true);
        // Verification must read complete FORCE RLS tables without changing
        // either database. A non-bypass role must fail rather than see 0 = 0.
        let verification = verifyRestore(url('app_source'), url('app_target'));
        assert.equal(verification.status, 0, verification.stderr);
        assert.deepEqual(JSON.parse(verification.stdout).forceMismatch, []);
        const restrictedUrl = name => url(name).replace('postgres:synthetic', 'backup_reader:synthetic');
        const targetGrant = new Client({ connectionString: url('app_target') });
        await targetGrant.connect();
        try { await targetGrant.query('GRANT USAGE ON SCHEMA public TO backup_reader; GRANT SELECT ON ALL TABLES IN SCHEMA public TO backup_reader'); }
        finally { await targetGrant.end(); }
        const sourceGrant = new Client({ connectionString: url('app_source') });
        await sourceGrant.connect();
        try { await sourceGrant.query('GRANT SELECT ON ALL TABLES IN SCHEMA public TO backup_reader'); }
        finally { await sourceGrant.end(); }
        verification = verifyRestore(restrictedUrl('app_source'), restrictedUrl('app_target'));
        assert.equal(verification.status, 1);
        assert.match(verification.stderr, /requires a role that can read all RLS rows/);
        const missingGrant = new Client({ connectionString: url('app_source') });
        await missingGrant.connect();
        try { await missingGrant.query('GRANT USAGE ON SCHEMA public TO verify_bypass; GRANT SELECT ON ALL TABLES IN SCHEMA public TO verify_bypass; REVOKE SELECT ON bookmarks FROM verify_bypass'); }
        finally { await missingGrant.end(); }
        const bypassTargetGrant = new Client({ connectionString: url('app_target') });
        await bypassTargetGrant.connect();
        try { await bypassTargetGrant.query('GRANT USAGE ON SCHEMA public TO verify_bypass; GRANT SELECT ON ALL TABLES IN SCHEMA public TO verify_bypass'); }
        finally { await bypassTargetGrant.end(); }
        const bypassUrl = name => url(name).replace('postgres:synthetic', 'verify_bypass:synthetic');
        verification = verifyRestore(bypassUrl('app_source'), bypassUrl('app_target'));
        assert.equal(verification.status, 1, 'a source table without SELECT must not disappear from verification');
        assert.match(verification.stderr, /requires a role that can read all RLS rows/);
        const flags = new Client({ connectionString: url('app_source') });
        await flags.connect();
        try {
            const state = await flags.query("SELECT relforcerowsecurity FROM pg_class WHERE oid = 'notes'::regclass");
            assert.equal(state.rows[0].relforcerowsecurity, true);
        } finally { await flags.end(); }
        const restored = new Client({ connectionString: url('app_target') });
        await restored.connect();
        try {
            assert.equal((await restored.query('SELECT content FROM notes WHERE id=1')).rows[0].content, 'synthetic private note');
            await restored.query('CREATE TABLE unexpected_target_table(id integer)');
            verification = verifyRestore(url('app_source'), url('app_target'));
            assert.equal(verification.status, 1);
            assert.deepEqual(JSON.parse(verification.stdout).tableSetMismatch, ['unexpected_target_table']);
            await restored.query('DROP TABLE unexpected_target_table');
            await restored.query('UPDATE notes SET book_id=999 WHERE id=1');
            const bible = new Client({ connectionString: url('bible_target') });
            const commentary = new Client({ connectionString: url('commentary_target') });
            await bible.connect(); await commentary.connect();
            try {
                await assert.rejects(backup.crossProjectIntegrity({ app: restored, bible, commentary }), /Cross-project reference mismatch/);
                await restored.query('UPDATE notes SET book_id=1 WHERE id=1');
                await commentary.query('DELETE FROM bible_books WHERE id=1');
                await assert.rejects(backup.crossProjectIntegrity({ app: restored, bible, commentary }), /book catalogs differ/);
            } finally { await bible.end(); await commentary.end(); }
        } finally { await restored.end(); }
        await assert.rejects(backup.restore(bundle, key), /target must be empty/);
        await assert.rejects(backup.openedBundle(bundle, crypto.randomBytes(32), async () => {}));
        const file = path.join(bundle, 'app.dump.gnb');
        const bytes = await fs.readFile(file);
        bytes[40] ^= 1;
        await fs.writeFile(file, bytes);
        await assert.rejects(backup.openedBundle(bundle, key, async () => {}), /hash mismatch/);
        const partial = await fs.mkdtemp(path.join(root, 'incomplete-'));
        await assert.rejects(backup.openedBundle(partial, key, async () => {}));
        console.log('PASS: three encrypted backups, authenticated verification, isolated restore, RLS fail-closed, cross-project integrity, and corruption rejection.');
    } finally {
        if (container) docker(['rm', '-f', container]);
        await fs.rm(root, { recursive: true, force: true });
        for (const project of ['APP','BIBLE','COMMENTARY']) {
            delete process.env[`GNOSIS_BACKUP_${project}_URL`]; delete process.env[`GNOSIS_RESTORE_${project}_URL`];
        }
        delete process.env.GNOSIS_BACKUP_KEY_HEX;
    }
}

main().catch(error => { console.error(`Backup rehearsal failed: ${error.message}`); process.exitCode = 1; });
