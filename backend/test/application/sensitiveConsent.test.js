// Step 7 PR D HTTP integration: direct-API note writes are blocked
// without consent, grant enables them, withdrawal (retain then
// delete) blocks again and removes notes in the same transaction.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { contextFromEnvironment, createTestPool } = require('../helpers/application-database');
const { startBackend, workerEnvironment } = require('../helpers/backend-instance');
const { withUser } = require('../../src/db/userContext');

const context = contextFromEnvironment();
let database, worker, bookId;

test.before(async () => {
    database = await createTestPool(context);
    worker = await startBackend(context);
    bookId = (await database.pool.query('SELECT id FROM bible_books ORDER BY id LIMIT 1')).rows[0].id;
});
test.after(async () => { if (worker) await worker.stop(); if (database) await database.close(); });

async function account(group) {
    const id = (await database.pool.query(
        'INSERT INTO users(email) VALUES ($1) RETURNING id',
        [`consent-${crypto.randomUUID()}@fixture.invalid`])).rows[0].id;
    const sid = crypto.randomUUID();
    await database.pool.query(
        "INSERT INTO auth_sessions(id,user_id,expires_at) VALUES ($1,$2,now()+interval '1 hour')",
        [sid, id]);
    if (group) {
        await withUser(database.pool, id, client => client.query(
            `INSERT INTO user_terms_acceptances(user_id, terms_version, eligibility_policy_version,
                eligibility_geo_country_group, eligibility_declared_country_group,
                eligibility_effective_country_group, eligibility_age_band, eligibility_outcome)
             VALUES ($1, 'draft-launch-v1', 'phased-registration-v1', $2, $2, $2, '18plus', 'eligible')`,
            [id, group]));
    }
    return { id, token: jwt.sign({ userId: id, sid }, workerEnvironment().JWT_SECRET,
        { algorithm: 'HS256', issuer: 'gnosis', audience: 'gnosis-api', expiresIn: '1h' }) };
}

async function request(user, path, method = 'GET', body) {
    const res = await fetch(`${worker.url}/api/${path}`, {
        method,
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json', Connection: 'close' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15000),
    });
    return { status: res.status, data: JSON.parse(await res.text()) };
}

const noteBody = () => ({ bookId, startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 1, content: 'consent fixture' });

test('BR account: direct-API writes blocked until consent, withdrawal retain/delete', async () => {
    const user = await account('BR');
    const blocked = await request(user, 'notes', 'POST', noteBody());
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.code, 'SENSITIVE_CONSENT_REQUIRED');
    assert.equal((await request(user, 'notes/consent')).data.required, true);
    // Non-explicit / stale-version grants are refused.
    assert.equal((await request(user, 'notes/consent', 'POST',
        { consent: true, consentVersion: 'old' })).status, 400);
    const granted = await request(user, 'notes/consent', 'POST',
        { consent: true, consentVersion: 'sensitive-notes-v1' });
    assert.equal(granted.status, 200);
    assert.equal(granted.data.notesAllowed, true);
    const created = await request(user, 'notes', 'POST', noteBody());
    assert.equal(created.status, 201);

    const retained = await request(user, 'notes/consent/withdraw', 'POST',
        { notesDisposition: 'retain' });
    assert.equal(retained.status, 200);
    assert.equal(retained.data.deletedNotes, 0);
    // Update is processing too: blocked; reading still works.
    assert.equal((await request(user, `notes/${created.data.id}`, 'PATCH',
        { content: 'edited' })).status, 403);
    assert.equal((await request(user, 'notes')).status, 200);

    // Repeat withdrawal changing disposition deletes notes atomically.
    const deleted = await request(user, 'notes/consent/withdraw', 'POST',
        { notesDisposition: 'delete' });
    assert.equal(deleted.status, 200);
    assert.equal(deleted.data.deletedNotes, 1);
    const list = await request(user, 'notes');
    assert.equal((list.data.items || list.data).length, 0);
});

test('US account unchanged; unknown pre-existing account fails closed', async () => {
    const us = await account('US');
    assert.equal((await request(us, 'notes/consent')).data.required, false);
    assert.equal((await request(us, 'notes', 'POST', noteBody())).status, 201);

    const unknown = await account(null);
    assert.equal((await request(unknown, 'notes', 'POST', noteBody())).status, 403);
    await request(unknown, 'notes/consent', 'POST',
        { consent: true, consentVersion: 'sensitive-notes-v1' });
    assert.equal((await request(unknown, 'notes', 'POST', noteBody())).status, 201);
});
