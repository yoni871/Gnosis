// Resend delivery for issue #9, behind an injectable client.
//
// The production path always talks to https://api.resend.com. Tests
// inject a fetch implementation (unit tests) or a loopback stub through
// the environment override (application tests). RESEND_API_BASE_URL is
// never an unrestricted production setting: the override is honored
// only when GNOSIS_TEST_ISOLATION=1, and production ignores it even if
// it is set.
//
// The client never logs: no token, no link, no address, no key, and no
// provider body ever reaches a log line. Callers log route, kind, and
// status only, per issue #5.

const { validateEmailConfig, RESEND_API_BASE_URL_DEFAULT } = require("../config/emailConfig");
const { buildVerificationLink } = require("./verification");
const { buildPasswordResetLink } = require("./passwordReset");
const { renderGnosisEmail } = require("./emailTemplate");

const RESEND_TIMEOUT_MS = 5000;

// Pure resolution, unit-testable without a network call. Injected base
// URLs (tests) win; otherwise the environment override applies only
// under test isolation; otherwise the Resend API is used.
function resolveResendBaseUrl({ injectedBaseUrl, env = process.env } = {}) {
    if (typeof injectedBaseUrl === "string" && injectedBaseUrl.length > 0) {
        return injectedBaseUrl;
    }
    if (env.GNOSIS_TEST_ISOLATION === "1"
        && typeof env.RESEND_API_BASE_URL === "string"
        && env.RESEND_API_BASE_URL.length > 0) {
        return env.RESEND_API_BASE_URL;
    }
    return RESEND_API_BASE_URL_DEFAULT;
}

function createResendClient({ fetchImpl = globalThis.fetch, baseUrl: injectedBaseUrl, env = process.env } = {}) {
    const baseUrl = resolveResendBaseUrl({ injectedBaseUrl, env });
    return {
        baseUrl,
        // Sends one verification email. Throws on bad configuration, on
        // a non-2xx provider response (with .status attached), and on a
        // timeout. Callers treat every throw as a provider failure: the
        // account is preserved unverified and the user can resend.
        async sendVerificationEmail({ to, token }) {
            const result = validateEmailConfig(env);
            if (result.errors) {
                throw new Error("Email configuration is invalid.");
            }
            const { config } = result;
            if (env.EMAIL_DELIVERY === 'disabled') {
                throw new Error('Email delivery is disabled for local reader testing.');
            }
            const verificationLink = buildVerificationLink(config.frontendUrl, token);
            if (env.EMAIL_DELIVERY === 'mailpit') {
                // Fixed loopback destination, no credentials, no relay and no token logging.
                // Validation above forbids this mode outside explicit local development.
                const response = await fetchImpl('http://127.0.0.1:8025/api/v1/send', {
                    method:'POST', headers:{'Content-Type':'application/json'},
                    body:JSON.stringify({From:{Email:'gnosis@example.invalid',Name:'Gnosis Local'},
                        To:[{Email:to}],Subject:'Verify your Gnosis account',
                        Text:`Confirm your local Gnosis account: ${verificationLink}`}),
                    signal:AbortSignal.timeout(RESEND_TIMEOUT_MS),
                });
                if(!response.ok) throw new Error('Local mailbox delivery failed.');
                return {};
            }
            const { html, text } = renderGnosisEmail({
                preheader: "Confirm your email address to finish creating your Gnosis account.",
                heading: "Verify your email address",
                intro: "Welcome to Gnosis. Confirm your email address to finish creating your account.",
                actionUrl: verificationLink,
                actionLabel: "Verify your email",
                expiration: "This link expires in 24 hours and works only once.",
                securityNote: "If you didn't create a Gnosis account, you can safely ignore this email — no account will be created.",
            });
            const response = await fetchImpl(`${baseUrl}/emails`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${config.resendApiKey}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    from: config.emailFrom,
                    to,
                    subject: "Verify your Gnosis account",
                    html,
                    text,
                }),
                signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
            });
            if (!response.ok) {
                const error = new Error("Resend request failed.");
                error.status = response.status;
                throw error;
            }
            return response.json().catch(() => ({}));
        },
        // Issue #10: sends one password-reset email. Same contract as
        // the verification email above: throws on bad configuration, on
        // a non-2xx provider response (with .status attached), and on a
        // timeout. Callers treat every throw as a provider failure: the
        // account is preserved and the issued token stays usable for a
        // later send, so the user can request a fresh link.
        async sendPasswordResetEmail({ to, token }) {
            const result = validateEmailConfig(env);
            if (result.errors) {
                throw new Error("Email configuration is invalid.");
            }
            const { config } = result;
            const resetLink = buildPasswordResetLink(config.frontendUrl, token);
            const { html, text } = renderGnosisEmail({
                preheader: "Reset your Gnosis password.",
                heading: "Reset your password",
                intro: "You asked to reset your Gnosis password. Use the button below to choose a new one.",
                actionUrl: resetLink,
                actionLabel: "Reset your password",
                expiration: "This link expires after 1 hour and works only once.",
                securityNote: "If you didn't ask for a password reset, you can safely ignore this email — your password won't change. Never share this link with anyone; Gnosis will never ask for your password by email.",
            });
            const response = await fetchImpl(`${baseUrl}/emails`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${config.resendApiKey}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    from: config.emailFrom,
                    to,
                    subject: "Reset your Gnosis password",
                    html,
                    text,
                }),
                signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
            });
            if (!response.ok) {
                const error = new Error("Resend request failed.");
                error.status = response.status;
                throw error;
            }
            return response.json().catch(() => ({}));
        },
        // Phase 9 new-device step-up: sends the 6-digit sign-in code.
        // Same contract as the reset sender: throws on bad
        // configuration, non-2xx, and timeout. Unlike the
        // best-effort notifications, the caller treats a throw as
        // fatal to the login attempt (no session, challenge
        // cancelled) — a code that never arrived must not leave a
        // guessable challenge behind. The code is the only secret in
        // the message and is never logged.
        async sendStepUpCodeEmail({ to, code }) {
            const result = validateEmailConfig(env);
            if (result.errors) {
                throw new Error("Email configuration is invalid.");
            }
            const { config } = result;
            const { html, text } = renderGnosisEmail({
                preheader: "Your Gnosis sign-in code.",
                heading: "Confirm this sign-in",
                intro: `We noticed a sign-in to your Gnosis account from a device we haven't seen before. Enter this code to finish signing in: ${code}`,
                expiration: "This code expires in 10 minutes and works only once.",
                securityNote: "If you didn't try to sign in, someone may know your password. Change your password right away and consider turning on two-factor authentication. Never share this code with anyone; Gnosis will never ask for it by email or phone.",
            });
            const response = await fetchImpl(`${baseUrl}/emails`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${config.resendApiKey}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    from: config.emailFrom,
                    to,
                    subject: "Your Gnosis sign-in code",
                    html,
                    text,
                }),
                signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
            });
            if (!response.ok) {
                const error = new Error("Resend request failed.");
                error.status = response.status;
                throw error;
            }
            return response.json().catch(() => ({}));
        },
        // Account-security notifications (roadmap PR3): posts one
        // already-built message — subject, html, text — with the same
        // contract as the two senders above: throws on bad
        // configuration, on a non-2xx provider response (with .status
        // attached), and on a timeout. It deliberately mirrors
        // sendPasswordResetEmail (no mailpit/disabled special-casing):
        // the notification callers are best-effort, so a failed send
        // is one safe log line and never changes an auth response.
        async sendEmail({ to, subject, html, text, idempotencyKey }) {
            const result = validateEmailConfig(env);
            if (result.errors) {
                throw new Error("Email configuration is invalid.");
            }
            const { config } = result;
            const response = await fetchImpl(`${baseUrl}/emails`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${config.resendApiKey}`,
                    "Content-Type": "application/json",
                    ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
                },
                body: JSON.stringify({
                    from: config.emailFrom,
                    to,
                    subject,
                    html,
                    text,
                }),
                signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
            });
            if (!response.ok) {
                const error = new Error("Resend request failed.");
                error.status = response.status;
                throw error;
            }
            return response.json().catch(() => ({}));
        },
    };
}

module.exports = {
    createResendClient,
    resolveResendBaseUrl,
    RESEND_API_BASE_URL_DEFAULT,
    RESEND_TIMEOUT_MS,
};
