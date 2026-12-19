const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { validateNoticeEvidence, recordNoticeEvidence } =
    require('../../src/utils/legalEvidence');
const retention = require('../../src/routes/retentionRoutes');

test('notice evidence validation rejects identifying and malformed fields', () => {
    const subjectRef = crypto.randomUUID();
    const valid = validateNoticeEvidence({
        policyKind: 'terms', policyVersion: 'draft-launch-v1', channel: 'email',
        subjectRef, deliveryStatus: 'delivered', providerMessageId: 'provider-1',
    });
    assert.equal(valid.providerRefHash,
        crypto.createHash('sha256').update('provider-1').digest('hex'));
    assert.equal(valid.subjectRef, subjectRef);
    for (const bad of [
        { policyKind: 'terms', policyVersion: 'v', channel: 'email', subjectRef, deliveryStatus: 'sent', email: 'a@example.invalid' },
        { policyKind: 'terms', policyVersion: 'v', channel: 'email', subjectRef, deliveryStatus: 'sent', ipAddress: '192.0.2.1' },
        { policyKind: 'terms', policyVersion: 'v', channel: 'email', deliveryStatus: 'sent' },
        { policyKind: 'terms', policyVersion: 'v', channel: 'website', subjectRef, deliveryStatus: 'published' },
        { policyKind: 'terms', policyVersion: 'v', channel: 'website', deliveryStatus: 'sent' },
        { policyKind: 'other', policyVersion: 'v', channel: 'website', deliveryStatus: 'published' },
        { policyKind: 'terms', policyVersion: '', channel: 'website', deliveryStatus: 'published' },
        { policyKind: 'terms', policyVersion: 'v', channel: 'email', subjectRef: 'not-a-uuid', deliveryStatus: 'sent' },
        null, [], 'notice',
    ]) {
        assert.throws(() => validateNoticeEvidence(bad), undefined, JSON.stringify(bad));
    }
});

test('notice evidence recording calls only the definer function', async () => {
    const calls = [];
    const db = { query: async (sql, params) => { calls.push({ sql, params }); } };
    await recordNoticeEvidence(db, {
        policyKind: 'privacy', policyVersion: 'privacy-draft-2026-12-18',
        channel: 'website', deliveryStatus: 'published',
    });
    assert.equal(calls.length, 1);
    assert.match(calls[0].sql, /^SELECT record_legal_notice_evidence\(\$1, \$2, \$3, \$4, \$5, \$6\)$/);
    assert.deepEqual(calls[0].params,
        ['privacy', 'privacy-draft-2026-12-18', 'website', null, 'published', null]);
});

test('legal-evidence cron gate fails closed unless exactly enabled', () => {
    const saved = { ...process.env };
    try {
        delete process.env.LEGAL_EVIDENCE_RETENTION_CRON_ENABLED;
        assert.equal(retention.legalEvidenceCronEnabled(), false);
        for (const value of ['false', 'TRUE', '1', ' true', 'yes']) {
            process.env.LEGAL_EVIDENCE_RETENTION_CRON_ENABLED = value;
            assert.equal(retention.legalEvidenceCronEnabled(), false, value);
        }
        process.env.LEGAL_EVIDENCE_RETENTION_CRON_ENABLED = 'true';
        assert.equal(retention.legalEvidenceCronEnabled(), true);
        // Independent of the security-event gate.
        delete process.env.SECURITY_EVENT_RETENTION_CRON_ENABLED;
        assert.equal(retention.retentionCronEnabled(), false);
        assert.equal(retention.legalEvidenceCronEnabled(), true);
    } finally {
        process.env = saved;
    }
    const route = fs.readFileSync(path.join(__dirname,
        '../../src/routes/retentionRoutes.js'), 'utf8');
    assert.match(route, /legal-evidence-retention", retentionRateLimit,[\s\S]*?!legalEvidenceCronEnabled\(\) \|\| !sweepBearerMatches\(req\)/);
    assert.match(route, /legal-evidence-retention\/health", retentionRateLimit,[\s\S]*?!legalEvidenceCronEnabled\(\) \|\| !healthBearerMatches\(req\)/);
    // D1: health reads overdue_after (post-cleanup), never overdue_before.
    assert.match(route, /SELECT overdue_after FROM legal_evidence_retention_runs/);
    assert.doesNotMatch(route, /SELECT overdue_before FROM legal_evidence_retention_runs/);
});

test('legal-evidence migration is pseudonymous, execute-only, and hold-aware', () => {
    const sql = fs.readFileSync(path.join(__dirname,
        '../../../database/migrations/app/20261219000000_legal-evidence-retention.sql'), 'utf8');
    assert.match(sql, /interval '4 years'/);
    assert.match(sql, /subject_ref UUID/);
    // No identifying columns: exact column sets are proven against the
    // migrated schema in the migration/application suites.
    assert.doesNotMatch(sql, /^\s+(email|first_name|last_name|ip_address|user_id|content)\s/m);
    assert.match(sql, /REVOKE ALL ON FUNCTION purge_legal_evidence\(\) FROM PUBLIC/);
    assert.match(sql, /REVOKE ALL ON FUNCTION record_legal_notice_evidence\(TEXT, TEXT, TEXT, UUID, TEXT, TEXT\) FROM PUBLIC/);
    assert.match(sql, /CREATE TRIGGER users_stamp_legal_evidence_deletion\s+BEFORE DELETE ON users/);
    assert.match(sql, /CREATE TRIGGER user_terms_acceptances_record_evidence\s+AFTER INSERT ON user_terms_acceptances/);
    assert.match(sql, /legal_evidence_holds/);
    assert.match(sql, /released_at IS NULL/);
    assert.doesNotMatch(sql, /GRANT .* ON legal_/);
    const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, '../../vercel.json'), 'utf8'));
    assert.deepEqual(vercel.schedules['legal-evidence-retention'], {
        schedule: '47 3 * * *', timezone: 'UTC',
        path: '/api/internal/legal-evidence-retention', requestMethod: 'GET',
    });
});

const { sendRetentionAlert } = require('../../src/utils/retentionAlerts');

test('legal-evidence alert email uses legal wording and the legal doc', async () => {
    for (const kind of ['legal-missed-run', 'legal-overdue', 'legal-sweep-failed']) {
        let captured;
        const fetchImpl = async (url, options) => {
            captured = { url, body: JSON.parse(options.body) };
            return { ok: true };
        };
        const env = { RESEND_API_KEY: 'test-key', EMAIL_FROM: 'Gnosis <alerts@example.invalid>' };
        const result = await sendRetentionAlert(kind, { fetchImpl, env });
        assert.equal(result.sent, true, kind);
        assert.match(captured.body.subject, /Legal-evidence retention alert/, kind);
        assert.doesNotMatch(captured.body.subject, /Security-event/, kind);
        assert.match(captured.body.text, /legal-evidence retention alert/, kind);
        assert.match(captured.body.text, /docs\/LegalPolicyVersionsAndNotices\.md/, kind);
        assert.doesNotMatch(captured.body.text, /SecurityEvents\.md|security-event/, kind);
        assert.doesNotMatch(captured.body.text, /subject_ref|Bearer|test-key/, kind);
    }
});
