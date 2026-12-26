// Optional external escalation channel for operational alerts.
// Owner decision 2026-12-23: escalation is EMAIL-ONLY (no
// Pushover/ntfy/paid push); this webhook stays unset and inert,
// retained only as a dormant future option.
//
// Every existing alert sender (dataIntegrityAlerts,
// refreshReuseAlerts, retentionAlerts) delivers by Resend email to
// an operations mailbox; the external checkers alert the operator
// chat. Both depend on a human reading a mailbox/chat. This module
// adds ONE generic, provider-agnostic push channel: an HTTPS POST
// of a fixed, sanitized payload to an owner-configured webhook URL
// (ALERT_ESCALATION_WEBHOOK_URL) — any HTTPS endpoint the owner
// controls, if that decision is ever revisited. No new
// third-party account is created by this code; the owner chooses
// and provisions the destination, then sets the URL (and optional
// bearer token) in hosted config. Until then the channel is inert:
// one safe log line, exactly like an unconfigured alert email.
//
// Payload discipline mirrors the alert senders: fixed kind +
// fixed detail text supplied by the caller from its ALERT_KINDS
// table, environment label, timestamp. No user ids, no row data,
// no counts, no secrets, no request values ever leave the process
// through this channel. The URL itself is configuration and is
// never logged; the bearer token (ALERT_ESCALATION_WEBHOOK_TOKEN)
// is sent only as an Authorization header to that URL.
//
// SSRF guard: the URL is operator configuration, not user input,
// but it is still validated — https only, no embedded credentials,
// no fragment — so a mistyped or tampered value cannot turn alert
// delivery into a request to an internal/plaintext endpoint.
// Redirects are not followed (redirect: "manual"); a 3xx is a
// delivery failure, not a hop to somewhere unvalidated.
//
// Never throws: escalation must not change any monitored response,
// and a failed escalation is itself logged as one safe line
// (kind + reason only).

const ESCALATION_ENV_LABELS = new Set(["preview", "production", "development", "test"]);

function parseEscalationUrl(raw) {
    if (typeof raw !== "string" || raw.trim() === "") return null;
    let url;
    try {
        url = new URL(raw.trim());
    } catch {
        return null;
    }
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (url.hash) return null;
    return url;
}

function escalationEnvironment(env) {
    const label = typeof env.ALERT_ENVIRONMENT === "string"
        ? env.ALERT_ENVIRONMENT.trim().toLowerCase()
        : "";
    return ESCALATION_ENV_LABELS.has(label) ? label : "unknown";
}

// Send one escalation. `kind` is the caller's fixed alert kind
// (e.g. "checks-failed"); `detail` is the caller's fixed detail
// sentence for that kind. Both are code constants at every call
// site — never interpolate user/request data into either.
// Returns { sent, reason? }; never throws.
async function sendEscalation(kind, detail, { fetchImpl = globalThis.fetch, env = process.env, now = new Date() } = {}) {
    if (typeof kind !== "string" || kind === "" || typeof detail !== "string" || detail === "") {
        return { sent: false, reason: "unknown-kind" };
    }
    const url = parseEscalationUrl(env.ALERT_ESCALATION_WEBHOOK_URL);
    if (!url) {
        console.error(`[escalation] alert ${kind} (webhook not configured)`);
        return { sent: false, reason: "not-configured" };
    }
    const headers = { "Content-Type": "application/json" };
    const token = env.ALERT_ESCALATION_WEBHOOK_TOKEN;
    if (typeof token === "string" && token !== "") {
        headers.Authorization = `Bearer ${token}`;
    }
    try {
        const response = await fetchImpl(url.toString(), {
            method: "POST",
            headers,
            body: JSON.stringify({
                source: "gnosis",
                environment: escalationEnvironment(env),
                kind,
                detail,
                at: now.toISOString(),
            }),
            redirect: "manual",
            signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error("endpoint rejected");
        return { sent: true };
    } catch {
        console.error(`[escalation] alert ${kind} (webhook delivery failed)`);
        return { sent: false, reason: "delivery-failed" };
    }
}

module.exports = { sendEscalation, parseEscalationUrl, escalationEnvironment };
