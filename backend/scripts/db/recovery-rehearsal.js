'use strict';

// Isolated disaster-recovery rehearsal for the three Gnosis databases.
//
// Usage:
//   GNOSIS_BACKUP_KEY_HEX=<64 hex chars> \
//   GNOSIS_RESTORE_APP_URL=postgresql://...@127.0.0.1:.../app_target \
//   GNOSIS_RESTORE_BIBLE_URL=postgresql://...@127.0.0.1:.../bible_target \
//   GNOSIS_RESTORE_COMMENTARY_URL=postgresql://...@127.0.0.1:.../commentary_target \
//     npm run db:recovery-rehearsal -- <bundle-dir> [--max-age-hours N] [--json]
//
// Optional, for full post-restore privilege/RLS verification as the
// runtime roles (all three or none; loopback only):
//   GNOSIS_REHEARSAL_RUNTIME_APP_URL / _BIBLE_URL / _COMMENTARY_URL
//
// The rehearsal, in order:
//   1. verifies bundle integrity without restoring
//      (verify-backup-integrity.js) — a failed bundle is never restored;
//   2. restores all three projects into distinct, empty, LOOPBACK-ONLY
//      disposable databases (encrypted-backup.js restore; non-loopback
//      targets are refused before anything is written);
//   3. verifies after restoration: row counts and FORCE RLS flags
//      against the sealed manifest and cross-project references (inside
//      restore), then structural permission/RLS checks (no PUBLIC
//      grants, no default ACLs beyond the owner, App RLS tables
//      enabled + forced with policies) reusing the catalog queries from
//      verify-database-security.js (#539). When runtime-role URLs are
//      supplied, the full #539 verifier also runs per project as those
//      roles;
//   4. reports measured RTO and RPO (see below).
//
// Definitions:
//   RTO (recovery time objective, measured): wall-clock from rehearsal
//     start (integrity verification) to verified-ready (post-restore
//     checks complete), with per-phase and per-project breakdowns. This
//     measures the bundle-to-verified-databases path in the rehearsal
//     environment; it does not include incident detection, approval,
//     provisioning, grant recreation, or cutover.
//   RPO (recovery point objective, measured): the bundle recovery
//     point is the OLDEST of the three project snapshot timestamps
//     (manifest checkedAt); RPO exposure at rehearsal start is start
//     time minus recovery point, and the cross-project snapshot skew
//     is reported alongside. With a backup schedule operating, the
//     achievable RPO is bounded by the schedule interval plus this
//     skew; without one, exposure grows until the next bundle.
//
// Nothing here contacts a hosted database, provisions infrastructure,
// or promotes restored data. Restored databases are disposable drill
// artifacts: dispose of them after the rehearsal. Key material,
// connection strings, and row data are never printed.
//
// Exit 0: rehearsal passed. Exit 1: findings or restore failure.
// Exit 2: usage/configuration error.

const { Client } = require('pg');
const { performance } = require('node:perf_hooks');

const backup = require('./encrypted-backup');
const { verifyBundleIntegrity } = require('./verify-backup-integrity');
const security = require('./verify-database-security');

const { PROJECTS } = backup;

class UsageError extends Error {}

function result(status, scope, check, detail) {
    return { status, scope, check, detail };
}
const pass = (scope, check, detail) => result('PASS', scope, check, detail);
const fail = (scope, check, detail) => result('FAIL', scope, check, detail);
const info = (scope, check, detail) => result('INFO', scope, check, detail);

function parseArgs(argv = []) {
    const options = { bundleDir: null, maxAgeMs: null, json: false, help: false };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--help' || arg === '-h') {
            options.help = true;
        } else if (arg === '--json') {
            options.json = true;
        } else if (arg === '--max-age-hours' || arg.startsWith('--max-age-hours=')) {
            const value = arg === '--max-age-hours' ? argv[++i]
                : arg.slice('--max-age-hours='.length);
            const hours = Number(value);
            if (!value || !Number.isFinite(hours) || hours <= 0) {
                throw new UsageError('--max-age-hours requires a positive number.');
            }
            options.maxAgeMs = hours * 60 * 60 * 1000;
        } else if (arg.startsWith('-')) {
            throw new UsageError('Unknown argument.');
        } else if (options.bundleDir === null) {
            options.bundleDir = arg;
        } else {
            throw new UsageError('Exactly one bundle directory is required.');
        }
    }
    if (!options.help && !options.bundleDir) {
        throw new UsageError('A bundle directory is required.');
    }
    return options;
}

// Restore and runtime targets must be distinct loopback databases.
// backup.connection(..., true) enforces loopback; any violation is a
// configuration error (exit 2), never a finding against the bundle.
function resolveTargets(env = process.env) {
    const restore = {};
    for (const project of PROJECTS) {
        const name = `GNOSIS_RESTORE_${project.toUpperCase()}_URL`;
        if (!env[name]) throw new UsageError(`${name} is required.`);
        try {
            restore[project] = {
                url: env[name],
                config: backup.connection(env[name], project, true),
            };
        } catch (error) {
            throw new UsageError(`${name}: ${error.message}`);
        }
    }
    const distinct = new Set(PROJECTS.map((project) => {
        const c = restore[project].config;
        return `${c.host}:${c.port}/${c.database}`;
    }));
    if (distinct.size !== PROJECTS.length) {
        throw new UsageError('Each restore target must be a distinct loopback database.');
    }

    const runtimeNames = PROJECTS.map(
        (project) => `GNOSIS_REHEARSAL_RUNTIME_${project.toUpperCase()}_URL`);
    const runtimeSet = runtimeNames.filter((name) => env[name]);
    let runtime = null;
    if (runtimeSet.length > 0) {
        if (runtimeSet.length !== PROJECTS.length) {
            throw new UsageError(
                'Runtime-role verification requires all three ' +
                'GNOSIS_REHEARSAL_RUNTIME_<PROJECT>_URL values, or none.');
        }
        runtime = {};
        for (const project of PROJECTS) {
            const name = `GNOSIS_REHEARSAL_RUNTIME_${project.toUpperCase()}_URL`;
            try {
                runtime[project] = {
                    url: env[name],
                    config: backup.connection(env[name], project, true),
                };
            } catch (error) {
                throw new UsageError(`${name}: ${error.message}`);
            }
            const c = runtime[project].config;
            const r = restore[project].config;
            if (c.host !== r.host || c.port !== r.port || c.database !== r.database) {
                throw new UsageError(
                    `${name} must target the same loopback database as the ` +
                    `${project} restore target.`);
            }
        }
    }
    return { restore, runtime };
}

// Pure timing summary. marks: {start, integrityDone, restoreDone,
// verifiedDone, projectRestoreStart{}, projectRestored{}, projectVerifyStart{},
// projectVerified{}} as epoch ms. RTO is start -> verifiedDone.
function summarizeTimings(marks) {
    const duration = (from, to) => (from == null || to == null ? null : to - from);
    const projects = {};
    for (const project of PROJECTS) {
        projects[project] = {
            restoreMs: duration(
                marks.projectRestoreStart?.[project],
                marks.projectRestored?.[project]),
            verifyMs: duration(
                marks.projectVerifyStart?.[project],
                marks.projectVerified?.[project]),
        };
    }
    return {
        integrityMs: duration(marks.start, marks.integrityDone),
        restoreMs: duration(marks.integrityDone, marks.restoreDone),
        postRestoreVerifyMs: duration(marks.restoreDone, marks.verifiedDone),
        rtoMs: duration(marks.start, marks.verifiedDone),
        projects,
    };
}

// Structural post-restore permission/RLS evaluation over catalog rows
// collected with the #539 verifier's queries. This checks what a
// --no-owner --no-acl restore must preserve by itself: no PUBLIC
// grants, no default ACLs beyond the owner, and (App) every RLS table
// present with RLS enabled + forced and at least one policy, including
// every table the manifest recorded as FORCE'd. Runtime-role privilege
// verification is separate (verifyTarget as the runtime role), because
// grants are recreated by the operator, not carried by the bundle.
function evaluateStructural(rows, project, manifestEntry) {
    const results = [];
    const publicGrants = rows.publicGrants || [];
    if (publicGrants.length > 0) {
        for (const row of publicGrants) {
            const object = row.column_name
                ? `${row.table_name}.${row.column_name}` : row.table_name;
            results.push(fail(project, 'post-restore PUBLIC grants',
                `PUBLIC holds ${row.privilege_type} on ${object}`));
        }
    } else {
        results.push(pass(project, 'post-restore PUBLIC grants',
            'no PUBLIC table or column grants'));
    }

    const defaultAclGrants = rows.defaultAclGrants || [];
    if (defaultAclGrants.length > 0) {
        for (const row of defaultAclGrants) {
            results.push(fail(project, 'post-restore default privileges',
                `default ACL owned by ${row.owner} grants ${row.privilege_type} to ${row.grantee_name}`));
        }
    } else {
        results.push(pass(project, 'post-restore default privileges',
            'no default ACL grants beyond the owner'));
    }

    if (project === 'app') {
        const byTable = new Map((rows.rlsTables || [])
            .map((row) => [row.table_name, row]));
        for (const tableName of security.RLS_TABLES) {
            const row = byTable.get(tableName);
            if (!row) {
                results.push(fail(project, 'post-restore row-level security',
                    `${tableName} is missing from the restored public schema`));
                continue;
            }
            const problems = [];
            if (row.rls_enabled !== true) problems.push('RLS not enabled');
            if (row.rls_forced !== true) problems.push('RLS not forced');
            if (!row.policy_count || Number(row.policy_count) < 1) {
                problems.push('no RLS policy');
            }
            if (problems.length > 0) {
                results.push(fail(project, 'post-restore row-level security',
                    `${tableName}: ${problems.join('; ')}`));
            } else {
                results.push(pass(project, 'post-restore row-level security',
                    `${tableName}: enabled, forced, ${row.policy_count} ` +
                    `polic${Number(row.policy_count) === 1 ? 'y' : 'ies'}`));
            }
        }
        const manifestForced = manifestEntry?.forced || [];
        const lostForce = manifestForced.filter((tableName) => {
            const row = byTable.get(tableName);
            return !row || row.rls_forced !== true;
        });
        if (lostForce.length > 0) {
            results.push(fail(project, 'post-restore FORCE RLS vs manifest',
                `manifest FORCE table(s) not forced after restore: ${lostForce.join(', ')}`));
        } else if (manifestForced.length > 0) {
            results.push(pass(project, 'post-restore FORCE RLS vs manifest',
                `all ${manifestForced.length} manifest FORCE table(s) still forced`));
        }
    }
    return results;
}

async function collectStructuralRows(config) {
    const client = new Client({
        host: config.host,
        port: config.port,
        database: config.database,
        user: config.user,
        password: config.password,
        ssl: false, // loopback enforced by resolveTargets
        connectionTimeoutMillis: 10000,
        statement_timeout: 10000,
        lock_timeout: 5000,
    });
    try {
        await client.connect();
        await client.query('BEGIN READ ONLY');
        try {
            const publicGrants = (await client.query(security.QUERIES.publicGrants)).rows;
            const defaultAclGrants =
                (await client.query(security.QUERIES.defaultAclGrants)).rows;
            const rlsTables = (await client.query(
                security.QUERIES.rlsTables, [security.RLS_TABLES])).rows;
            return { publicGrants, defaultAclGrants, rlsTables };
        } finally {
            await client.query('ROLLBACK').catch(() => {});
        }
    } finally {
        await client.end().catch(() => {});
    }
}

async function runRehearsal(bundleDir, key, {
    env = process.env,
    now = () => Date.now(),
    elapsedNow = () => performance.now(),
    maxAgeMs = null,
} = {}) {
    const targets = resolveTargets(env); // UsageError on bad config
    const marks = {
        start: elapsedNow(),
        projectRestoreStart: {},
        projectRestored: {},
        projectVerifyStart: {},
        projectVerified: {},
    };
    const results = [];

    const integrity = await verifyBundleIntegrity(bundleDir, key, {
        now: now(),
        maxAgeMs,
    });
    marks.integrityDone = elapsedNow();
    results.push(...integrity.results);
    const rpo = {
        recoveryPoint: integrity.recoveryPointMs === null
            ? null : new Date(integrity.recoveryPointMs).toISOString(),
        crossProjectSkewSeconds: integrity.skewMs === null
            ? null : Math.round(integrity.skewMs / 1000),
        exposureAtStartHours: integrity.ageMs === null
            ? null : Number((integrity.ageMs / 3600000).toFixed(3)),
    };
    if (integrity.exitCode !== 0) {
        results.push(fail('rehearsal', 'restore',
            'not attempted: bundle integrity verification failed'));
        return { exitCode: 1, results, rpo, timings: summarizeTimings(marks) };
    }

    // backup.restore reads GNOSIS_RESTORE_<PROJECT>_URL from process.env;
    // pin it to the validated targets for the duration of the restore.
    const pinned = {};
    for (const project of PROJECTS) {
        const name = `GNOSIS_RESTORE_${project.toUpperCase()}_URL`;
        pinned[name] = process.env[name];
        process.env[name] = targets.restore[project].url;
    }
    try {
        await backup.restore(bundleDir, key, {
            onProjectRestoreStart: (project) => {
                marks.projectRestoreStart[project] = elapsedNow();
            },
            onProjectRestored: (project) => {
                marks.projectRestored[project] = elapsedNow();
            },
            onProjectVerifyStart: (project) => {
                marks.projectVerifyStart[project] = elapsedNow();
            },
            onProjectVerified: (project) => {
                marks.projectVerified[project] = elapsedNow();
            },
        });
    } catch (error) {
        // encrypted-backup error messages are written to be safe to emit
        // (no connection details); surface the reason, nothing else.
        results.push(fail('rehearsal', 'restore', error.message));
        return { exitCode: 1, results, rpo, timings: summarizeTimings(marks) };
    } finally {
        for (const [name, value] of Object.entries(pinned)) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    }
    marks.restoreDone = elapsedNow();
    results.push(pass('rehearsal', 'data integrity',
        'row counts and FORCE RLS flags match the sealed manifest for all ' +
        'three projects; cross-project references verified'));

    for (const project of PROJECTS) {
        try {
            const rows = await collectStructuralRows(targets.restore[project].config);
            results.push(...evaluateStructural(
                rows, project, integrity.manifest.projects[project]));
        } catch {
            results.push(fail(project, 'post-restore structural checks',
                'catalog verification query failed on the restored database'));
        }
    }

    if (targets.runtime) {
        for (const project of PROJECTS) {
            const c = targets.runtime[project].config;
            const target = {
                projects: [project],
                scope: project,
                url: targets.runtime[project].url,
                host: c.host,
                database: c.database,
                role: c.user,
                loopback: true,
                targetKey: `${c.host}/${c.database}`,
            };
            const runtimeResults = await security.verifyTarget(target);
            results.push(...runtimeResults.map((entry) => ({
                ...entry,
                check: `post-restore runtime ${entry.check}`,
            })));
        }
    } else {
        results.push(info('rehearsal', 'post-restore runtime privileges',
            'not verified: no GNOSIS_REHEARSAL_RUNTIME_<PROJECT>_URL supplied; ' +
            'recreate grants and run db:verify-security as the runtime roles ' +
            'before accepting traffic'));
    }

    marks.verifiedDone = elapsedNow();
    const timings = summarizeTimings(marks);
    const exitCode = results.some((entry) => entry.status === 'FAIL') ? 1 : 0;
    return { exitCode, results, rpo, timings };
}

const USAGE = [
    'Usage: npm run db:recovery-rehearsal -- <bundle-dir> [--max-age-hours N] [--json]',
    'Isolated recovery rehearsal: bundle integrity, restore into distinct',
    'empty loopback databases, post-restore integrity/permissions/RLS',
    'checks, measured RTO/RPO. Requires GNOSIS_BACKUP_KEY_HEX and',
    'GNOSIS_RESTORE_APP_URL / _BIBLE_URL / _COMMENTARY_URL (loopback only).',
    'Exit 0 pass, 1 findings, 2 usage/configuration error.',
].join('\n');

async function main(argv = process.argv.slice(2), env = process.env) {
    let options;
    let key;
    try {
        options = parseArgs(argv);
        if (options.help) {
            console.log(USAGE);
            return 0;
        }
        const previous = process.env.GNOSIS_BACKUP_KEY_HEX;
        process.env.GNOSIS_BACKUP_KEY_HEX = env.GNOSIS_BACKUP_KEY_HEX;
        try {
            key = backup.keyFromEnvironment();
        } finally {
            if (previous === undefined) delete process.env.GNOSIS_BACKUP_KEY_HEX;
            else process.env.GNOSIS_BACKUP_KEY_HEX = previous;
        }
        resolveTargets(env); // fail as usage/config before touching anything
    } catch (error) {
        console.error(`ERROR ${error.message}`);
        console.error(USAGE);
        return 2;
    }

    const outcome = await runRehearsal(options.bundleDir, key, {
        env,
        maxAgeMs: options.maxAgeMs,
    });
    if (options.json) {
        console.log(JSON.stringify({
            verified: outcome.exitCode === 0,
            rpo: outcome.rpo,
            rto: outcome.timings,
            results: outcome.results,
        }, null, 2));
        return outcome.exitCode;
    }
    for (const entry of outcome.results) {
        console.log(`${entry.status} [${entry.scope}] ${entry.check}: ${entry.detail}`);
    }
    const t = outcome.timings;
    const seconds = (ms) => (ms === null ? 'n/a' : `${(ms / 1000).toFixed(2)}s`);
    console.log(
        `INFO [rehearsal] RPO: recovery point ${outcome.rpo.recoveryPoint}, ` +
        `cross-project skew ${outcome.rpo.crossProjectSkewSeconds}s, ` +
        `exposure at start ${outcome.rpo.exposureAtStartHours}h`);
    console.log(
        `INFO [rehearsal] RTO: total ${seconds(t.rtoMs)} ` +
        `(integrity ${seconds(t.integrityMs)}, restore ${seconds(t.restoreMs)}, ` +
        `post-restore verify ${seconds(t.postRestoreVerifyMs)}); per project ` +
        PROJECTS.map((p) => `${p} restore ${seconds(t.projects[p].restoreMs)}` +
            ` verify ${seconds(t.projects[p].verifyMs)}`).join(', '));
    const failures = outcome.results.filter((entry) => entry.status === 'FAIL').length;
    console.log(failures === 0
        ? 'Recovery rehearsal: PASS'
        : `Recovery rehearsal: FAIL (${failures} finding${failures === 1 ? '' : 's'})`);
    return outcome.exitCode;
}

if (require.main === module) {
    main()
        .then((exitCode) => { process.exitCode = exitCode; })
        .catch(() => {
            console.error('ERROR recovery rehearsal could not complete');
            process.exitCode = 2;
        });
}

module.exports = {
    UsageError,
    evaluateStructural,
    main,
    parseArgs,
    resolveTargets,
    runRehearsal,
    summarizeTimings,
};
