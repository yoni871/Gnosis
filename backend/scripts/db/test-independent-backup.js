'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { test } = require('node:test');
const runner = require('./run-independent-backup');

test('requires a confined destination', () => {
    process.env.GNOSIS_BACKUP_BUCKET = 'example-backups';
    process.env.GNOSIS_BACKUP_PREFIX = '../escape';
    assert.throws(runner.destination, /valid/);
    process.env.GNOSIS_BACKUP_PREFIX = 'gnosis/private';
    assert.deepEqual(runner.destination(), { bucket: 'example-backups', prefix: 'gnosis/private' });
});

test('uploads four files, verifies downloaded copies, then signals success', async () => {
    process.env.GNOSIS_BACKUP_BUCKET = 'example-backups';
    process.env.GNOSIS_BACKUP_PREFIX = 'gnosis';
    process.env.GNOSIS_BACKUP_KEY_HEX = crypto.randomBytes(32).toString('hex');
    const objects = new Map();
    const calls = [];
    let verified = false;
    const create = async root => {
        const dir = path.join(root, 'gnosis-synthetic');
        await fs.mkdir(dir);
        for (const file of runner.FILES) await fs.writeFile(path.join(dir, file), file);
        return dir;
    };
    const command = async (_binary, args) => {
        calls.push(args);
        const [,, source, target] = args;
        if (source.startsWith('s3://')) await fs.writeFile(target, objects.get(source));
        else objects.set(target, await fs.readFile(source));
    };
    const verify = async dir => {
        for (const file of runner.FILES) assert.equal(await fs.readFile(path.join(dir, file), 'utf8'), file);
        verified = true;
    };
    assert.equal(await runner.execute({ create, command, verify }), 'gnosis-synthetic');
    assert.equal(calls.length, 8);
    assert.equal(verified, true);
    await assert.rejects(runner.execute({ create, command: async () => { throw Error('offline'); }, verify }), /offline/);
});
