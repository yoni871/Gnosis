// Shared Resend delivery for operational alert emails
// (email-only escalation decision, 2026-12-23).
//
// Bounded retry: at most 2 attempts, retrying only transient
// failures (network throw, HTTP 429, HTTP 5xx) — never other 4xx,
// which a retry cannot fix. On provider acceptance the Resend
// message id is sanitized, logged on one safe line, and returned,
// so delivery is traceable in logs without an outbox table
// (explicitly disproportionate given the ledger + health-checker
// legs). Never throws; returns
// { sent, reason?, messageId?, attempts }.

const MAX_ATTEMPTS = 2;
const RETRY_DELAY_MS = 250;
const MAX_RECIPIENTS = 5;
const DEFAULT_ALERT_RECIPIENT = "studygnosis.general@gmail.com";
// Deliberately conservative address shape: operator configuration,
// not user input. Anything else is dropped rather than handed to
// the provider as one invalid "address" (the pre-list behaviour
// when a comma-separated value was set).
const EMAIL_SHAPE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

// Recipient routing (owner decision 2026-12-25): each sender's
// *_ALERT_EMAIL accepts a comma-separated list so CRITICAL alerts
// (refresh-reuse, data-integrity) reach BOTH the primary and the
// backup security inbox in one send. Backward compatible: a single
// address behaves exactly as before, and an unset/blank value (or
// one with no valid address) falls back to the operations mailbox
// so a config typo degrades to the old single-recipient behaviour
// instead of losing the alert. Duplicates are removed
// case-insensitively; the list is capped.
function parseAlertRecipients(raw, fallback = DEFAULT_ALERT_RECIPIENT) {
    const seen = new Set();
    const recipients = [];
    for (const part of String(raw ?? "").split(",")) {
        const address = part.trim();
        if (!EMAIL_SHAPE.test(address)) continue;
        const key = address.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        recipients.push(address);
        if (recipients.length === MAX_RECIPIENTS) break;
    }
    return recipients.length > 0 ? recipients : [fallback];
}

function sanitizeMessageId(raw) {
    return typeof raw === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(raw) ? raw : null;
}

async function readMessageId(response) {
    try {
        if (typeof response.json !== "function") return null;
        const body = await response.json();
        return sanitizeMessageId(body && body.id);
    } catch {
        return null;
    }
}

async function sendAlertEmail({ prefix, kind, apiKey, from, to, subject, text },
    { fetchImpl = globalThis.fetch, delayImpl } = {}) {
    const wait = delayImpl || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        let retryable = false;
        try {
            const response = await fetchImpl("https://api.resend.com/emails", {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({ from, to: Array.isArray(to) ? to : [to], subject, text }),
                signal: AbortSignal.timeout(5000),
            });
            if (response.ok) {
                const messageId = await readMessageId(response);
                console.log(`[${prefix}] alert ${kind} email accepted ` +
                    `id=${messageId || "unknown"} attempts=${attempt}`);
                const result = { sent: true, attempts: attempt };
                if (messageId) result.messageId = messageId;
                return result;
            }
            retryable = response.status === 429 || response.status >= 500;
        } catch {
            retryable = true;
        }
        if (!retryable || attempt === MAX_ATTEMPTS) {
            console.error(`[${prefix}] alert ${kind} (email delivery failed attempts=${attempt})`);
            return { sent: false, reason: "delivery-failed", attempts: attempt };
        }
        await wait(RETRY_DELAY_MS);
    }
    // Unreachable: the loop always returns by MAX_ATTEMPTS.
    return { sent: false, reason: "delivery-failed", attempts: MAX_ATTEMPTS };
}

module.exports = { sendAlertEmail, sanitizeMessageId, parseAlertRecipients, MAX_ATTEMPTS, DEFAULT_ALERT_RECIPIENT };
