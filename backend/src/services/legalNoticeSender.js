// Operator-run policy notice delivery. No route or scheduler invokes this module.
const crypto = require('node:crypto');
const { validateNoticePlan } = require('../../../legal/notice-plan');
const { recordNoticeEvidence } = require('../utils/legalEvidence');

function assertApprovedNotice(plan, records, published) {
    validateNoticePlan(plan, records);
    if (!published || published.kind !== plan.kind || published.version !== plan.version
        || published.effectiveAt !== plan.effectiveAt || published.noticeAt !== plan.noticeAt
        || published.ownerApprovalRef !== plan.ownerApprovalRef
        || published.website !== true || published.email !== true) {
        throw new Error('Approved website notice must match the email plan.');
    }
    if (Date.parse(plan.noticeAt) > Date.now() || Date.now() >= Date.parse(plan.effectiveAt)) {
        throw new Error('Notice is outside its approved publication window.');
    }
    if (!plan.urgentReason && Date.parse(plan.effectiveAt) - Date.now() < 30 * 24 * 60 * 60 * 1000) {
        throw new Error('Ordinary notice delivery requires at least 30 days before effect.');
    }
}

function noticeMessage(plan, siteUrl) {
    const title = plan.kind === 'terms' ? 'Terms of Service' : 'Privacy Policy';
    const url = plan.kind === 'terms' ? '/terms' : '/privacy';
    const date = new Date(plan.effectiveAt).toLocaleDateString('en-US', {
        timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric',
    });
    const fullUrl = new URL(url, siteUrl).toString();
    const text = `Gnosis ${title} will change on ${date}. Read the updated policy at ${fullUrl}.`;
    return { subject: `Gnosis ${title} update`, text, html: `<p>Gnosis ${title} will change on ${date}. Read the updated policy at <a href="${fullUrl}">${fullUrl}</a>.</p>` };
}

function noticeKey(plan, subjectRef) {
    return crypto.createHash('sha256').update(`${plan.kind}:${plan.version}:${subjectRef}`).digest('hex');
}

function noticeSubjectRef(userId, secret) {
    if (!Number.isSafeInteger(userId) || userId < 1 || typeof secret !== 'string' || !/^[a-f0-9]{64}$/i.test(secret)) {
        throw new Error('A stable operator notice key is required.');
    }
    const hex = crypto.createHmac('sha256', secret).update(`legal-notice-user:${userId}`).digest('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function sendLegalNotice({ db, sendEmail, plan, records, published, siteUrl, subjectKey, batchSize = 100, retryFailures = false }) {
    assertApprovedNotice(plan, records, published);
    noticeSubjectRef(1, subjectKey);
    const parsedSite = new URL(siteUrl);
    if (parsedSite.protocol !== 'https:' || parsedSite.username || parsedSite.password || parsedSite.search || parsedSite.hash) {
        throw new Error('A clean HTTPS site URL is required.');
    }
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) {
        throw new Error('Batch size must be 1–100.');
    }
    // The operator connection must own the evidence table. The app role cannot
    // read it. A session-level lock prevents simultaneous operator sends.
    const client = await db.connect();
    const lockKey = noticeKey(plan, 'operator-lock');
    let locked = false;
    try {
        const lock = await client.query('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked', [lockKey]);
        locked = lock.rows[0]?.locked === true;
        if (!locked) throw new Error('Another legal notice sender is running.');
        const website = await client.query(
            `SELECT 1 FROM legal_notice_evidence WHERE policy_kind = $1 AND policy_version = $2
             AND channel = 'website' AND delivery_status = 'published' LIMIT 1`, [plan.kind, plan.version]);
        if (!website.rowCount) {
            await recordNoticeEvidence(client, { policyKind: plan.kind, policyVersion: plan.version,
                channel: 'website', deliveryStatus: 'published' });
        }
        const recipients = await client.query(
            `SELECT u.id, u.email FROM users u
             WHERE u.email IS NOT NULL
             ORDER BY u.id`);
        let sent = 0;
        let failed = 0;
        let pending = 0;
        let failedOutstanding = 0;
        let previouslySent = 0;
        for (const recipient of recipients.rows) {
            const subjectRef = noticeSubjectRef(recipient.id, subjectKey);
            const prior = await client.query(
                `SELECT delivery_status FROM legal_notice_evidence WHERE policy_kind = $1 AND policy_version = $2
                 AND channel = 'email' AND subject_ref = $3 ORDER BY id DESC LIMIT 1`,
                [plan.kind, plan.version, subjectRef]);
            if (['sent', 'delivered'].includes(prior.rows[0]?.delivery_status)) { previouslySent++; continue; }
            if (prior.rows[0]?.delivery_status === 'failed' && !retryFailures) { failedOutstanding++; continue; }
            if (sent + failed >= batchSize) { pending++; continue; }
            let response;
            try {
                response = await sendEmail({ to: recipient.email, ...noticeMessage(plan, siteUrl),
                    idempotencyKey: noticeKey(plan, subjectRef) });
            } catch {
                await recordNoticeEvidence(client, { policyKind: plan.kind, policyVersion: plan.version,
                    channel: 'email', subjectRef, deliveryStatus: 'failed' });
                failed++;
                continue;
            }
            if (typeof response?.id !== 'string' || !response.id) {
                throw new Error('Provider acceptance reference is missing; reconcile before retry.');
            }
            // If persistence fails after provider acceptance, abort. An operator
            // must reconcile the uncertain state before another run.
            await recordNoticeEvidence(client, { policyKind: plan.kind, policyVersion: plan.version,
                channel: 'email', subjectRef, deliveryStatus: 'sent',
                providerMessageId: response.id });
            sent++;
        }
        return { eligible: recipients.rowCount, sent, previouslySent, failed, failedOutstanding, pending };
    } finally {
        if (locked) await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lockKey]);
        client.release();
    }
}

module.exports = { assertApprovedNotice, noticeMessage, noticeKey, noticeSubjectRef, sendLegalNotice };
