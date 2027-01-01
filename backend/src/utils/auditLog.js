// Audit logging baseline for roadmap T1.16 (audit §4).
//
// One append-only table, `security_events`, records that a security
// event happened — kind, subject user, timestamp, and, for an action
// performed by another account, the actor user id and an optional
// aggregate count. It never stores passwords, tokens, hashes, email
// addresses, IP addresses, or request data. The helper is the only
// writer in application code; the kind allowlist below is the
// contract other PRs build on, so keep the strings stable and extend
// them only with a new kind entry plus its
// owner PR (see docs/SecurityEvents.md).
//
// Failure discipline follows backend/src/utils/authErrors.js: logs
// carry route + kind + database code only, never messages, stacks, or
// submitted values. An audit insert must never break the auth flow
// it records, so a database failure is logged once (safe line) and
// swallowed — the caller keeps its original response.

const AUDIT_EVENT_KINDS = Object.freeze([
    // Wired by this PR (T1.16).
    "login.success",
    "login.failure",
    "password_reset.completed",
    "refresh_token.reused",
    "logout.all",
    // Wired by this PR (T2.6): first login from an unseen device key.
    "login.new_device",
    // Wired Phase 7 Req 1-2: single-session revoke, authenticated change.
    "session.revoked",
    "password.changed",
    // Wired Phase 7 operator containment: an authorized operator
    // revoked every live session of the target account. The row is
    // recorded against the target, with the operator in
    // actor_user_id and the revoked-session count in event_count.
    "operator.sessions_revoked",
    // Wired Phase 7 Req 1-2: TOTP enrol/verify/fail/remove, recovery codes.
    "mfa.enrolled",
    "mfa.verified",
    "mfa.verification_failed",
    "mfa.removed",
    "mfa.enrollment_required",
    "recovery_code.used",
    "recovery_codes.regenerated",
    // PR5 (auth hardening): account deletion request/completion.
    "account_deletion.requested",
    "account_deletion.completed",
    // PR10 (auth hardening): passkeys.
    "passkey.registered",
    "passkey.login",
    "passkey.removed",
    // PR3 (auth hardening): breached-password rejection, boot secret check.
    "breached_password.rejected",
    "secret_strength.boot_failed",
    // Phase 9 suspicious-login step-up: email-code challenge issued /
    // verified / failed for a password login from an unseen device.
    "login.step_up_required",
    "login.step_up_verified",
    "login.step_up_failed",
]);

const AUDIT_KINDS = new Set(AUDIT_EVENT_KINDS);

function isValidAuditKind(kind) {
    return typeof kind === "string" && AUDIT_KINDS.has(kind);
}

// Record one security event. `db` is a pg Pool or Client (uses
// db.query); `kind` must be in AUDIT_EVENT_KINDS or this throws;
// `userId` is the subject account's integer user id, or null when no
// account is known (for example a login failure for an unknown
// email). For an action performed by another account, `details` may
// carry that account's positive integer `actorUserId` and a
// non-negative integer aggregate `eventCount`; both default to null.
// Resolves once the row is written. NEVER throws on a database
// failure: the failure is logged as one safe line (kind + code only)
// and the caller continues with its original response.
async function audit(db, kind, userId, details = {}) {
    if (!isValidAuditKind(kind)) {
        throw new Error("Unknown audit event kind.");
    }
    if (userId !== null && !Number.isInteger(userId)) {
        throw new TypeError("Audit userId must be an integer or null.");
    }
    if (!details || typeof details !== "object" || Array.isArray(details)) {
        throw new TypeError("Audit details must be an object.");
    }
    const actorUserId = details.actorUserId ?? null;
    const eventCount = details.eventCount ?? null;
    if (actorUserId !== null
        && (!Number.isInteger(actorUserId) || actorUserId <= 0)) {
        throw new TypeError("Audit actorUserId must be a positive integer or null.");
    }
    if (eventCount !== null
        && (!Number.isInteger(eventCount) || eventCount < 0)) {
        throw new TypeError("Audit eventCount must be a non-negative integer or null.");
    }

    const insertSubjectOnly = () => db.query(
        "INSERT INTO security_events(kind, user_id) VALUES ($1, $2)",
        [kind, userId]
    );
    try {
        if (actorUserId === null && eventCount === null) {
            await insertSubjectOnly();
        } else {
            await db.query(
                `INSERT INTO security_events(kind, user_id, actor_user_id, event_count)
                 VALUES ($1, $2, $3, $4)`,
                [kind, userId, actorUserId, eventCount]
            );
        }
    } catch (error) {
        // Deployment compatibility: code can reach Preview before the
        // attribution migration is applied there. Preserve the prior
        // subject-only audit row (and the route's safe log line) rather
        // than losing the event entirely; once the columns exist, the
        // attributed insert above is the durable record.
        if (error && error.code === "42703"
            && (actorUserId !== null || eventCount !== null)) {
            try {
                await insertSubjectOnly();
                console.error(`[audit] attribution unavailable kind=${kind} code=42703`);
                return;
            } catch (fallbackError) {
                error = fallbackError;
            }
        }
        const code = error && typeof error.code === "string" ? error.code : "none";
        console.error(`[audit] insert failed kind=${kind} code=${code}`);
    }
}

module.exports = { audit, AUDIT_EVENT_KINDS, isValidAuditKind };
