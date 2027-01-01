// Manual operator tool. Never called by an API route, build, or scheduler.
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { secureConnectionConfig } = require('../src/db/tlsOptions');
const { sendLegalNotice } = require('../src/services/legalNoticeSender');
const { createResendClient } = require('../src/utils/resendClient');

async function main() {
    if (process.env.LEGAL_NOTICE_SEND_ENABLED !== 'true'
        || process.env.LEGAL_NOTICE_WEBSITE_VERIFIED !== 'true') {
        throw new Error('Legal notice delivery is closed.');
    }
    const planPath = process.argv[2];
    if (!planPath || process.argv.length !== 3) throw new Error('Provide one approved notice plan path.');
    const plan = JSON.parse(fs.readFileSync(path.resolve(planPath), 'utf8'));
    if (!process.env.LEGAL_NOTICE_OWNER_APPROVAL_REF
        || plan.ownerApprovalRef !== process.env.LEGAL_NOTICE_OWNER_APPROVAL_REF) {
        throw new Error('Owner approval reference mismatch.');
    }
    const records = require('../../legal/policy-records.json').records;
    const published = require('../../legal/active-notices.json').notices.find(
        (notice) => notice.kind === plan.kind && notice.version === plan.version);
    const url = process.env.LEGAL_NOTICE_OPERATOR_DATABASE_URL;
    if (!url) throw new Error('Operator database credential is required.');
    // Shared TLS policy, explicit fields only: duplicate/override
    // parameters and weakening sslmodes (disable, no-verify, allow,
    // prefer, libpq-compat modes) are refused before connecting;
    // sslmode=no-verify is no longer silently neutralized. Remote
    // hosts always verify the server certificate.
    let config;
    try {
        config = secureConnectionConfig(url);
    } catch {
        throw new Error('A secure operator database URL is required.');
    }
    const db = new Pool({ ...config, max: 1 });
    try {
        const result = await sendLegalNotice({ db, plan, records, published,
            siteUrl: process.env.FRONTEND_URL,
            subjectKey: process.env.LEGAL_NOTICE_SUBJECT_KEY,
            retryFailures: process.env.LEGAL_NOTICE_RETRY_FAILURES === 'true',
            sendEmail: createResendClient().sendEmail });
        process.stdout.write(`Legal notice batch: ${result.eligible} eligible, ${result.sent} sent now, ${result.previouslySent} previously sent, ${result.failed} failed now, ${result.failedOutstanding} prior failures, ${result.pending} pending.\n`);
        if (result.failed || result.failedOutstanding) process.exitCode = 1;
    } finally {
        await db.end();
    }
}

main().catch(() => {
    // Never log plan contents, email addresses, provider responses or credentials.
    process.stderr.write('Legal notice delivery stopped; reconcile evidence before retrying.\n');
    process.exitCode = 1;
});
