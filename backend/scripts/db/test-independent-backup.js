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
    assert.throws(() => runner.approvedScope({ GNOSIS_BACKUP_APPROVED_SOURCES: '' }), /source scope/);
    assert.throws(() => runner.approvedScope({ GNOSIS_BACKUP_APPROVED_SOURCES: 'app,bible' }), /source scope/);
    assert.throws(() => runner.approvedScope({ GNOSIS_BACKUP_APPROVED_SOURCES: 'app,app,commentary' }), /source scope/);
    assert.throws(() => runner.approvedScope({ GNOSIS_BACKUP_APPROVED_SOURCES: 'App,bible,commentary' }), /source scope/);
    assert.throws(() => runner.approvedScope({ GNOSIS_BACKUP_APPROVED_SOURCES: 'app,bible,commentary,unexpected' }), /source scope/);
    assert.doesNotThrow(() => runner.approvedScope({ GNOSIS_BACKUP_APPROVED_SOURCES: 'commentary,app,bible' }));
    assert.doesNotThrow(() => runner.approvedScope({ GNOSIS_BACKUP_APPROVED_SOURCES: ' app , bible , commentary ' }));
});

test('refuses an unapproved source scope before creating or uploading', async () => {
    process.env.GNOSIS_BACKUP_BUCKET = 'example-backups';
    process.env.GNOSIS_BACKUP_PREFIX = 'gnosis';
    process.env.GNOSIS_BACKUP_KEY_HEX = crypto.randomBytes(32).toString('hex');
    process.env.GNOSIS_BACKUP_APPROVED_SOURCES = 'app,bible,commentary,app-preview';
    let created = false;
    let commanded = false;
    await assert.rejects(runner.execute({
        create: async () => { created = true; },
        command: async () => { commanded = true; },
        verify: async () => {},
    }), /source scope/);
    assert.equal(created, false);
    assert.equal(commanded, false);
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
        await fs.chmod(file, 0o640);
        await assert.rejects(runner.backupKey({ GNOSIS_BACKUP_KEY_FILE: file }), /private/);
        await fs.chmod(file, 0o600);
        const link = path.join(dir, 'key-link');
        await fs.symlink(file, link);
        await assert.rejects(runner.backupKey({ GNOSIS_BACKUP_KEY_FILE: link }));
        await assert.rejects(runner.backupKey({ GNOSIS_BACKUP_KEY_FILE: dir }), /private/);
        await assert.rejects(runner.backupKey({ GNOSIS_BACKUP_KEY_FILE: 'relative/key' }), /absolute/);
        await fs.writeFile(file, `${hex}extra`, { mode: 0o600 });
        const error = await runner.backupKey({ GNOSIS_BACKUP_KEY_FILE: file }).catch(e => e);
        assert.match(error.message, /private|64-character/);
        assert.equal(error.message.includes(hex), false);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('AWS child receives only allowlisted variables', async () => {
    const secret = 'synthetic-secret';
    process.env.GNOSIS_BACKUP_KEY_HEX = secret;
    process.env.GNOSIS_BACKUP_KEY_FILE = '/synthetic/key';
    process.env.GNOSIS_BACKUP_APP_URL = secret;
    process.env.GNOSIS_BACKUP_BIBLE_URL = secret;
    process.env.GNOSIS_BACKUP_COMMENTARY_URL = secret;
    process.env.DATABASE_URL = secret;
    process.env.AWS_SECRET_ACCESS_KEY = 'synthetic-aws-secret';
    const output = path.join(require('node:os').tmpdir(), `gnosis-env-${process.pid}.json`);
    try {
        await runner.run(process.execPath, ['-e', `require('node:fs').writeFileSync(${JSON.stringify(output)}, JSON.stringify(process.env))`]);
        const childEnv = JSON.parse(await fs.readFile(output, 'utf8'));
        // macOS may add this variable while starting a child process.
        for (const name of Object.keys(childEnv)) assert.ok(
            runner.AWS_ENV.includes(name) || name === '__CF_USER_TEXT_ENCODING',
            `unexpected child env ${name}`);
        assert.equal(childEnv.GNOSIS_BACKUP_KEY_HEX, undefined);
        assert.equal(childEnv.GNOSIS_BACKUP_KEY_FILE, undefined);
        assert.equal(childEnv.GNOSIS_BACKUP_APP_URL, undefined);
        assert.equal(childEnv.DATABASE_URL, undefined);
        assert.equal(childEnv.HOME, undefined);
        assert.equal(childEnv.AWS_SECRET_ACCESS_KEY, 'synthetic-aws-secret');
        assert.equal(childEnv.PATH, process.env.PATH);
    } finally {
        delete process.env.GNOSIS_BACKUP_KEY_FILE;
        delete process.env.AWS_SECRET_ACCESS_KEY;
        await fs.rm(output, { force: true });
    }
});

test('zeroes the key buffer after a run', async () => {
    process.env.GNOSIS_BACKUP_BUCKET = 'example-backups';
    process.env.GNOSIS_BACKUP_PREFIX = 'gnosis';
    process.env.GNOSIS_BACKUP_KEY_HEX = crypto.randomBytes(32).toString('hex');
    process.env.GNOSIS_BACKUP_APPROVED_SOURCES = 'app,bible,commentary';
    let captured;
    const create = async (root, key) => {
        captured = key;
        const dir = path.join(root, 'gnosis-synthetic');
        await fs.mkdir(dir);
        for (const file of runner.FILES) await fs.writeFile(path.join(dir, file), file);
        return dir;
    };
    const objects = new Map();
    const command = async (_binary, args) => {
        const [,, source, target] = args;
        if (source.startsWith('s3://')) await fs.writeFile(target, objects.get(source));
        else objects.set(target, await fs.readFile(source));
    };
    await runner.execute({ create, command, verify: async () => {} });
    assert.ok(captured.every(byte => byte === 0));
});
