#!/usr/bin/env node
'use strict';

// Inactive until an operator supplies credentials and schedules this command.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { backup, openedBundle, PROJECTS } = require('./encrypted-backup');

const FILES = ['app.dump.gnb', 'bible.dump.gnb', 'commentary.dump.gnb', 'manifest.gnb'];
const AWS_ENV = ['PATH', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN',
    'AWS_REGION', 'AWS_DEFAULT_REGION', 'AWS_PROFILE', 'AWS_CONFIG_FILE',
    'AWS_SHARED_CREDENTIALS_FILE', 'AWS_ROLE_ARN', 'AWS_WEB_IDENTITY_TOKEN_FILE',
    'AWS_ROLE_SESSION_NAME', 'AWS_CA_BUNDLE'];
function approvedScope(env = process.env) {
    const sources = (env.GNOSIS_BACKUP_APPROVED_SOURCES || '').split(',').map(value => value.trim());
    if (sources.length !== PROJECTS.length || new Set(sources).size !== PROJECTS.length ||
        sources.some(source => !PROJECTS.includes(source))) {
        throw new Error('Approved backup source scope must exactly match supported sources: app,bible,commentary. Resolve any fourth source before activation.');
    }
}
async function backupKey(env = process.env) {
    if (env.GNOSIS_BACKUP_KEY_FILE && env.GNOSIS_BACKUP_KEY_HEX) throw new Error('Choose one backup key source.');
    if (env.GNOSIS_BACKUP_KEY_FILE) {
        if (!path.isAbsolute(env.GNOSIS_BACKUP_KEY_FILE)) throw new Error('Backup key file path must be absolute.');
        const handle = await fs.open(env.GNOSIS_BACKUP_KEY_FILE, require('node:fs').constants.O_RDONLY | require('node:fs').constants.O_NOFOLLOW);
        try {
            const stat = await handle.stat();
            const owned = typeof process.getuid !== 'function' || stat.uid === process.getuid();
            if (!stat.isFile() || !owned || (stat.mode & 0o077) || stat.size > 65) throw new Error('Backup key file must be private, owned by the backup account, and contain one 64-character hex key.');
            const raw = (await handle.readFile('utf8')).trimEnd();
            if (!/^[a-fA-F0-9]{64}$/.test(raw)) throw new Error('Backup key file must contain one 64-character hex key.');
            return Buffer.from(raw, 'hex');
        } finally { await handle.close(); }
    }
    if (!/^[a-fA-F0-9]{64}$/.test(env.GNOSIS_BACKUP_KEY_HEX || '')) throw new Error('A 32-byte backup key is required.');
    return Buffer.from(env.GNOSIS_BACKUP_KEY_HEX, 'hex');
}
function destination() {
    const bucket = process.env.GNOSIS_BACKUP_BUCKET;
    const prefix = process.env.GNOSIS_BACKUP_PREFIX || 'gnosis';
    if (!bucket || !/^[a-z0-9][a-z0-9.-]{2,62}$/.test(bucket) ||
        !/^[a-zA-Z0-9/_-]+$/.test(prefix) || prefix.includes('..') || prefix.startsWith('/')) {
        throw new Error('A valid GNOSIS_BACKUP_BUCKET and GNOSIS_BACKUP_PREFIX are required.');
    }
    return { bucket, prefix: prefix.replace(/\/$/, '') };
}
function run(binary, args) {
    return new Promise((resolve, reject) => {
        const env = Object.fromEntries(AWS_ENV.filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]]));
        const child = spawn(binary, args, { stdio: 'ignore', env });
        child.on('error', () => reject(new Error(`${binary} could not start.`)));
        child.on('close', code => code === 0 ? resolve() : reject(new Error(`${binary} failed (exit ${code}); diagnostics withheld.`)));
    });
}
async function execute({ create = backup, verify = openedBundle, command = run, temporary = fs.mkdtemp } = {}) {
    approvedScope();
    const { bucket, prefix } = destination();
    const key = await backupKey();
    let staging;
    try {
        staging = await temporary(path.join(os.tmpdir(), 'gnosis-upload-'));
        await fs.chmod(staging, 0o700);
        const bundle = await create(staging, key);
        const bundleId = path.basename(bundle);
        if (!/^gnosis-[a-zA-Z0-9_-]+$/.test(bundleId)) throw new Error('Invalid bundle identifier.');
        const objectPrefix = `s3://${bucket}/${prefix}/${bundleId}`;
        for (const file of FILES) await command('aws', ['s3', 'cp', path.join(bundle, file), `${objectPrefix}/${file}`, '--only-show-errors']);
        const received = path.join(staging, 'received');
        await fs.mkdir(received, { mode: 0o700 });
        for (const file of FILES) await command('aws', ['s3', 'cp', `${objectPrefix}/${file}`, path.join(received, file), '--only-show-errors']);
        await verify(received, key, async () => {});
        // A monitor can alert when this record is absent for >7 hours.
        console.log(JSON.stringify({ event: 'backup.upload_verified', bundleId, objectPrefix, verifiedAt: new Date().toISOString() }));
        return bundleId;
    } finally {
        key.fill(0);
        if (staging) await fs.rm(staging, { recursive: true, force: true });
    }
}
if (require.main === module) execute().catch(error => {
    console.error(`ALERT backup.failed: ${error.message}`);
    process.exitCode = 1;
});
module.exports = { destination, approvedScope, backupKey, execute, FILES, run, AWS_ENV };
