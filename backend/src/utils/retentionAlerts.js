// Sanitized operational alerts for the retention sweeps
// (security events, Phase 3 Step 5; legal evidence, Step 6 — legal
// kinds carry legal-evidence subject/body wording and point at the
// legal-evidence doc, never the security-event one). Fixed
// subject/body per alert kind: no event/evidence data,
// no user ids, no counts beyond the alert kind, no secrets. Sent via
// Resend when RESEND_API_KEY is configured; the sender is EMAIL_FROM
// or the shared DEFAULT_EMAIL_FROM (same fallback as account mail,
// so the documented default config does not silently degrade alerts
// to a log line); the destination defaults to the owner-approved
// operations mailbox and
// can be overridden per environment. Never throws: alerting must not
// change the sweep response, and a failed alert is itself logged as
// one safe line. The dead-man's-switch for a scheduler that never
// invokes the endpoint is the external checker polling the health
// endpoint (docs/SecurityEvents.md) — this module covers failures
// the endpoint itself observes.
const { DEFAULT_EMAIL_FROM } = require("./emailTemplate");
const { sendEscalation } = require("./escalationAlerts");

const ALERT_KINDS = {
    "missed-run": "the daily sweep found a previous-success gap over 36 hours",
    "overdue": "security events older than the 12-month maximum existed before the sweep",
    "sweep-failed": "the daily security-event retention sweep failed",
    "stale-health": "the retention health check found no successful sweep within 36 hours",
    "legal-missed-run": "the daily legal-evidence sweep found a previous-success gap over 36 hours",
    "legal-overdue": "unheld legal evidence more than 30 days past its 4-year retention existed before the sweep",
    "legal-sweep-failed": "the daily legal-evidence retention sweep failed",
};

async function sendRetentionAlert(kind, { fetchImpl = globalThis.fetch, env = process.env } = {}) {
    const detail = ALERT_KINDS[kind];
    if (!detail) return { sent: false, reason: "unknown-kind" };
    const legal = kind.startsWith("legal-");
    const label = legal ? "legal-evidence retention" : "security-event retention";
    const doc = legal ? "docs/LegalPolicyVersionsAndNotices.md" : "docs/SecurityEvents.md";
    const dataNoun = legal ? "evidence" : "event";
    const apiKey = env.RESEND_API_KEY;
    const from = env.EMAIL_FROM || DEFAULT_EMAIL_FROM;
    const to = env.SECURITY_EVENT_RETENTION_ALERT_EMAIL || "studygnosis.general@gmail.com";
    if (!apiKey || !from) {
        console.error(`[retention] alert ${kind} (email not configured)`);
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
                subject: `[Gnosis] ${legal ? "Legal-evidence" : "Security-event"} retention alert: ${kind}`,
                text: `Gnosis ${label} alert (${kind}): ${detail}. ` +
                    "Check the Preview deployment schedule, the retention run ledger, " +
                    `and ${doc}. This message contains no ${dataNoun} data.`,
            }),
            signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error("provider rejected");
        await sendEscalation(kind, detail, { fetchImpl, env });
        return { sent: true };
    } catch {
        console.error(`[retention] alert ${kind} (email delivery failed)`);
        await sendEscalation(kind, detail, { fetchImpl, env });
        return { sent: false, reason: "delivery-failed" };
    }
}

module.exports = { sendRetentionAlert, ALERT_KINDS };
