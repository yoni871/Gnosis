// Sanitized operational alerts for refresh-token reuse monitoring
// (Phase 7 Req 3), mirroring utils/dataIntegrityAlerts.js. Fixed
// subject/body per alert kind plus aggregate counts only: no user
// ids, no token material, no secrets. Sent via Resend when
// RESEND_API_KEY is configured; sender is EMAIL_FROM or the shared
// DEFAULT_EMAIL_FROM; destination defaults to the owner-approved
// operations mailbox, overridable via REFRESH_REUSE_ALERT_EMAIL.
// Never throws: a failed alert is logged as one safe line and must
// not mask the monitor's own result.
const { DEFAULT_EMAIL_FROM } = require("./emailTemplate");
const { sendEscalation } = require("./escalationAlerts");

const ALERT_KINDS = {
    "reuse-detected": "the daily refresh-token reuse check found reuse events in its lookback window",
    "missed-run": "the daily refresh-token reuse check found a previous-completed-run gap over 36 hours",
    "run-failed": "the daily refresh-token reuse check failed before completing",
};

async function sendRefreshReuseAlert(kind, summary = {}, { fetchImpl = globalThis.fetch, env = process.env } = {}) {
    const detail = ALERT_KINDS[kind];
    if (!detail) return { sent: false, reason: "unknown-kind" };
    const apiKey = env.RESEND_API_KEY;
    const from = env.EMAIL_FROM || DEFAULT_EMAIL_FROM;
    const to = env.REFRESH_REUSE_ALERT_EMAIL || "studygnosis.general@gmail.com";
    const counts = kind === "reuse-detected"
        ? ` Reuse events: ${summary.reuseCount || 0}; affected users: ${summary.affectedUsers || 0}; latest: ${summary.latestAt || "unknown"}.`
        : "";
    if (!apiKey || !from) {
        console.error(`[refresh-reuse] alert ${kind} (email not configured)`);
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
                subject: `[Gnosis] Refresh-token reuse alert: ${kind}`,
                text: `Gnosis refresh-token reuse alert (${kind}): ${detail}.${counts} ` +
                    "Session families were already revoked when reuse was recorded. " +
                    "Check the schedule, the refresh_reuse_runs ledger, and the health endpoint. " +
                    "Investigate via backend/scripts/security-alerts.js and docs/SecurityAlerts.md. " +
                    "This message contains no user data.",
            }),
            signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error("provider rejected");
        await sendEscalation(kind, detail, { fetchImpl, env });
        return { sent: true };
    } catch {
        console.error(`[refresh-reuse] alert ${kind} (email delivery failed)`);
        await sendEscalation(kind, detail, { fetchImpl, env });
        return { sent: false, reason: "delivery-failed" };
    }
}

module.exports = { sendRefreshReuseAlert, ALERT_KINDS };
