'use strict';

// Backup bundle integrity verification for the three Gnosis databases.
//
// Usage:
//   GNOSIS_BACKUP_KEY_HEX=<64 hex chars> \
//     npm run db:verify-backup-integrity -- <bundle-dir> [--max-age-hours N] [--json]
//
// Verifies an encrypted backup bundle WITHOUT restoring it and without
// writing plaintext anywhere: the sealed manifest must authenticate
// (AES-256-GCM), all three projects (app, bible, commentary) must be
// present with their required tables recorded, every artifact's SHA-256
// must match the manifest, and every artifact must authenticate under
// the backup key (decrypted bytes are counted and discarded, never
// stored or printed). The bundle's recovery point and age are reported
// so the current RPO exposure is explicit; --max-age-hours turns an
// over-age bundle into a finding.
//
// This complements, and does not replace, the other recovery checks:
//   * `encrypted-backup.js verify` additionally runs `pg_restore --list`
//     over each decrypted archive;
//   * `recovery-rehearsal.js` proves restorability in an isolated
//     disposable cluster and measures RTO.
// No database is contacted. Key material and row data are never printed.
//
// Exit 0: every check passed. Exit 1: one or more findings.
// Exit 2: usage/configuration error.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const { PROJECTS, REQUIRED_TABLES, keyFromEnvironment, openBuffer } =
    require('./encrypted-backup');

const MAGIC = Buffer.from('GNOSISB1');
const HEADER_BYTES = MAGIC.length + 12;
const TAG_BYTES = 16;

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

// The recovery point of a three-project set is its OLDEST project
// snapshot: the set can only be restored as a consistent whole up to
// that instant, and the spread between snapshots is the cross-project
// skew a restore must reconcile. RPO exposure at any later instant is
// that instant minus the recovery point.
function computeRecoveryPoint(manifest) {
    const checkedAt = {};
    for (const project of PROJECTS) {
        const raw = manifest?.projects?.[project]?.checkedAt;
        const at = typeof raw === 'string' ? Date.parse(raw) : NaN;
        checkedAt[project] = Number.isFinite(at) ? at : null;
    }
    const known = Object.values(checkedAt).filter((at) => at !== null);
    if (known.length !== PROJECTS.length) {
        return { checkedAt, recoveryPointMs: null, skewMs: null };
    }
    return {
        checkedAt,
        recoveryPointMs: Math.min(...known),
        skewMs: Math.max(...known) - Math.min(...known),
    };
}

function assessManifest(manifest, { now = Date.now(), maxAgeMs = null } = {}) {
    const results = [];
    if (!manifest || typeof manifest !== 'object') {
        return { results: [fail('bundle', 'manifest', 'manifest is not an object')],
            recoveryPointMs: null, skewMs: null, ageMs: null };
    }
    if (manifest.format !== 1) {
        results.push(fail('bundle', 'manifest format',
            `unsupported format ${JSON.stringify(manifest.format)}; expected 1`));
    } else {
        results.push(pass('bundle', 'manifest format', 'format 1'));
    }

    const createdAtMs = typeof manifest.createdAt === 'string'
        ? Date.parse(manifest.createdAt) : NaN;
    if (!Number.isFinite(createdAtMs)) {
        results.push(fail('bundle', 'bundle timestamp',
            'manifest createdAt is missing or invalid'));
    } else {
        results.push(info('bundle', 'bundle timestamp',
            `createdAt=${new Date(createdAtMs).toISOString()}`));
    }

    const present = Object.keys(manifest.projects || {}).sort();
    const expected = [...PROJECTS].sort();
    if (present.join() !== expected.join()) {
        results.push(fail('bundle', 'project completeness',
            `manifest projects [${present.join(', ')}]; expected [${expected.join(', ')}]`));
    } else {
        results.push(pass('bundle', 'project completeness',
            'app, bible, and commentary all present'));
    }

    for (const project of PROJECTS) {
        const entry = manifest.projects?.[project];
        if (!entry) continue; // already reported above
        if (entry.file !== `${project}.dump.gnb`) {
            results.push(fail(project, 'artifact name',
                'manifest artifact name does not match the project'));
        }
        if (!/^[a-f0-9]{64}$/.test(entry.sha256 || '')) {
            results.push(fail(project, 'artifact checksum',
                'manifest SHA-256 is missing or malformed'));
        }
        const counts = entry.counts;
        if (!counts || typeof counts !== 'object' || Array.isArray(counts)) {
            results.push(fail(project, 'table inventory',
                'manifest row counts are missing'));
        } else {
            const missing = REQUIRED_TABLES[project]
                .filter((table) => !(table in counts));
            const malformed = Object.entries(counts)
                .filter(([, n]) => !/^\d+$/.test(String(n)))
                .map(([table]) => table);
            if (missing.length > 0) {
                results.push(fail(project, 'required tables',
                    `manifest counts omit required table(s): ${missing.join(', ')}`));
            }
            if (malformed.length > 0) {
                results.push(fail(project, 'table inventory',
                    `row counts malformed for: ${malformed.join(', ')}`));
            }
            if (missing.length === 0 && malformed.length === 0) {
                const totalRows = Object.values(counts)
                    .reduce((sum, n) => sum + Number(n), 0);
                results.push(pass(project, 'required tables',
                    `${Object.keys(counts).length} tables recorded, ${totalRows} rows, ` +
                    `required tables present`));
            }
        }
        if (!Array.isArray(entry.forced)
            || entry.forced.some((table) => typeof table !== 'string')) {
            results.push(fail(project, 'FORCE RLS inventory',
                'manifest forced-table list is missing or malformed'));
        } else {
            results.push(info(project, 'FORCE RLS inventory',
                entry.forced.length === 0
                    ? 'no FORCE RLS tables recorded'
                    : `FORCE RLS tables: ${entry.forced.join(', ')}`));
        }
    }

    const { checkedAt, recoveryPointMs, skewMs } = computeRecoveryPoint(manifest);
    for (const project of PROJECTS) {
        if (checkedAt[project] === null && manifest.projects?.[project]) {
            results.push(fail(project, 'snapshot timestamp',
                'manifest checkedAt is missing or invalid'));
        }
    }
    let ageMs = null;
    if (recoveryPointMs !== null) {
        ageMs = now - recoveryPointMs;
        results.push(info('bundle', 'recovery point',
            `oldest project snapshot ${new Date(recoveryPointMs).toISOString()}; ` +
            `cross-project skew ${Math.round(skewMs / 1000)}s`));
        if (ageMs < 0) {
            results.push(fail('bundle', 'bundle age',
                'recovery point is in the future; clock or manifest cannot be trusted'));
        } else if (maxAgeMs !== null && ageMs > maxAgeMs) {
            results.push(fail('bundle', 'bundle age',
                `age ${(ageMs / 3600000).toFixed(2)}h exceeds ` +
                `--max-age-hours ${(maxAgeMs / 3600000)} (RPO exposure)`));
        } else {
            results.push(pass('bundle', 'bundle age',
                `age ${(ageMs / 3600000).toFixed(2)}h` +
                (maxAgeMs !== null
                    ? ` within --max-age-hours ${(maxAgeMs / 3600000)}` : '')));
        }
    }
    return { results, recoveryPointMs, skewMs, ageMs };
}

// Authenticate one artifact in place: stream-decrypt with the GCM tag
// verified, counting plaintext bytes into a discard sink. Plaintext is
// never written to disk or returned. Also computes the ciphertext
// SHA-256 for comparison with the manifest. The file is opened once
// with O_NOFOLLOW so a swapped pathname cannot redirect the read.
async function authenticateArtifact(file, key) {
    const handle = await fsp.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size < HEADER_BYTES + TAG_BYTES) {
            throw new Error('invalid artifact');
        }
        const header = Buffer.alloc(HEADER_BYTES);
        const tag = Buffer.alloc(TAG_BYTES);
        await handle.read(header, 0, HEADER_BYTES, 0);
        await handle.read(tag, 0, TAG_BYTES, stat.size - TAG_BYTES);
        if (!header.subarray(0, MAGIC.length).equals(MAGIC)) {
            throw new Error('invalid envelope');
        }
        const ciphertextHash = crypto.createHash('sha256');
        for await (const chunk of handle.createReadStream({ start: 0, autoClose: false })) {
            ciphertextHash.update(chunk);
        }
        const decipher = crypto.createDecipheriv(
            'aes-256-gcm', key, header.subarray(MAGIC.length));
        decipher.setAuthTag(tag);
        let plaintextBytes = 0;
        const sink = new Writable({
            write(chunk, _encoding, callback) {
                plaintextBytes += chunk.length;
                callback();
            },
        });
        await pipeline(
            handle.createReadStream({
                start: HEADER_BYTES,
                end: stat.size - TAG_BYTES - 1,
                autoClose: false,
            }),
            decipher,
            sink,
        );
        return {
            ciphertextBytes: stat.size,
            ciphertextSha256: ciphertextHash.digest('hex'),
            plaintextBytes,
        };
    } finally {
        await handle.close();
    }
}

async function verifyBundleIntegrity(bundleDir, key, {
    now = Date.now(),
    maxAgeMs = null,
} = {}) {
    const directory = path.resolve(bundleDir);
    let manifest;
    try {
        const sealed = await fsp.readFile(path.join(directory, 'manifest.gnb'));
        manifest = JSON.parse(openBuffer(sealed, key));
    } catch {
        // Missing, truncated, tampered, or wrong-key manifest: fail
        // closed with one finding and no detail that could aid probing.
        return {
            exitCode: 1,
            results: [fail('bundle', 'manifest authentication',
                'sealed manifest is missing or does not authenticate under the backup key')],
            manifest: null,
            recoveryPointMs: null,
            skewMs: null,
            ageMs: null,
            artifacts: {},
        };
    }

    const assessed = assessManifest(manifest, { now, maxAgeMs });
    const results = [
        pass('bundle', 'manifest authentication',
            'sealed manifest authenticates under the backup key'),
        ...assessed.results,
    ];
    const artifacts = {};
    for (const project of PROJECTS) {
        const entry = manifest.projects?.[project];
        if (!entry || entry.file !== `${project}.dump.gnb`) continue;
        let artifact;
        try {
            artifact = await authenticateArtifact(path.join(directory, entry.file), key);
        } catch {
            results.push(fail(project, 'artifact authentication',
                'artifact is missing, truncated, tampered, or does not ' +
                'authenticate under the backup key'));
            continue;
        }
        artifacts[project] = artifact;
        if (artifact.ciphertextSha256 !== entry.sha256) {
            results.push(fail(project, 'artifact checksum',
                'ciphertext SHA-256 does not match the manifest'));
        } else {
            results.push(pass(project, 'artifact checksum',
                `SHA-256 matches manifest (${artifact.ciphertextBytes} bytes)`));
        }
        if (artifact.plaintextBytes === 0) {
            results.push(fail(project, 'artifact authentication',
                'artifact decrypts to an empty archive'));
        } else {
            results.push(pass(project, 'artifact authentication',
                `AES-256-GCM tag verifies; ${artifact.plaintextBytes} plaintext bytes ` +
                '(counted and discarded, never stored)'));
        }
    }

    const exitCode = results.some((entry) => entry.status === 'FAIL') ? 1 : 0;
    return {
        exitCode,
        results,
        manifest,
        recoveryPointMs: assessed.recoveryPointMs,
        skewMs: assessed.skewMs,
        ageMs: assessed.ageMs,
        artifacts,
    };
}

const USAGE = [
    'Usage: npm run db:verify-backup-integrity -- <bundle-dir> [--max-age-hours N] [--json]',
    'Verifies an encrypted three-project backup bundle without restoring it:',
    'manifest/artifact authentication, completeness, checksums, recovery',
    'point and age (RPO exposure). Requires GNOSIS_BACKUP_KEY_HEX.',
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
            key = keyFromEnvironment();
        } finally {
            if (previous === undefined) delete process.env.GNOSIS_BACKUP_KEY_HEX;
            else process.env.GNOSIS_BACKUP_KEY_HEX = previous;
        }
    } catch (error) {
        console.error(`ERROR ${error.message}`);
        console.error(USAGE);
        return 2;
    }

    const outcome = await verifyBundleIntegrity(options.bundleDir, key, {
        maxAgeMs: options.maxAgeMs,
    });
    if (options.json) {
        console.log(JSON.stringify({
            verified: outcome.exitCode === 0,
            recoveryPoint: outcome.recoveryPointMs === null
                ? null : new Date(outcome.recoveryPointMs).toISOString(),
            crossProjectSkewSeconds: outcome.skewMs === null
                ? null : Math.round(outcome.skewMs / 1000),
            ageHours: outcome.ageMs === null
                ? null : Number((outcome.ageMs / 3600000).toFixed(3)),
            artifacts: outcome.artifacts,
            results: outcome.results,
        }, null, 2));
        return outcome.exitCode;
    }
    for (const entry of outcome.results) {
        console.log(`${entry.status} [${entry.scope}] ${entry.check}: ${entry.detail}`);
    }
    const failures = outcome.results.filter((entry) => entry.status === 'FAIL').length;
    console.log(failures === 0
        ? 'Backup integrity verification: PASS'
        : `Backup integrity verification: FAIL (${failures} finding${failures === 1 ? '' : 's'})`);
    return outcome.exitCode;
}

if (require.main === module) {
    main()
        .then((exitCode) => { process.exitCode = exitCode; })
        .catch(() => {
            console.error('ERROR backup integrity verification could not complete');
            process.exitCode = 2;
        });
}

module.exports = {
    UsageError,
    assessManifest,
    authenticateArtifact,
    computeRecoveryPoint,
    main,
    parseArgs,
    verifyBundleIntegrity,
};
