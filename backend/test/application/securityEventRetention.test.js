const test = require('node:test');
const assert = require('node:assert/strict');
const { contextFromEnvironment, createTestPool } = require('../helpers/application-database');

const context = contextFromEnvironment();
let database;

test.before(async () => { database = await createTestPool(context); });
test.after(async () => { await database.pool.end(); });

async function seed(kind, ageSql, userId = null) {
    await database.pool.query(
        `INSERT INTO security_events(kind, user_id, created_at) VALUES ($1, $2, now() - (${ageSql}))`,
        [kind, userId]);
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

test('anonymize strips only the target user id', async () => {
    await seed('login.success', "interval '1 hour'", 424242);
    await seed('login.success', "interval '1 hour'", 434343);
    const result = await database.pool.query('SELECT anonymize_security_events($1) AS n', [424242]);
    assert.equal(result.rows[0].n, 1);
    const rows = await database.pool.query(
        'SELECT count(*)::int AS n FROM security_events WHERE user_id = 424242');
    assert.equal(rows.rows[0].n, 0);
    const other = await database.pool.query(
        'SELECT count(*)::int AS n FROM security_events WHERE user_id = 434343');
    assert.equal(other.rows[0].n, 1);
});
