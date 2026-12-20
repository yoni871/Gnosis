'use strict';

// Read-only database security verification for Gnosis.
//
// Usage:
//   npm run db:verify-security -- [--expect preview|production]
//
// Configuration uses the same environment names as src/db/db.js:
// GNOSIS_APP_DATABASE_URL, GNOSIS_BIBLE_DATABASE_URL,
// GNOSIS_COMMENTARY_DATABASE_URL, DATABASE_URL (fallback), and
// GNOSIS_SPLIT_REQUIRED=1. Optional Preview/Production isolation markers:
//   GNOSIS_PREVIEW_DATABASE_HOSTS=host-a,host-b
//   GNOSIS_PRODUCTION_DATABASE_HOSTS=host-c,host-d
// GNOSIS_EXPECTED_DATABASE_ENV=preview|production is equivalent to
// --expect. Marker values are host names only, never connection strings.
//
// The verifier connects as the configured runtime role and issues catalog
// SELECTs inside BEGIN READ ONLY ... ROLLBACK. It never writes to a
// database, never prints a connection string or password, and reports only
// project, host, database, and role for each target. Expectations for
// privileges and RLS come from scripts/db/least-privilege-audit.sql.
//
// Exit 0: every check passed. Exit 1: one or more findings (including a
// connection failure). Exit 2: usage/configuration error.

const { Client } = require('pg');

require('../../src/config/env').loadEnvironment({ quiet: true });

const PROJECTS = [
    { name: 'app', envName: 'GNOSIS_APP_DATABASE_URL' },
    { name: 'bible', envName: 'GNOSIS_BIBLE_DATABASE_URL' },
    { name: 'commentary', envName: 'GNOSIS_COMMENTARY_DATABASE_URL' },
];

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

const RLS_TABLES = [
    'notes',
    'bookmarks',
    'highlights',
    'user_reading_state',
    'user_mfa',
    'mfa_recovery_codes',
    'known_login_devices',
    'user_terms_acceptances',
];

const SENSITIVE_TABLES = [
    'users',
    'email_verification_tokens',
    'password_reset_tokens',
    'mfa_challenges',
    'user_mfa',
    'mfa_recovery_codes',
    'known_login_devices',
];

// Audit Q4b: the only sensitive-table UPDATE pairs the App runtime role may
// hold, directly or by inheritance. A subset is not a finding because the
// Preview/Production column-grant conversion state can differ; any pair
// outside this set is. The user_mfa/mfa_recovery_codes table-level grants
// found on Preview 2026-12-20 (24 pairs) are converted to this set by
// migration 20261223000000_permission-findings (docs/DatabasePermissions.md).
const EXPECTED_SENSITIVE_UPDATE_PAIRS = new Set([
    'users.email_verified_at',
    'users.password_hash',
    'email_verification_tokens.used_at',
    'email_verification_tokens.consumed_reason',
    'password_reset_tokens.used_at',
    'password_reset_tokens.consumed_reason',
    'mfa_challenges.used_at',
    'mfa_challenges.consumed_reason',
    'user_mfa.enrolled',
    'user_mfa.enrolled_at',
    'user_mfa.secret_encrypted',
    'user_mfa.key_version',
    'user_mfa.last_totp_step',
    'user_mfa.mfa_generation',
    'user_mfa.updated_at',
    'mfa_recovery_codes.used_at',
    'known_login_devices.last_seen_at',
]);

const FORBIDDEN_UPDATE_TABLES = new Set([
    'mfa_challenges',
    'auth_refresh_tokens',
    'email_verification_tokens',
    'password_reset_tokens',
]);
const FORBIDDEN_UPDATE_COLUMNS = new Set(['token_hash', 'expires_at', 'password_hash']);

const WRITE_PRIVILEGES = ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
const DANGEROUS_ROLE_ATTRIBUTES = [
    ['rolsuper', 'SUPERUSER'],
    ['rolcreatedb', 'CREATEDB'],
    ['rolcreaterole', 'CREATEROLE'],
    ['rolreplication', 'REPLICATION'],
    ['rolbypassrls', 'BYPASSRLS'],
];

class UsageError extends Error {}

let cachedTlsOptionsFor;
function loadTlsOptionsFor() {
    if (!cachedTlsOptionsFor) {
        // Required lazily: src/db/db.js creates the application pools at
        // require time. The verifier needs only its TLS rule, and must be
        // able to report configuration errors in a controlled way before
        // that module is loaded. Keep its dotenv reload quiet so verifier
        // output stays one PASS/FAIL/INFO line per check.
        const previousQuiet = process.env.DOTENV_CONFIG_QUIET;
        if (previousQuiet === undefined) process.env.DOTENV_CONFIG_QUIET = 'true';
        try {
            cachedTlsOptionsFor = require('../../src/db/db').tlsOptionsFor;
        } finally {
            if (previousQuiet === undefined) delete process.env.DOTENV_CONFIG_QUIET;
        }
    }
    return cachedTlsOptionsFor;
}

function result(status, scope, check, detail) {
    return { status, scope, check, detail };
}

function pass(scope, check, detail) {
    return result('PASS', scope, check, detail);
}

function fail(scope, check, detail) {
    return result('FAIL', scope, check, detail);
}

function info(scope, check, detail) {
    return result('INFO', scope, check, detail);
}

function normalizeHost(host) {
    return String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
}

function parseHostList(value) {
    if (!value) return [];
    return [...new Set(String(value).split(',').map(normalizeHost).filter(Boolean))];
}

function parseArgs(argv = [], env = process.env) {
    const options = {
        expect: env.GNOSIS_EXPECTED_DATABASE_ENV || null,
        previewHosts: parseHostList(env.GNOSIS_PREVIEW_DATABASE_HOSTS),
        productionHosts: parseHostList(env.GNOSIS_PRODUCTION_DATABASE_HOSTS),
        help: false,
    };

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--help' || arg === '-h') {
            options.help = true;
        } else if (arg === '--expect') {
            options.expect = argv[++i];
            if (!options.expect) throw new UsageError('--expect requires preview or production.');
        } else if (arg.startsWith('--expect=')) {
            options.expect = arg.slice('--expect='.length);
        } else if (arg === '--preview-hosts') {
            const value = argv[++i];
            if (!value) throw new UsageError('--preview-hosts requires a comma-separated host list.');
            options.previewHosts = parseHostList(value);
        } else if (arg.startsWith('--preview-hosts=')) {
            options.previewHosts = parseHostList(arg.slice('--preview-hosts='.length));
        } else if (arg === '--production-hosts') {
            const value = argv[++i];
            if (!value) throw new UsageError('--production-hosts requires a comma-separated host list.');
            options.productionHosts = parseHostList(value);
        } else if (arg.startsWith('--production-hosts=')) {
            options.productionHosts = parseHostList(arg.slice('--production-hosts='.length));
        } else {
            throw new UsageError('Unknown argument.');
        }
    }

    if (options.expect !== null && !['preview', 'production'].includes(options.expect)) {
        throw new UsageError('Expected environment must be preview or production.');
    }
    return options;
}

function describeUrl(url, envName) {
    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        throw new UsageError(`${envName} is not a valid database URL.`);
    }
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
        throw new UsageError(`${envName} must be a PostgreSQL URL.`);
    }
    const allowedParams = new Set([
        'application_name',
        'channel_binding',
        'connect_timeout',
        'sslmode',
        'uselibpqcompat',
    ]);
    for (const key of parsed.searchParams.keys()) {
        if (!allowedParams.has(key)) {
            // Query parameters such as host, hostaddr, user, options, and
            // sslrootcert can make the actual connection differ from the
            // target this verifier reports and assesses.
            throw new UsageError(
                `${envName} contains unsupported connection parameter ${key}.`);
        }
    }
    const host = normalizeHost(parsed.hostname);
    const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    const role = decodeURIComponent(parsed.username || '');
    if (!host || !database || !role) {
        throw new UsageError(`${envName} requires an explicit host, database, and role.`);
    }
    return {
        host,
        database,
        role,
        loopback: LOOPBACK_HOSTS.has(host),
        targetKey: `${host}/${database}`,
    };
}

function resolveProjectTargets(env = process.env) {
    if (env.GNOSIS_SPLIT_REQUIRED === '1') {
        const missing = PROJECTS.filter((project) => !env[project.envName])
            .map((project) => project.envName);
        if (missing.length > 0) {
            throw new UsageError(
                `Split databases are required (GNOSIS_SPLIT_REQUIRED=1) but unset: ${missing.join(', ')}.`);
        }
    }

    const appUrl = env.GNOSIS_APP_DATABASE_URL || env.DATABASE_URL || null;
    if (!appUrl) {
        throw new UsageError(
            'No database URL configured: set GNOSIS_APP_DATABASE_URL or DATABASE_URL.');
    }
    const urls = {
        app: appUrl,
        bible: env.GNOSIS_BIBLE_DATABASE_URL || appUrl,
        commentary: env.GNOSIS_COMMENTARY_DATABASE_URL || appUrl,
    };
    const sourceEnvNames = {
        app: env.GNOSIS_APP_DATABASE_URL ? 'GNOSIS_APP_DATABASE_URL' : 'DATABASE_URL',
        bible: env.GNOSIS_BIBLE_DATABASE_URL ? 'GNOSIS_BIBLE_DATABASE_URL' : null,
        commentary: env.GNOSIS_COMMENTARY_DATABASE_URL
            ? 'GNOSIS_COMMENTARY_DATABASE_URL' : null,
    };

    return PROJECTS.map((project) => ({
        project: project.name,
        url: urls[project.name],
        sourceEnvName: sourceEnvNames[project.name],
        ...describeUrl(urls[project.name], sourceEnvNames[project.name] || 'DATABASE_URL'),
    }));
}

function groupTargets(projectTargets) {
    const byUrl = new Map();
    for (const target of projectTargets) {
        if (!byUrl.has(target.url)) {
            byUrl.set(target.url, {
                projects: [],
                url: target.url,
                host: target.host,
                database: target.database,
                role: target.role,
                loopback: target.loopback,
                targetKey: target.targetKey,
            });
        }
        byUrl.get(target.url).projects.push(target.project);
    }
    return [...byUrl.values()].map((target) => ({
        ...target,
        scope: target.projects.join('+'),
    }));
}

function tlsConfigurationProblem(target, tlsOptionsFor = loadTlsOptionsFor()) {
    let options;
    try {
        options = tlsOptionsFor(target.url);
    } catch (error) {
        if (/sslmode=disable/.test(error.message)) {
            return {
                options: null,
                problem: `remote host ${target.host} is configured with sslmode=disable`,
            };
        }
        // tlsOptionsFor now refuses the certificate-weakening modes
        // itself; report that refusal as the finding instead of
        // crashing the verifier.
        if (/sslmode=no-verify|uselibpqcompat=true/.test(error.message)) {
            const parsed = new URL(target.url);
            const sslmode = parsed.searchParams.get('sslmode');
            const libpqCompat = parsed.searchParams.get('uselibpqcompat') === 'true';
            return {
                options: null,
                problem: `remote host ${target.host} is configured with sslmode=${sslmode}` +
                    `${libpqCompat ? ' and uselibpqcompat=true' : ''}, ` +
                    'which does not fully verify the server certificate',
            };
        }
        throw error;
    }
    if (target.loopback) return { options, problem: null };

    // pg parses sslmode from the connection string after explicit client
    // options. These modes would replace rejectUnauthorized=true with an
    // unverified or identity-unchecked TLS configuration, so the verifier
    // must refuse them rather than connect and merely observe encryption.
    const parsed = new URL(target.url);
    const sslmode = parsed.searchParams.get('sslmode');
    const libpqCompat = parsed.searchParams.get('uselibpqcompat') === 'true';
    if (sslmode === 'no-verify'
        || (libpqCompat && ['prefer', 'require', 'verify-ca'].includes(sslmode))) {
        return {
            options: null,
            problem: `remote host ${target.host} is configured with sslmode=${sslmode}` +
                `${libpqCompat ? ' and uselibpqcompat=true' : ''}, ` +
                'which does not fully verify the server certificate',
        };
    }
    if (!options || !options.ssl || options.ssl.rejectUnauthorized !== true) {
        return {
            options: null,
            problem: `remote host ${target.host} does not require verified TLS`,
        };
    }
    return { options, problem: null };
}

function assessTlsConfiguration(targets, tlsOptionsFor = loadTlsOptionsFor()) {
    const results = [];
    for (const target of targets) {
        const { problem } = tlsConfigurationProblem(target, tlsOptionsFor);
        if (problem) {
            results.push(fail(target.scope, 'TLS certificate validation', problem));
        } else if (target.loopback) {
            results.push(pass(target.scope, 'TLS certificate validation',
                `loopback host ${target.host}; plain local connection allowed`));
        } else {
            results.push(pass(target.scope, 'TLS certificate validation',
                `remote host ${target.host} requires verified TLS (rejectUnauthorized=true)`));
        }
    }
    return results;
}

function assessIsolation(projectTargets, env = process.env, options = {}) {
    const results = [];
    for (const target of projectTargets) {
        results.push(info(target.project, 'database target',
            `host=${target.host} database=${target.database} role=${target.role}`));
    }

    if (env.GNOSIS_SPLIT_REQUIRED === '1') {
        const byTargetKey = new Map();
        for (const target of projectTargets) {
            if (!byTargetKey.has(target.targetKey)) byTargetKey.set(target.targetKey, []);
            byTargetKey.get(target.targetKey).push(target.project);
        }
        const shared = [...byTargetKey.entries()].filter(([, projects]) => projects.length > 1);
        if (shared.length > 0) {
            for (const [targetKey, projects] of shared) {
                results.push(fail('isolation', 'split database targets',
                    `${projects.join('+')} share target ${targetKey} while GNOSIS_SPLIT_REQUIRED=1`));
            }
        } else {
            results.push(pass('isolation', 'split database targets',
                'app, bible, and commentary resolve to distinct host/database targets'));
        }
    } else {
        results.push(pass('isolation', 'split database targets',
            'GNOSIS_SPLIT_REQUIRED is not set; shared fallback target is allowed'));
    }

    if (options.expect) {
        const expectedHosts = options.expect === 'preview'
            ? (options.previewHosts || []) : (options.productionHosts || []);
        const oppositeHosts = options.expect === 'preview'
            ? (options.productionHosts || []) : (options.previewHosts || []);
        const oppositeName = options.expect === 'preview' ? 'production' : 'preview';

        if (expectedHosts.length === 0 && oppositeHosts.length === 0) {
            results.push(fail('isolation', 'expected environment',
                `--expect ${options.expect} cannot be verified: no preview/production host markers configured`));
        } else {
            for (const target of projectTargets) {
                if (oppositeHosts.includes(target.host)) {
                    results.push(fail(target.project, 'expected environment',
                        `host ${target.host} is marked ${oppositeName}, expected ${options.expect}`));
                } else if (expectedHosts.length > 0 && !expectedHosts.includes(target.host)) {
                    results.push(fail(target.project, 'expected environment',
                        `host ${target.host} is not marked ${options.expect}`));
                } else {
                    results.push(pass(target.project, 'expected environment',
                        `host ${target.host} does not contradict expected ${options.expect}`));
                }
            }
        }
    }
    return results;
}

function isForbiddenUpdatePair(tableName, columnName) {
    return (FORBIDDEN_UPDATE_TABLES.has(tableName)
        && FORBIDDEN_UPDATE_COLUMNS.has(columnName))
        || (tableName === 'users' && columnName === 'email');
}

function evaluateSnapshot(snapshot, target) {
    const scope = target.scope || target.projects.join('+');
    const projects = target.projects || [];
    const results = [];
    const identity = snapshot.identity || {};
    const runtimeRoles = [...new Set([identity.session_user, identity.current_user].filter(Boolean))];

    // Live TLS state (configuration was assessed before connecting).
    if (target.loopback) {
        results.push(pass(scope, 'live TLS session',
            'loopback connection; encrypted session not required'));
    } else if (snapshot.ssl && snapshot.ssl.ssl === true) {
        results.push(pass(scope, 'live TLS session', 'pg_stat_ssl reports an encrypted session'));
    } else {
        results.push(fail(scope, 'live TLS session',
            'pg_stat_ssl does not report an encrypted session for a remote host'));
    }

    // Q1: connected runtime role attributes.
    const roleRows = snapshot.roles || [];
    if (roleRows.length === 0) {
        results.push(fail(scope, 'runtime role attributes',
            `connected role ${runtimeRoles.join('/')} was not found in pg_roles`));
    } else {
        for (const row of roleRows) {
            const dangerous = DANGEROUS_ROLE_ATTRIBUTES
                .filter(([field]) => row[field] === true)
                .map(([, label]) => label);
            if (dangerous.length > 0) {
                results.push(fail(scope, 'runtime role attributes',
                    `${row.rolname} holds ${dangerous.join(', ')}`));
            } else {
                results.push(pass(scope, 'runtime role attributes',
                    `${row.rolname} is not superuser/CREATEDB/CREATEROLE/REPLICATION/BYPASSRLS`));
            }
        }
    }

    // Q2: reachable memberships. A superuser-granting membership is a
    // finding even when the connected role's own attributes look clean.
    const memberships = snapshot.memberships || [];
    const superuserMemberships = memberships.filter((row) =>
        row.member_of_superuser === true || row.member_of === 'neon_superuser');
    if (superuserMemberships.length > 0) {
        for (const row of superuserMemberships) {
            results.push(fail(scope, 'role memberships',
                `${row.role} is a member of superuser-granting role ${row.member_of}`));
        }
    } else {
        const summary = memberships.length === 0
            ? 'no role memberships'
            : memberships.map((row) => `${row.role} -> ${row.member_of}`).join(', ');
        results.push(pass(scope, 'role memberships', summary));
    }

    // Q6: PUBLIC grants.
    const publicGrants = snapshot.publicGrants || [];
    if (publicGrants.length > 0) {
        for (const row of publicGrants) {
            const object = row.column_name
                ? `${row.table_name}.${row.column_name}` : row.table_name;
            results.push(fail(scope, 'PUBLIC grants',
                `PUBLIC holds ${row.privilege_type} on ${object}`));
        }
    } else {
        results.push(pass(scope, 'PUBLIC grants', 'no PUBLIC table or column grants'));
    }

    // Q10: PUBLIC EXECUTE on public-schema functions. PostgreSQL grants
    // EXECUTE to PUBLIC by default (null proacl); the posture is explicit
    // ACLs only, so any PUBLIC EXECUTE is a finding
    // (docs/DatabasePermissions.md).
    const publicFunctionExecute = snapshot.publicFunctionExecute || [];
    if (publicFunctionExecute.length > 0) {
        for (const row of publicFunctionExecute) {
            results.push(fail(scope, 'PUBLIC function EXECUTE',
                `PUBLIC holds EXECUTE on ${row.function_name}(${row.arguments})`));
        }
    } else {
        results.push(pass(scope, 'PUBLIC function EXECUTE',
            'no PUBLIC EXECUTE on public-schema functions'));
    }

    // Q11: PostgreSQL-default PUBLIC rights at database/schema level
    // (CONNECT/TEMP on the database, USAGE on the public schema).
    // Runtime roles hold explicit CONNECT/USAGE, so the PUBLIC entries
    // are redundant; removing them is an operator step
    // (docs/DatabasePermissions.md), and until it runs this check
    // reports the finding rather than passing silently.
    const publicDatabaseAcl = snapshot.publicDatabaseAcl || [];
    if (publicDatabaseAcl.length > 0) {
        for (const row of publicDatabaseAcl) {
            results.push(fail(scope, 'PUBLIC database/schema rights',
                `PUBLIC holds ${row.privilege_type} on ${row.object_kind} ${row.object_name}`));
        }
    } else {
        results.push(pass(scope, 'PUBLIC database/schema rights',
            'no PUBLIC CONNECT/TEMP or public-schema USAGE'));
    }

    // Q7: default ACLs granting beyond the owner.
    const defaultAclGrants = snapshot.defaultAclGrants || [];
    if (defaultAclGrants.length > 0) {
        for (const row of defaultAclGrants) {
            results.push(fail(scope, 'default privileges',
                `default ACL owned by ${row.owner} grants ${row.privilege_type} to ${row.grantee_name}`));
        }
    } else {
        results.push(pass(scope, 'default privileges',
            'no default ACL grants beyond the owner'));
    }

    // Q4b/Q4c: effective column UPDATE privileges (direct, inherited, or
    // via PUBLIC/table-level grants — has_column_privilege sees all three).
    const updatePairs = snapshot.columnUpdatePairs || [];
    const forbidden = updatePairs.filter((row) =>
        isForbiddenUpdatePair(row.table_name, row.column_name));
    if (forbidden.length > 0) {
        for (const row of forbidden) {
            results.push(fail(scope, 'forbidden UPDATE pairs',
                `runtime role holds UPDATE on ${row.table_name}.${row.column_name}`));
        }
    } else {
        results.push(pass(scope, 'forbidden UPDATE pairs',
            'no forbidden UPDATE pairs (audit Q4c)'));
    }

    if (projects.includes('app')) {
        const sensitive = updatePairs.filter((row) => SENSITIVE_TABLES.includes(row.table_name));
        const unexpected = sensitive.filter((row) =>
            !EXPECTED_SENSITIVE_UPDATE_PAIRS.has(`${row.table_name}.${row.column_name}`));
        const found = [...new Set(sensitive.map((row) => `${row.table_name}.${row.column_name}`))].sort();
        if (unexpected.length > 0) {
            for (const row of unexpected) {
                results.push(fail(scope, 'sensitive UPDATE pairs',
                    `unexpected UPDATE pair ${row.table_name}.${row.column_name} (audit Q4b)`));
            }
        } else {
            results.push(pass(scope, 'sensitive UPDATE pairs',
                `${found.length} of 17 expected pairs present; none outside the Q4b set`));
        }
    }

    // Bible/Commentary runtime roles are SELECT-only on tables. A target
    // shared with App is the App database under the fallback configuration,
    // so the read-only expectation applies only to distinct non-App targets.
    const readOnlyProjects = projects.filter((project) => project !== 'app');
    if (readOnlyProjects.length > 0 && !projects.includes('app')) {
        const writePrivileges = snapshot.writePrivileges || [];
        if (writePrivileges.length > 0) {
            for (const row of writePrivileges) {
                results.push(fail(scope, 'read-only project privileges',
                    `${readOnlyProjects.join('+')} runtime role holds ${row.privilege_type} on ${row.table_name}`));
            }
        } else {
            results.push(pass(scope, 'read-only project privileges',
                `${readOnlyProjects.join('+')} runtime role holds no table write privileges`));
        }
    }

    // Q9: RLS on the App database.
    if (projects.includes('app')) {
        const rowsByTable = new Map((snapshot.rlsTables || [])
            .map((row) => [row.table_name, row]));
        const bypassRls = roleRows.some((row) => row.rolbypassrls === true);
        for (const tableName of RLS_TABLES) {
            const row = rowsByTable.get(tableName);
            if (!row) {
                results.push(fail(scope, 'row-level security',
                    `${tableName} is missing from the public schema`));
                continue;
            }
            const problems = [];
            if (row.rls_enabled !== true) problems.push('RLS not enabled');
            if (row.rls_forced !== true) problems.push('RLS not forced');
            if (!row.policy_count || Number(row.policy_count) < 1) {
                problems.push('no RLS policy');
            }
            if (runtimeRoles.includes(row.table_owner)) {
                problems.push(`runtime role owns the table (${row.table_owner})`);
            }
            if (bypassRls) problems.push('runtime role holds BYPASSRLS');
            if (problems.length > 0) {
                results.push(fail(scope, 'row-level security',
                    `${tableName}: ${problems.join('; ')}`));
            } else {
                results.push(pass(scope, 'row-level security',
                    `${tableName}: enabled, forced, ${row.policy_count} polic${Number(row.policy_count) === 1 ? 'y' : 'ies'}, owner ${row.table_owner}`));
            }
        }
    }

    return results;
}

const QUERIES = {
    identity: `
        SELECT session_user, current_user, current_database() AS database`,
    ssl: `
        SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()`,
    roles: `
        SELECT rolname, rolsuper, rolcreatedb, rolcreaterole,
               rolreplication, rolbypassrls
        FROM pg_roles
        WHERE rolname IN ($1, $2)
        ORDER BY rolname`,
    memberships: `
        WITH RECURSIVE reachable(role_oid, member_of_oid) AS (
            SELECT am.member, am.roleid
            FROM pg_auth_members am
            JOIN pg_roles r ON r.oid = am.member
            WHERE r.rolname IN ($1, $2)
            UNION
            SELECT reachable.role_oid, am.roleid
            FROM reachable
            JOIN pg_auth_members am ON am.member = reachable.member_of_oid
        )
        SELECT DISTINCT member_role.rolname AS role,
               granted.rolname AS member_of,
               granted.rolsuper AS member_of_superuser
        FROM reachable
        JOIN pg_roles member_role ON member_role.oid = reachable.role_oid
        JOIN pg_roles granted ON granted.oid = reachable.member_of_oid
        ORDER BY 1, 2`,
    publicGrants: `
        SELECT c.relname AS table_name, NULL::text AS column_name,
               x.privilege_type
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL aclexplode(c.relacl) x
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
          AND x.grantee = 0
        UNION ALL
        SELECT c.relname AS table_name, a.attname AS column_name,
               x.privilege_type
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid
        CROSS JOIN LATERAL aclexplode(a.attacl) x
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
          AND a.attnum > 0 AND NOT a.attisdropped
          AND x.grantee = 0
        ORDER BY 1, 2, 3`,
    publicFunctionExecute: `
        SELECT p.proname AS function_name,
               pg_get_function_identity_arguments(p.oid) AS arguments
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.prokind IN ('f', 'p')
          AND (p.proacl IS NULL OR EXISTS (
              SELECT 1 FROM aclexplode(p.proacl) x
              WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'))
        ORDER BY 1, 2`,
    publicDatabaseAcl: `
        SELECT 'database' AS object_kind, current_database() AS object_name,
               x.privilege_type
        FROM pg_database d
        CROSS JOIN LATERAL aclexplode(COALESCE(d.datacl, acldefault('d', d.datdba))) x
        WHERE d.datname = current_database()
          AND x.grantee = 0
        UNION ALL
        SELECT 'schema', n.nspname, x.privilege_type
        FROM pg_namespace n
        CROSS JOIN LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) x
        WHERE n.nspname = 'public'
          AND x.grantee = 0
        ORDER BY 1, 2, 3`,
    defaultAclGrants: `
        SELECT d.defaclrole::regrole::text AS owner,
               CASE WHEN x.grantee = 0 THEN 'PUBLIC'
                    ELSE pg_get_userbyid(x.grantee) END AS grantee_name,
               x.privilege_type
        FROM pg_default_acl d
        CROSS JOIN LATERAL aclexplode(d.defaclacl) x
        WHERE x.grantee <> d.defaclrole
        ORDER BY 1, 2, 3`,
    columnUpdatePairs: `
        SELECT c.relname AS table_name, a.attname AS column_name
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
          AND a.attnum > 0 AND NOT a.attisdropped
          AND c.relname = ANY($1)
          AND has_column_privilege(session_user, c.oid, a.attname, 'UPDATE')
        ORDER BY 1, 2`,
    writePrivileges: `
        SELECT c.relname AS table_name, p.privilege_type
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE'),
                           ('TRUNCATE'), ('REFERENCES'), ('TRIGGER'))
            AS p(privilege_type)
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
          AND has_table_privilege(session_user, c.oid, p.privilege_type)
        ORDER BY 1, 2`,
    rlsTables: `
        SELECT c.relname AS table_name,
               pg_get_userbyid(c.relowner) AS table_owner,
               c.relrowsecurity AS rls_enabled,
               c.relforcerowsecurity AS rls_forced,
               count(p.policyname)::int AS policy_count
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN pg_policies p
          ON p.schemaname = n.nspname AND p.tablename = c.relname
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
          AND c.relname = ANY($1)
        GROUP BY c.relname, c.relowner, c.relrowsecurity, c.relforcerowsecurity
        ORDER BY c.relname`,
};

async function collectSnapshot(client, target) {
    await client.query('BEGIN READ ONLY');
    try {
        const identity = (await client.query(QUERIES.identity)).rows[0] || {};
        const roleParams = [identity.session_user, identity.current_user];
        const ssl = (await client.query(QUERIES.ssl)).rows[0] || { ssl: false };
        const roles = (await client.query(QUERIES.roles, roleParams)).rows;
        const memberships = (await client.query(QUERIES.memberships, roleParams)).rows;
        const publicGrants = (await client.query(QUERIES.publicGrants)).rows;
        const publicFunctionExecute = (await client.query(QUERIES.publicFunctionExecute)).rows;
        const publicDatabaseAcl = (await client.query(QUERIES.publicDatabaseAcl)).rows;
        const defaultAclGrants = (await client.query(QUERIES.defaultAclGrants)).rows;
        const updateTables = [...new Set([...SENSITIVE_TABLES, ...FORBIDDEN_UPDATE_TABLES])];
        const columnUpdatePairs = (await client.query(
            QUERIES.columnUpdatePairs, [updateTables])).rows;

        let writePrivileges = [];
        if (!target.projects.includes('app')) {
            writePrivileges = (await client.query(QUERIES.writePrivileges)).rows;
        }
        let rlsTables = [];
        if (target.projects.includes('app')) {
            rlsTables = (await client.query(QUERIES.rlsTables, [RLS_TABLES])).rows;
        }

        return {
            identity,
            ssl,
            roles,
            memberships,
            publicGrants,
            publicFunctionExecute,
            publicDatabaseAcl,
            defaultAclGrants,
            columnUpdatePairs,
            writePrivileges,
            rlsTables,
        };
    } finally {
        await client.query('ROLLBACK').catch(() => {});
    }
}

function safeErrorCode(error) {
    const code = error && error.code ? String(error.code) : '';
    return /^[A-Z0-9_]+$/.test(code) ? code : 'UNKNOWN';
}

async function verifyTarget(target, {
    clientFactory = (config) => new Client(config),
    tlsOptionsFor = loadTlsOptionsFor(),
} = {}) {
    const { options: tlsOptions, problem } =
        tlsConfigurationProblem(target, tlsOptionsFor);
    if (problem) {
        // Already reported by assessTlsConfiguration; never connect with
        // weakened TLS to "verify" the rest.
        return [fail(target.scope, 'database connection',
            'not attempted: TLS certificate validation is not enforced')];
    }

    const client = clientFactory({
        connectionString: target.url,
        ...tlsOptions,
        connectionTimeoutMillis: 10000,
        statement_timeout: 10000,
        lock_timeout: 5000,
    });
    try {
        await client.connect();
        const snapshot = await collectSnapshot(client, target);
        return evaluateSnapshot(snapshot, target);
    } catch (error) {
        return [fail(target.scope, 'database connection',
            `verification query failed (code=${safeErrorCode(error)}); ` +
            `host=${target.host} database=${target.database} role=${target.role}`)];
    } finally {
        await client.end().catch(() => {});
    }
}

async function verifyDatabaseSecurity({
    env = process.env,
    argv = [],
    clientFactory,
    tlsOptionsFor,
} = {}) {
    let options;
    let projectTargets;
    try {
        options = parseArgs(argv, env);
        if (options.help) {
            return { exitCode: 0, results: [], help: true };
        }
        projectTargets = resolveProjectTargets(env);
    } catch (error) {
        if (error instanceof UsageError) {
            return { exitCode: 2, results: [], error: error.message };
        }
        throw error;
    }

    const targets = groupTargets(projectTargets);
    const results = [
        ...assessIsolation(projectTargets, env, options),
        ...assessTlsConfiguration(targets, tlsOptionsFor),
    ];
    for (const target of targets) {
        results.push(...await verifyTarget(target, { clientFactory, tlsOptionsFor }));
    }
    const exitCode = results.some((entry) => entry.status === 'FAIL') ? 1 : 0;
    return { exitCode, results };
}

const USAGE = [
    'Usage: npm run db:verify-security -- [--expect preview|production]',
    'Read-only verification of database privileges, TLS certificate',
    'validation, RLS, and Preview/Production isolation. Exit 0 pass,',
    '1 findings, 2 usage/configuration error.',
].join('\n');

async function main(argv = process.argv.slice(2), env = process.env) {
    const outcome = await verifyDatabaseSecurity({ env, argv });
    if (outcome.help) {
        console.log(USAGE);
        return 0;
    }
    if (outcome.error) {
        console.error(`ERROR ${outcome.error}`);
        console.error(USAGE);
        return outcome.exitCode;
    }
    for (const entry of outcome.results) {
        console.log(`${entry.status} [${entry.scope}] ${entry.check}: ${entry.detail}`);
    }
    const failures = outcome.results.filter((entry) => entry.status === 'FAIL').length;
    console.log(failures === 0
        ? 'Database security verification: PASS'
        : `Database security verification: FAIL (${failures} finding${failures === 1 ? '' : 's'})`);
    return outcome.exitCode;
}

if (require.main === module) {
    main()
        .then((exitCode) => { process.exitCode = exitCode; })
        .catch((error) => {
            console.error(`ERROR verification failed (code=${safeErrorCode(error)})`);
            process.exitCode = 2;
        });
}

module.exports = {
    EXPECTED_SENSITIVE_UPDATE_PAIRS,
    QUERIES,
    RLS_TABLES,
    UsageError,
    assessIsolation,
    assessTlsConfiguration,
    collectSnapshot,
    evaluateSnapshot,
    groupTargets,
    isForbiddenUpdatePair,
    main,
    parseArgs,
    resolveProjectTargets,
    safeErrorCode,
    verifyDatabaseSecurity,
    verifyTarget,
};
