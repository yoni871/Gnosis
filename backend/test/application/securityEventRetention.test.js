const test = require('node:test');
const assert = require('node:assert/strict');
const { contextFromEnvironment, createTestPool } = require('../helpers/application-database');

const context = contextFromEnvironment();
let database;

test.before(async () => { database = await createTestPool(context); });
test.after(async () => { await database.pool.end(); });

async function seed(kind, ageSql, userId = null, actorUserId = null, eventCount = null) {
    await database.pool.query(
        `INSERT INTO security_events(kind, user_id, actor_user_id, event_count, created_at)
         VALUES ($1, $2, $3, $4, now() - (${ageSql}))`,
        [kind, userId, actorUserId, eventCount]);
}

test('purge deletes only rows older than 11 months, flags 12-month breach, is idempotent', async () => {
    await seed('login.success', "interval '11 months' - interval '1 hour'"); // inside: keep
    await seed('login.success', "interval '11 months' + interval '1 hour'"); // outside: delete
    await seed('login.failure', "interval '12 months' + interval '1 day'");  // overdue: delete + flag
    await seed('login.success', "interval '1 day'");                          // recent: keep

    const first = await database.pool.query(
        'SELECT deleted_count, overdue_before, previous_success_at FROM purge_security_events()');
    assert.equal(first.rows[0].deleted_count, 2);
    assert.equal(first.rows[0].overdue_before, true);
    assert.equal(first.rows[0].previous_success_at, null);

    const remaining = await database.pool.query(
        'SELECT count(*)::int AS n FROM security_events WHERE created_at < now() - interval \'11 months\'');
    assert.equal(remaining.rows[0].n, 0);

    const second = await database.pool.query(
        'SELECT deleted_count, overdue_before, previous_success_at FROM purge_security_events()');
    assert.equal(second.rows[0].deleted_count, 0, 'retry/idempotent re-run deletes nothing');
    assert.equal(second.rows[0].overdue_before, false);
    assert.ok(second.rows[0].previous_success_at, 'previous successful run is recorded');
});

test('runtime role cannot delete or update security_events directly', async () => {
    await assert.rejects(database.pool.query('DELETE FROM security_events'), /permission denied/);
    await assert.rejects(
        database.pool.query('UPDATE security_events SET user_id = NULL'), /permission denied/);
});

test('deletion trigger anonymizes only the deleted user; runtime cannot anonymize arbitrarily', async () => {
    const mkUser = async email => (await database.pool.query(
        `INSERT INTO users(first_name, last_name, email, password_hash, email_verified_at)
         VALUES ('Ret', 'Test', $1, 'x', now()) RETURNING id`, [email])).rows[0].id;
    const gone = await mkUser('retention-gone@example.invalid');
    const kept = await mkUser('retention-kept@example.invalid');
    await seed('login.success', "interval '1 hour'", gone);
    await seed('login.success', "interval '1 hour'", kept);
    await seed('operator.sessions_revoked', "interval '1 hour'", kept, gone, 2);
    await seed('operator.sessions_revoked', "interval '1 hour'", gone, kept, 3);

    // Compromised-runtime model: no callable anonymize function exists,
    // and direct UPDATE/DELETE are denied (asserted above).
    await assert.rejects(
        database.pool.query('SELECT anonymize_security_events($1)', [kept]),
        /does not exist/);
    await assert.rejects(
        database.pool.query('SELECT anonymize_deleted_user_security_events()'),
        /permission denied|does not exist/);

    await database.pool.query('DELETE FROM users WHERE id = $1', [gone]);
    const goneRows = await database.pool.query(
        'SELECT count(*)::int AS n FROM security_events WHERE user_id = $1', [gone]);
    assert.equal(goneRows.rows[0].n, 0, 'deleted user id stripped by trigger');
    const keptRows = await database.pool.query(
        'SELECT count(*)::int AS n FROM security_events WHERE user_id = $1', [kept]);
    assert.equal(keptRows.rows[0].n, 2, 'other user untouched');
    const goneActorRows = await database.pool.query(
        'SELECT count(*)::int AS n FROM security_events WHERE actor_user_id = $1', [gone]);
    assert.equal(goneActorRows.rows[0].n, 0, 'deleted actor id stripped by trigger');
    const attributed = await database.pool.query(
        `SELECT user_id, actor_user_id, event_count FROM security_events
         WHERE kind = 'operator.sessions_revoked' ORDER BY event_count`);
    assert.deepEqual(attributed.rows, [
        { user_id: kept, actor_user_id: null, event_count: 2 },
        { user_id: null, actor_user_id: kept, event_count: 3 },
    ], 'subject/actor identifiers strip independently; counts remain');
    const anon = await database.pool.query(
        `SELECT count(*)::int AS n FROM security_events
         WHERE user_id IS NULL AND kind = 'login.success'`);
    assert.ok(anon.rows[0].n >= 1, 'event record retained, identifier removed');
});

test('health ledger is readable by runtime for dead-man switch', async () => {
    const result = await database.pool.query(
        'SELECT max(finished_at) AS last_success_at FROM security_event_retention_runs');
    assert.ok(result.rows[0].last_success_at, 'purge runs recorded in ledger');
});
