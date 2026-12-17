// Operator-only security-event retention sweep. Run daily from the existing
// operator scheduler with a table-owner connection. Alert if a run is missed,
// fails, or reports an overdue row. No application request runs this job.
//
// Delete at 11 calendar months, one month before the approved 12-month
// maximum. Database time determines both cutoffs; only aggregate counts leave
// this process. The buffer tolerates short outages, but the operator must
// monitor missed runs to preserve the maximum during a longer outage.

async function purgeSecurityEvents(db) {
    const role = await db.query(`SELECT pg_get_userbyid(relowner) = current_user AS owns
        FROM pg_class WHERE oid = 'public.security_events'::regclass`);
    if (role.rows[0]?.owns !== true) {
        throw new Error('Security-event purge requires the table owner.');
    }

    const cutoffs = await db.query(`SELECT now() - interval '11 months' AS purge_before,
        now() - interval '12 months' AS max_before`);
    const { purge_before: purgeBefore, max_before: maxBefore } = cutoffs.rows[0];
    const overdue = await db.query(
        'SELECT EXISTS (SELECT 1 FROM security_events WHERE created_at < $1) AS found', [maxBefore]);
    const deleted = await db.query(
        'DELETE FROM security_events WHERE created_at < $1', [purgeBefore]);
    const remaining = await db.query(
        'SELECT EXISTS (SELECT 1 FROM security_events WHERE created_at < $1) AS found', [purgeBefore]);
    if (remaining.rows[0]?.found !== false) {
        throw new Error('Security-event purge left expired rows.');
    }
    return { deleted: deleted.rowCount, overdueBefore: overdue.rows[0]?.found === true };
}

async function main() {
    require('../src/config/env').loadEnvironment({ quiet: true });
    const db = require('../src/db/db');
    try {
        const result = await purgeSecurityEvents(db);
        console.log(`Purged ${result.deleted} security-event rows.`);
        if (result.overdueBefore) {
            console.error('Security-event retention maximum was exceeded before this sweep.');
            process.exitCode = 1;
        }
    } finally {
        await db.end();
    }
}

if (require.main === module) {
    main().catch(error => {
        console.error(`Security-event purge failed: ${error.code || 'unknown error'}`);
        process.exitCode = 1;
    });
}

module.exports = { purgeSecurityEvents };
