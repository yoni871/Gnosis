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
    process.env.GNOSIS_BACKUP_APPROVED_SOURCES = 'app,bible,commentary';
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

test('rejects missing or extra approved sources', () => {
    assert.throws(() => runner.approvedScope({}), /source scope/);
    assert.throws(() => runner.approvedScope({ GNOSIS_BACKUP_APPROVED_SOURCES: 'app,bible,commentary,fourth' }), /fourth source/);
    assert.doesNotThrow(() => runner.approvedScope({ GNOSIS_BACKUP_APPROVED_SOURCES: 'commentary,app,bible' }));
});

test('reads a private key file and rejects conflicting or exposed keys', async () => {
    const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'gnosis-key-test-'));
    const file = path.join(dir, 'key');
    const hex = crypto.randomBytes(32).toString('hex');
    try {
        await fs.writeFile(file, `${hex}\n`, { mode: 0o600 });
        assert.equal((await runner.backupKey({ GNOSIS_BACKUP_KEY_FILE: file })).toString('hex'), hex);
        await assert.rejects(runner.backupKey({ GNOSIS_BACKUP_KEY_FILE: file, GNOSIS_BACKUP_KEY_HEX: hex }), /Choose one/);
        await fs.chmod(file, 0o644);
        await assert.rejects(runner.backupKey({ GNOSIS_BACKUP_KEY_FILE: file }), /private/);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('AWS child receives only allowlisted variables', async () => {
    const secret = 'synthetic-secret';
    process.env.GNOSIS_BACKUP_KEY_HEX = secret;
    process.env.GNOSIS_BACKUP_APP_URL = secret;
    const output = path.join(require('node:os').tmpdir(), `gnosis-env-${process.pid}.json`);
    try {
        await runner.run(process.execPath, ['-e', `require('node:fs').writeFileSync(${JSON.stringify(output)}, JSON.stringify(process.env))`]);
        const childEnv = JSON.parse(await fs.readFile(output, 'utf8'));
        assert.equal(childEnv.GNOSIS_BACKUP_KEY_HEX, undefined);
        assert.equal(childEnv.GNOSIS_BACKUP_APP_URL, undefined);
        assert.equal(childEnv.PATH, process.env.PATH);
    } finally { await fs.rm(output, { force: true }); }
});
