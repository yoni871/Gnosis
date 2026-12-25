// Sanitized operational alerts for the data-integrity checks
// (Phase 5 PR 3), mirroring utils/retentionAlerts.js. Fixed
// subject/body per alert kind: no row data, no user ids, no counts
// beyond the alert kind, no secrets. Sent via Resend when
// RESEND_API_KEY is configured; the sender is EMAIL_FROM or the
// shared DEFAULT_EMAIL_FROM (same fallback as account mail, so the
// documented default config does not silently degrade alerts to a
// log line); the destination
// defaults to the owner-approved operations mailbox and can be
// overridden per environment. Never throws: alerting must not
// change the check response, and a failed alert is itself logged as
// one safe line. The dead-man's switch for a scheduler that never
// invokes the endpoint is the external checker polling the health
// endpoint (docs/DataIntegrity.md) — this module covers failures
// the endpoint itself observes.
const { DEFAULT_EMAIL_FROM } = require("./emailTemplate");
const { sendEscalation, escalationEnvironment } = require("./escalationAlerts");
const { sendAlertEmail, parseAlertRecipients } = require("./alertEmail");

const ALERT_KINDS = {
    "checks-failed": "the daily data-integrity run found failing or errored checks",
    "missed-run": "the daily data-integrity run found a previous-success gap over 36 hours",
    "run-failed": "the daily data-integrity run failed before recording a result",
};

async function sendDataIntegrityAlert(kind, { fetchImpl = globalThis.fetch, env = process.env, delayImpl } = {}) {
    const detail = ALERT_KINDS[kind];
    if (!detail) return { sent: false, reason: "unknown-kind" };
    const apiKey = env.RESEND_API_KEY;
    const from = env.EMAIL_FROM || DEFAULT_EMAIL_FROM;
    // CRITICAL: comma-separated primary,backup list (see alertEmail.js).
    const to = parseAlertRecipients(env.DATA_INTEGRITY_ALERT_EMAIL);
    if (!apiKey || !from) {
        console.error(`[data-integrity] alert ${kind} (email not configured)`);
        await sendEscalation(kind, detail, { fetchImpl, env });
        return { sent: false, reason: "not-configured" };
    }
    const environment = escalationEnvironment(env);
    const result = await sendAlertEmail({
        prefix: "data-integrity",
        kind,
        apiKey,
        from,
        to,
        subject: `[Gnosis][${environment}][CRITICAL] Data-integrity alert: ${kind}`,
        text: `Gnosis data-integrity alert (${kind}): ${detail}. ` +
            `Severity: CRITICAL. Environment: ${environment}. ` +
            "Check the deployment schedule for this environment, the data_integrity_runs ledger, " +
            "and docs/DataIntegrity.md. This message contains no user data.",
    }, { fetchImpl, delayImpl });
    await sendEscalation(kind, detail, { fetchImpl, env });
    return result;
}

module.exports = { sendDataIntegrityAlert, ALERT_KINDS };
