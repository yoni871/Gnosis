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
const { sendEscalation } = require("./escalationAlerts");

const ALERT_KINDS = {
    "checks-failed": "the daily data-integrity run found failing or errored checks",
    "missed-run": "the daily data-integrity run found a previous-success gap over 36 hours",
    "run-failed": "the daily data-integrity run failed before recording a result",
};

async function sendDataIntegrityAlert(kind, { fetchImpl = globalThis.fetch, env = process.env } = {}) {
    const detail = ALERT_KINDS[kind];
    if (!detail) return { sent: false, reason: "unknown-kind" };
    const apiKey = env.RESEND_API_KEY;
    const from = env.EMAIL_FROM || DEFAULT_EMAIL_FROM;
    const to = env.DATA_INTEGRITY_ALERT_EMAIL || "studygnosis.general@gmail.com";
    if (!apiKey || !from) {
        console.error(`[data-integrity] alert ${kind} (email not configured)`);
        await sendEscalation(kind, detail, { fetchImpl, env });
        return { sent: false, reason: "not-configured" };
    }
    try {
        const response = await fetchImpl("https://api.resend.com/emails", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                from,
                to: [to],
                subject: `[Gnosis] Data-integrity alert: ${kind}`,
                text: `Gnosis data-integrity alert (${kind}): ${detail}. ` +
                    "Check the Preview deployment schedule, the data_integrity_runs ledger, " +
                    "and docs/DataIntegrity.md. This message contains no user data.",
            }),
            signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error("provider rejected");
        await sendEscalation(kind, detail, { fetchImpl, env });
        return { sent: true };
    } catch {
        console.error(`[data-integrity] alert ${kind} (email delivery failed)`);
        await sendEscalation(kind, detail, { fetchImpl, env });
        return { sent: false, reason: "delivery-failed" };
    }
}

module.exports = { sendDataIntegrityAlert, ALERT_KINDS };
