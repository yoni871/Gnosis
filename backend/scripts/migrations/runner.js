const fs = require('node:fs/promises');
const path = require('node:path');
const { Client } = require('pg');
const { catalog, differences } = require('./catalog');
const { connectionFor, safeError, migrationsDir, baselineName, lockId, projects, projectDir, migrationsTable, baselineCatalogPath } = require('./config');

async function migrationFiles(dir) {
    const files = (await fs.readdir(dir)).filter(name => name.endsWith('.sql')).sort();
    if (!files.length || files[0] !== `${baselineName}.sql` ||
        files.some(name => !/^\d{14}_[a-z][a-z0-9_-]*\.sql$/.test(name)) ||
        new Set(files.map(name => name.slice(0,14))).size !== files.length) {
        throw safeError('Invalid migration filenames or missing baseline.');
    }
    return files.map(name => name.slice(0,-4));
}

// Reviewed late-migration compatibility (Phase 3 Step 4, Route A).
// Hosted Preview applied every app migration except these three, in
// canonical order, before they were reviewed for late application.
// Only this exact shape is accepted, and only while the three files
// match their pinned hashes (checked by the caller): ordinary history
// (files minus the three) is an exact prefix that already includes
// session assurance, and the three appear, if at all, as one
// contiguous block in file order (a prefix of the list, so an
// interrupted run can resume). Unknown names, duplicates, missing
// ordinary migrations, out-of-order or interleaved late rows, and
// any other gap fail closed. This is not general out-of-order
// migration support: no other migration may be late.
const PREVIEW_LATE_MIGRATIONS = [
    '20261109215600_add-passkeys',
    '20261109220000_add-row-level-security',
    '20261217000000_add-user-terms-acceptances',
];
const PREVIEW_LATE_ANCHOR = '20261113000000_mfa-session-assurance';
// Reviewed late-MFA pair (hash-pinned by the caller, like the three
// above): hosted databases applied these after note titles, before
// session assurance, instead of in file order.
const MFA_LATE_MIGRATIONS = [
    '20261109150000_add-totp-mfa',
    '20261112180000_add-mfa-key-version',
];
const MFA_LATE_AFTER = '20261112210000_add-note-titles';

function previewLateHistory(rows, names) {
    const ordinaryNames = names.filter(name => !PREVIEW_LATE_MIGRATIONS.includes(name));
    const ordinaryRows = rows.filter(name => !PREVIEW_LATE_MIGRATIONS.includes(name));
    const lateRows = rows.filter(name => PREVIEW_LATE_MIGRATIONS.includes(name));
    const anchorIndex = ordinaryNames.indexOf(PREVIEW_LATE_ANCHOR);
    if (anchorIndex < 0 || ordinaryRows.length <= anchorIndex
        || ordinaryRows.some((name, i) => name !== ordinaryNames[i])
        || lateRows.some((name, i) => name !== PREVIEW_LATE_MIGRATIONS[i])) {
        return null;
    }
    // The late rows must form one contiguous block after the anchor:
    // everything before the block is ordinary history through at
    // least the anchor, everything after it is later ordinary history.
    const firstLate = rows.findIndex(name => PREVIEW_LATE_MIGRATIONS.includes(name));
    if (firstLate >= 0 && (firstLate <= anchorIndex
        || rows.slice(firstLate, firstLate + lateRows.length).some((name, i) => name !== lateRows[i]))) {
        return null;
    }
    const ordered = [...rows].sort((a, b) => names.indexOf(a) - names.indexOf(b));
    Object.defineProperty(ordered, 'lateHistory', { value: true });
    return ordered;
}

// Combined reviewed shape (Phase 3 Step 4, found live 2026-12-18):
// hosted Preview carries BOTH late shapes at once — the MFA pair
// applied after note titles and before session assurance, and the
// three Preview-late migrations still missing (or appended as one
// contiguous block after the anchor by an interrupted/resumed run).
// Neither single-shape path accepts the combination, so it is
// reviewed explicitly here, and only while every pinned file (the
// MFA pair and the three) still matches its hash: the caller enables
// this path only when both compatibilities are on. Base history
// (files minus the five) must be an exact prefix that already
// includes the anchor; both MFA rows must be present, in approved
// order, after note titles and before the anchor; late rows must be
// a prefix of the three, in dependency order, forming one contiguous
// block after the anchor. Anything else fails closed.
function combinedLateHistory(rows, names) {
    const special = [...MFA_LATE_MIGRATIONS, ...PREVIEW_LATE_MIGRATIONS];
    const baseNames = names.filter(name => !special.includes(name));
    const baseRows = rows.filter(name => !special.includes(name));
    const mfaRows = rows.filter(name => MFA_LATE_MIGRATIONS.includes(name));
    const lateRows = rows.filter(name => PREVIEW_LATE_MIGRATIONS.includes(name));
    const anchorIndex = baseNames.indexOf(PREVIEW_LATE_ANCHOR);
    if (new Set(rows).size !== rows.length
        || rows.some(name => !names.includes(name))
        || anchorIndex < 0 || baseRows.length <= anchorIndex
        || baseRows.some((name, i) => name !== baseNames[i])
        || mfaRows.length !== MFA_LATE_MIGRATIONS.length
        || mfaRows.some((name, i) => name !== MFA_LATE_MIGRATIONS[i])
        || lateRows.some((name, i) => name !== PREVIEW_LATE_MIGRATIONS[i])) {
        return null;
    }
    const noteTitlesAt = rows.indexOf(MFA_LATE_AFTER);
    const anchorAt = rows.indexOf(PREVIEW_LATE_ANCHOR);
    if (noteTitlesAt < 0 || anchorAt < 0
        || mfaRows.some(name => rows.indexOf(name) <= noteTitlesAt
            || rows.indexOf(name) >= anchorAt)) {
        return null;
    }
    const firstLate = rows.findIndex(name => PREVIEW_LATE_MIGRATIONS.includes(name));
    if (firstLate >= 0 && (firstLate <= anchorAt
        || rows.slice(firstLate, firstLate + lateRows.length).some((name, i) => name !== lateRows[i]))) {
        return null;
    }
    const ordered = [...rows].sort((a, b) => names.indexOf(a) - names.indexOf(b));
    Object.defineProperty(ordered, 'lateHistory', { value: true });
    Object.defineProperty(ordered, 'mfaLate', { value: true });
    return ordered;
}

// Pure history validation, exported for unit tests. Returns applied
// names in file order (with mfaLate/lateHistory flags when a reviewed
// late shape was accepted) or throws; never repairs history.
function validateHistoryRows(rows, names, { mfaCompatibility = false, previewCompatibility = false } = {}) {
    if (!rows.some((name, i) => name !== names[i])) return rows;
    if (previewCompatibility) {
        const ordered = previewLateHistory(rows, names);
        if (ordered) return ordered;
    }
    if (mfaCompatibility && previewCompatibility) {
        const ordered = combinedLateHistory(rows, names);
        if (ordered) return ordered;
    }
    if (mfaCompatibility) {
        const approved = MFA_LATE_MIGRATIONS;
        const ordinaryNames = names.filter(name => !approved.includes(name));
        const ordinaryRows = rows.filter(name => !approved.includes(name));
        const mfaRows = rows.filter(name => approved.includes(name));
        if (rows[0] === names[0] && new Set(rows).size === rows.length && rows.every(name => names.includes(name))
            && !ordinaryRows.some((name, i) => name !== ordinaryNames[i])
            && !mfaRows.some((name, i) => name !== approved[i])) {
            const ordered = [...rows].sort((a, b) => names.indexOf(a) - names.indexOf(b));
            Object.defineProperty(ordered, 'mfaLate', { value: true });
            return ordered;
        }
    }
    throw safeError('Migration history does not match the ordered migration files.');
}

// `table` is always one of the allowlisted per-project tracking tables
// (pgmigrations_<project>), never arbitrary input, so interpolating it
// into these fixed-shape queries is safe.
async function history(client, names, table, allowLateIndexes = false, compatibility = {}) {
    const exists = (await client.query(`SELECT to_regclass('public.${table}') IS NOT NULL AS exists`)).rows[0].exists;
    if (!exists) return [];
    const columns = (await client.query(`SELECT column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='${table}' ORDER BY ordinal_position`)).rows;
    if (JSON.stringify(columns) !== JSON.stringify([
        {column_name:'id',data_type:'integer',is_nullable:'NO'},
        {column_name:'name',data_type:'character varying',is_nullable:'NO'},
        {column_name:'run_on',data_type:'timestamp without time zone',is_nullable:'NO'}
    ]) || (await client.query(`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='public.${table}'::regclass AND contype='p'`)).rows[0]?.definition !== 'PRIMARY KEY (id)') {
        throw safeError('Unexpected migration tracking schema; no automatic repair performed.');
    }
    const rows = (await client.query(`SELECT name FROM public.${table} ORDER BY id`)).rows.map(row => row.name);
    if (allowLateIndexes) return require('./localLateIndexes').orderedLocalHistory(rows,names);
    return validateHistoryRows(rows, names, compatibility);
}

// Only fixed labels are public. Never interpolate driver messages, SQL, stack
// traces, connection settings, object names or arbitrary error codes.
function stageError(stage, error) {
    const reasons = {
        '42501':'insufficient privileges', '25006':'read-only transaction',
        '55P03':'lock unavailable or timed out', '57014':'statement cancelled or timed out',
        '42P07':'relation name conflict', '28P01':'authentication failed',
        '3D000':'database unavailable', '08006':'connection failure',
        ECONNREFUSED:'connection refused', ENOTFOUND:'host lookup failed'
    };
    const reason = Object.hasOwn(reasons,error?.code) ? reasons[error.code] : undefined;
    return safeError(`Migration failed at stage [${stage}]${reason ? ` (${reason})` : ''}. Driver details suppressed.`);
}

// A post-baseline migration ships a <name>.catalog.json delta in
// database/migration-catalogs/, generated by diffing the catalog before and
// after applying that migration. The delta lives outside the migrations
// directory because the runner scans every file there, so a non-SQL file in
// that directory would break `up`. Check validates the live schema against
// the baseline plus the deltas of the migrations actually applied to that
// database, so a correctly migrated database matches even though it differs
// from the initial baseline. A migration without a delta file contributes
// nothing: its objects then appear as differences (fail closed), and the
// integration suite pins every real migration's delta. Deltas are addressed
// by migration name from the repo's catalog directory, matching how the
// baseline catalog is loaded, so test directories that copy real migration
// SQL verbatim inherit the real deltas.
async function appliedCatalog(baseline, applied, dir) {
    const byKey = new Map(baseline.map(row => [`${row.kind}:${row.name}`, row]));
    for (const name of applied) {
        if (name === baselineName) continue;
        let delta;
        try {
            delta = JSON.parse(await fs.readFile(path.join(dir, '..', '..', 'migration-catalogs', `${name}.catalog.json`), 'utf8'));
        } catch (error) {
            if (error.code === 'ENOENT') continue;
            throw error;
        }
        if (!delta || typeof delta !== 'object' || !Array.isArray(delta.added) || !Array.isArray(delta.removed)) {
            throw safeError('Invalid migration catalog delta.');
        }
        for (const key of delta.removed) byKey.delete(key);
        for (const row of delta.added) {
            if (!row || typeof row.kind !== 'string' || typeof row.name !== 'string' || !('definition' in row)) {
                throw safeError('Invalid migration catalog delta.');
            }
            byKey.set(`${row.kind}:${row.name}`, row);
        }
    }
    return [...byKey.values()];
}

const keyOf = row => `${row.kind}:${row.name}`;

// Every object a project is known to own: its baseline catalog plus the
// `added` rows of every committed delta for its migrations. Used to
// scope drift detection to one project when several histories share a
// database (tests, local development). Deltas are addressed by migration
// name from the repo's catalog directory, like appliedCatalog does.
async function knownKeys(project) {
    const keys = new Set();
    const baseline = JSON.parse(await fs.readFile(baselineCatalogPath(project), 'utf8'));
    for (const row of baseline) keys.add(keyOf(row));
    const catalogDir = path.resolve(projectDir(project), '../../migration-catalogs');
    for (const file of (await fs.readdir(projectDir(project))).filter(name => name.endsWith('.sql'))) {
        let delta;
        try {
            delta = JSON.parse(await fs.readFile(path.join(catalogDir, `${file.slice(0, -4)}.catalog.json`), 'utf8'));
        } catch (error) {
            if (error.code === 'ENOENT') continue;
            throw error;
        }
        for (const row of delta.added) keys.add(keyOf(row));
    }
    return keys;
}

// clientFactory allows tests to observe/fault-inject real PostgreSQL queries.
// The CLI never accepts or configures this dependency.
async function execute({command, target, project, env = process.env, dir,
    clientFactory = config => new Client(config), allowLateIndexes = false}) {
    if (!projects.includes(project)) throw safeError('An explicit project app, bible, or commentary is required.');
    dir = dir || projectDir(project);
    const table = migrationsTable(project);
    if (allowLateIndexes) await require('./localLateIndexes').validateLocalLateIndexes({target,command,env,dir});
    const config = connectionFor(target, env, project);
    if (target === 'production' && command !== 'check' && env.MIGRATION_CONFIRM_PRODUCTION !== 'yes') {
        throw safeError('Production writes require MIGRATION_CONFIRM_PRODUCTION=yes after operator review.');
    }
    const names = await migrationFiles(dir);
    let expected = JSON.parse(await fs.readFile(baselineCatalogPath(project), 'utf8'));
    // Scope drift detection to this project. In a shared database the
    // other projects' objects are live too; they are not this project's
    // schema. An object owned by this project is never excluded, so
    // bible_books (owned by both Bible and Commentary) is still checked
    // by both. The no-history guard likewise ignores shared objects:
    // bible_books existing because the Bible project created it is not
    // untracked Commentary schema.
    const ownKeys = await knownKeys(project);
    const otherKeys = new Set();
    for (const other of projects.filter(name => name !== project)) {
        for (const key of await knownKeys(other)) otherKeys.add(key);
    }
    const sharedKeys = new Set([...ownKeys].filter(key => otherKeys.has(key)));
    const liveCatalog = async (liveClient) => (await catalog(liveClient))
        .filter(row => !otherKeys.has(keyOf(row)) || ownKeys.has(keyOf(row)));
    const client = clientFactory({...config, connectionTimeoutMillis: 10000,
        application_name: 'gnosis-migrations'});
    // Do not forward driver diagnostics: they can contain credentials or SQL data.
    client.on('error', () => {});
    let locked = false;
    let transactionOpen = false;
    let stage = 'connection';
    let failure;
    let completed = false;
    let runnerQueryError;
    try {
        await client.connect();
        stage = 'session setup';
        await client.query("SET search_path TO public; SET lock_timeout TO '5s'; SET statement_timeout TO '60s'");
        stage = 'locking';
        const lock = await client.query('SELECT pg_try_advisory_lock($1::bigint) AS locked', [lockId]);
        if (!lock.rows[0].locked) throw safeError('Another migration operation is running. Retry later.');
        locked = true;
        stage = 'history validation';
        // Reviewed late migrations are hash-pinned: editing any of
        // these files disables its compatibility path and history
        // validation fails closed until the change is re-reviewed.
        const compatibility = { mfaCompatibility: false, previewCompatibility: false };
        if (project === 'app' && !allowLateIndexes) {
            const { createHash } = require('node:crypto');
            const pinned = async entries => (await Promise.all(entries.map(async ([name, hash]) =>
                names.includes(name)
                && createHash('sha256').update(await fs.readFile(path.join(dir, `${name}.sql`))).digest('hex') === hash))).every(Boolean);
            compatibility.mfaCompatibility = await pinned([
                ['20261109150000_add-totp-mfa', 'ce3d0c3e37f9ebab784f7a13b12764a4e8436e62648de23ba74f67309138acc6'],
                ['20261112180000_add-mfa-key-version', '58c33db89afc2a98a506b00b3c86a412d08bdd7ac1dc7004dd7ab29ef6ccfab8'],
            ]);
            compatibility.previewCompatibility = names.includes(PREVIEW_LATE_ANCHOR) && await pinned([
                ['20261109215600_add-passkeys', '9953f9f66926c3525e47314f92aef900b212b0c4bcc672abf414ef1f1184112d'],
                ['20261109220000_add-row-level-security', '81ed6dce21807940ec17c492b85f1967f0c4ebabe6a722418b47c7cc42e7494c'],
                ['20261217000000_add-user-terms-acceptances', '27e328928d795c0c1c55a680f98d83a85372dada863f3c0019ada77329845db8'],
            ]);
        }
        const applied = await history(client, names, table, allowLateIndexes, compatibility);
        if (applied.mfaLate && command === 'down') throw safeError('Rollback of late MFA history requires an explicit operator plan.');
        if (applied.lateHistory && command === 'down') throw safeError('Rollback of late migration history requires an explicit operator plan.');
        stage = 'schema validation';
        expected = await appliedCatalog(expected, applied, dir);
        const actual = await liveCatalog(client);
        const diff = differences(actual, expected);
        const tables = expected.filter(row => row.kind === 'relation' && row.definition.kind === 'r');
        stage = 'table locking';
        // SHARE locks need UPDATE, DELETE or TRUNCATE, not just SELECT. A schema
        // match alone cannot certify that an application role can adopt it.
        const canLock = diff.length ? null : (await client.query(`SELECT bool_and(
            has_table_privilege(current_user, name, 'UPDATE,DELETE,TRUNCATE')) AS allowed
            FROM unnest($1::text[]) AS name`,
            [tables.map(row => `public."${row.name}"`)])).rows[0].allowed;
        if (command === 'check') {
            completed = true;
            return {project, applied, pending: names.filter(name=>!applied.includes(name)), baselineMatches: diff.length === 0,
                differences: diff, adoptionLockPrivileges: canLock};
        }
        stage = 'schema validation';
        if (command === 'baseline') {
            if (applied.length) throw safeError('Database already has migration history; baseline adoption refused.');
            if (diff.length) throw safeError('Schema differs from the baseline. Run db:migrate:check; no adoption performed.');
            stage = 'table locking';
            if (!canLock) throw safeError('Baseline adoption requires SHARE-lock privileges on every application table. Use an authorized migration role; privileges and locks are not automatically changed.');
            // Adoption has exactly one transaction owner: this wrapper.
            // The runner is used only to mark one migration, never to apply DDL.
            stage = 'transaction begin';
            await client.query('BEGIN');
            transactionOpen = true;
            // Prevent concurrent writes/DDL on known tables while revalidating.
            stage = 'table locking';
            await client.query(`LOCK TABLE ${tables.map(row => `public."${row.name}"`).join(',')} IN SHARE MODE`);
            stage = 'revalidation';
            if (differences(await liveCatalog(client), expected).length) throw safeError('Schema changed during validation.');
        } else if (!applied.length && actual.some(row => !sharedKeys.has(keyOf(row)))) {
            throw safeError('Existing schema has no history. Use validated baseline adoption; baseline DDL was not run.');
        }
        if (command === 'down' && applied.length <= 1) throw safeError('The baseline is irreversible.');
        stage = command === 'baseline' ? 'fake-runner' : 'migration runner';
        const { runner } = await import('node-pg-migrate');
        // Observe the pinned runner's history DDL without taking transaction
        // ownership from it or exposing its potentially sensitive wrapped errors.
        const runnerClient = {query: async (...args) => {
            const sql = typeof args[0] === 'string' ? args[0] : args[0].text;
            stage = new RegExp(`^(CREATE|ALTER) TABLE "public"."${table}"(?:\\s|$)`).test(sql)
                ? 'history creation' : command === 'baseline' ? 'fake-runner' : 'migration runner';
            try { return await client.query(...args); }
            catch (error) { runnerQueryError = error; throw error; }
        }};
        const result = await runner({dbClient:runnerClient, dir, migrationsTable:table, schema:'public',
            direction: command === 'down' ? 'down' : 'up', count: command === 'baseline' || command === 'down' ? 1 : Infinity,
            fake:command === 'baseline', checkOrder:!allowLateIndexes && !applied.mfaLate && !applied.lateHistory,
            // The wrapper owns the advisory lock for the complete operation.
            // Ordinary up/down transaction ownership remains with the runner.
            noLock:true, singleTransaction:command !== 'baseline',
            logger:{info() {}, warn() {}, error() {}}});
        if (command === 'baseline') {
            stage = 'commit';
            await client.query('COMMIT');
            transactionOpen = false;
        }
        completed = true;
        return {migrations:result.map(row => row.name)};
    } catch (error) {
        failure = error.safe ? safeError(`Migration failed at stage [${stage}]. ${error.message}`)
            : stageError(stage, runnerQueryError || error);
        if (stage === 'commit') failure.message += ' Commit outcome may be uncertain; check history before retrying.';
        if (transactionOpen) {
            try { await client.query('ROLLBACK'); }
            catch { failure.message += ' Cleanup failed at stage [rollback]; verify history before retrying.'; }
        }
        throw failure;
    } finally {
        const cleanup = [];
        if (locked) {
            try {
                const result = await client.query('SELECT pg_advisory_unlock($1::bigint) AS released', [lockId]);
                if (!result.rows[0]?.released) cleanup.push('advisory unlock');
            } catch { cleanup.push('advisory unlock'); }
        }
        try { await client.end(); } catch { cleanup.push('connection close'); }
        if (cleanup.length) {
            const message = ` Cleanup failed at stage [${cleanup.join(', ')}]. ${completed ? 'Operation completed; do not blindly retry.' : 'Verify history before retrying.'} Driver details suppressed.`;
            if (failure) failure.message += message;
            else throw safeError(message.trim());
        }
    }
}

module.exports = { execute, migrationFiles, validateHistoryRows, PREVIEW_LATE_MIGRATIONS };
