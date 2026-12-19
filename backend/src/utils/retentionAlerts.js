// Sanitized operational alerts for the security-event retention sweep
// (Phase 3 Step 5). Fixed subject/body per alert kind: no event data,
// no user ids, no counts beyond the alert kind, no secrets. Sent via
// Resend only when RESEND_API_KEY + EMAIL_FROM are configured; the
// destination defaults to the owner-approved operations mailbox and
// can be overridden per environment. Never throws: alerting must not
// change the sweep response, and a failed alert is itself logged as
// one safe line. The dead-man's-switch for a scheduler that never
// invokes the endpoint is the external checker polling the health
// endpoint (docs/SecurityEvents.md) — this module covers failures
// the endpoint itself observes.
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
    const apiKey = env.RESEND_API_KEY;
    const from = env.EMAIL_FROM;
    const to = env.SECURITY_EVENT_RETENTION_ALERT_EMAIL || "studygnosis.general@gmail.com";
    if (!apiKey || !from) {
        console.error(`[retention] alert ${kind} (email not configured)`);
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
                subject: `[Gnosis] Security-event retention alert: ${kind}`,
                text: `Gnosis security-event retention alert (${kind}): ${detail}. ` +
                    "Check the Preview deployment schedule, the retention run ledger, " +
                    "and docs/SecurityEvents.md. This message contains no event data.",
            }),
            signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error("provider rejected");
        return { sent: true };
    } catch {
        console.error(`[retention] alert ${kind} (email delivery failed)`);
        return { sent: false, reason: "delivery-failed" };
    }
}

module.exports = { sendRetentionAlert, ALERT_KINDS };
