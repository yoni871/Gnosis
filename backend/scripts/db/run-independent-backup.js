#!/usr/bin/env node
'use strict';

// Inactive until an operator supplies credentials and schedules this command.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { backup, openedBundle } = require('./encrypted-backup');

const FILES = ['app.dump.gnb', 'bible.dump.gnb', 'commentary.dump.gnb', 'manifest.gnb'];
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
        const child = spawn(binary, args, { stdio: 'ignore', env: process.env });
        child.on('error', () => reject(new Error(`${binary} could not start.`)));
        child.on('close', code => code === 0 ? resolve() : reject(new Error(`${binary} failed (exit ${code}); diagnostics withheld.`)));
    });
}
async function execute({ create = backup, verify = openedBundle, command = run, temporary = fs.mkdtemp } = {}) {
    const { bucket, prefix } = destination();
    const keyHex = process.env.GNOSIS_BACKUP_KEY_HEX;
    if (!/^[a-fA-F0-9]{64}$/.test(keyHex || '')) throw new Error('A 32-byte backup key is required.');
    const key = Buffer.from(keyHex, 'hex');
    const staging = await temporary(path.join(os.tmpdir(), 'gnosis-upload-'));
    await fs.chmod(staging, 0o700);
    try {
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
    } finally { await fs.rm(staging, { recursive: true, force: true }); }
}
if (require.main === module) execute().catch(error => {
    console.error(`ALERT backup.failed: ${error.message}`);
    process.exitCode = 1;
});
module.exports = { destination, execute, FILES };
