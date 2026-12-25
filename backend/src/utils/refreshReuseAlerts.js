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
const { sendEscalation, escalationEnvironment } = require("./escalationAlerts");
const { sendAlertEmail, parseAlertRecipients } = require("./alertEmail");

const ALERT_KINDS = {
    "reuse-detected": "the daily refresh-token reuse check found reuse events in its lookback window",
    "missed-run": "the daily refresh-token reuse check found a previous-completed-run gap over 36 hours",
    "run-failed": "the daily refresh-token reuse check failed before completing",
};

async function sendRefreshReuseAlert(kind, summary = {}, { fetchImpl = globalThis.fetch, env = process.env, delayImpl } = {}) {
    const detail = ALERT_KINDS[kind];
    if (!detail) return { sent: false, reason: "unknown-kind" };
    const apiKey = env.RESEND_API_KEY;
    const from = env.EMAIL_FROM || DEFAULT_EMAIL_FROM;
    // CRITICAL: comma-separated primary,backup list (see alertEmail.js).
    const to = parseAlertRecipients(env.REFRESH_REUSE_ALERT_EMAIL);
    const counts = kind === "reuse-detected"
        ? ` Reuse events: ${summary.reuseCount || 0}; affected users: ${summary.affectedUsers || 0}; latest: ${summary.latestAt || "unknown"}.`
        : "";
    if (!apiKey || !from) {
        console.error(`[refresh-reuse] alert ${kind} (email not configured)`);
        await sendEscalation(kind, detail, { fetchImpl, env });
        return { sent: false, reason: "not-configured" };
    }
    const environment = escalationEnvironment(env);
    const result = await sendAlertEmail({
        prefix: "refresh-reuse",
        kind,
        apiKey,
        from,
        to,
        subject: `[Gnosis][${environment}][CRITICAL] Refresh-token reuse alert: ${kind}`,
        text: `Gnosis refresh-token reuse alert (${kind}): ${detail}.${counts} ` +
            `Severity: CRITICAL. Environment: ${environment}. ` +
            "Session families were already revoked when reuse was recorded. " +
            "Check the deployment schedule for this environment, the refresh_reuse_runs ledger, and the health endpoint. " +
            "Investigate via backend/scripts/security-alerts.js and docs/SecurityAlerts.md. " +
            "This message contains no user data.",
    }, { fetchImpl, delayImpl });
    await sendEscalation(kind, detail, { fetchImpl, env });
    return result;
}

module.exports = { sendRefreshReuseAlert, ALERT_KINDS };
