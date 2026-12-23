// Operator session containment (Phase 7).
//
// POST /api/internal/operator/revoke-user-sessions lets an authorized
// operator revoke every live session of a target account — the
// containment step when the account holder is unavailable (compromised
// or locked out) and cannot use logout-all or a password change
// themselves. It needs none of the target's credentials.
//
// Authorization is layered and fail-closed:
//   1. authenticateToken: a valid, unrevoked operator session. For
//      ADMIN_EMAILS accounts the middleware also enforces enrolled,
//      session-verified MFA on every request.
//   2. The operator's account email must be on the ADMIN_EMAILS
//      allowlist (utils/adminAuth.js). Empty/unset allowlist means no
//      operators exist, so the endpoint refuses everyone — merging
//      this code activates nothing until the operator configures the
//      allowlist per scope.
//   3. The body must carry the exact confirmation string, so a stray
//      or replayed request shape cannot revoke by accident.
//
// Least privilege: the containment write is auth_sessions.revoked_at
// for the target's live sessions — the same column the app role
// already updates for logout-all. Durable attribution uses the
// existing security_events INSERT privilege; its actor/count columns
// arrive by migration, with no grant change. No account deletion,
// password reset, MFA change, or data read. The target is identified
// by integer user id only; no email lookup, so
// the endpoint is not an account-enumeration oracle for anyone who is
// not already an authorized operator.
//
// Safeguards: per-IP and per-operator rate limits (every attempt
// counts, authorized or not), self-targeting refused (an operator
// uses logout-all/password change for their own account; containment
// of a compromised operator account is another operator's job), and
// idempotency — a repeat call revokes zero further sessions and
// reports 0. Refresh tokens die with their session row: rotation and
// access both recheck revoked_at, so revocation is immediate.
//
// Audit: one `operator.sessions_revoked` security_events row against
// the TARGET account, with the operator id in actor_user_id and the
// revoked-session count in event_count — durable attribution, not
// log-only. One safe log line repeats those ids/count for immediate
// operator visibility; never emails, tokens, or request data. The
// audit insert is best-effort after the revocation commits (audit()
// never throws); the revocation itself is never rolled back by an
// audit failure.
const express = require("express");
const pool = require("../db/db");
const authenticateToken = require("../middleware/authMiddleware");
const { getAdminEmails } = require("../utils/adminAuth");
const { audit } = require("../utils/auditLog");
const { createRateLimitMiddleware } = require("../utils/rateLimit");
const sessions = require("../services/sessionService");

const CONFIRMATION = "REVOKE_ALL_SESSIONS";
const FORBIDDEN = { error: "Forbidden.", code: "FORBIDDEN" };

function validBody(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) return false;
    const keys = Object.keys(body);
    if (keys.length !== 2 || !keys.includes("userId") || !keys.includes("confirm")) return false;
    return Number.isInteger(body.userId) && body.userId > 0
        && body.confirm === CONFIRMATION;
}

function createOperatorContainmentRouter({
    db = pool,
    authenticate = authenticateToken,
    revokeAll = sessions.revokeAllUserSessions,
    auditEvent = audit,
    operatorEmails = getAdminEmails,
    rateLimit = createRateLimitMiddleware([
        { policy: "operator_containment_ip", fields: (req, ip) => [ip] },
        { policy: "operator_containment_user", fields: req => [String(req.user.userId)] },
    ], "operator-containment"),
} = {}) {
    const router = express.Router();

    // rateLimit is the DB-backed limiter (operator_containment_ip
    // 10/hour/IP + operator_containment_user 10/15min/operator);
    // CodeQL does not model the custom middleware, same as the
    // data-integrity routes.
    router.post("/operator/revoke-user-sessions", authenticate, rateLimit, async (req, res) => { // codeql[js/missing-rate-limiting]
        // Every attempt counts against the rate-limit reservations,
        // authorized or not; settle explicitly on every path.
        const settle = async () => {
            if (req.rateLimit && !req.rateLimit.isFinalized()) {
                await req.rateLimit.finalize("count");
            }
        };
        try {
            const operatorId = req.user.userId;
            const operator = await db.query(
                "SELECT email FROM users WHERE id = $1", [operatorId]);
            if (!operator.rows[0]
                || !operatorEmails().has(operator.rows[0].email.toLowerCase())) {
                await settle();
                return res.status(403).json(FORBIDDEN);
            }
            if (!validBody(req.body)) {
                await settle();
                return res.status(400).json({
                    error: "Invalid containment request.",
                    code: "VALIDATION_FAILED",
                });
            }
            const targetId = req.body.userId;
            if (targetId === operatorId) {
                await settle();
                return res.status(400).json({
                    error: "Operators cannot contain their own account.",
                    code: "SELF_CONTAINMENT_REFUSED",
                });
            }
            const target = await db.query(
                "SELECT id FROM users WHERE id = $1", [targetId]);
            if (!target.rows[0]) {
                await settle();
                return res.status(404).json({
                    error: "Account not found.",
                    code: "ACCOUNT_NOT_FOUND",
                });
            }
            const revokedSessions = await revokeAll(targetId);
            await auditEvent(db, "operator.sessions_revoked", targetId, {
                actorUserId: operatorId,
                eventCount: revokedSessions,
            });
            // Numeric formatting only: ids/count, no request data.
            console.info("[operator-containment] operator=%d target=%d revoked=%d",
                Number(operatorId), Number(targetId), Number(revokedSessions));
            await settle();
            return res.status(200).json({ ok: true, targetUserId: targetId, revokedSessions });
        } catch (error) {
            if (req.rateLimit && !req.rateLimit.isFinalized()) {
                await req.rateLimit.finalize("release");
            }
            const code = error && typeof error.code === "string" ? error.code : "none";
            console.error(`[operator-containment] failed code=${code}`);
            return res.status(500).json({
                error: "Session containment failed.",
                code: "OPERATOR_CONTAINMENT_FAILED",
            });
        }
    });

    return router;
}

module.exports = createOperatorContainmentRouter();
module.exports.createOperatorContainmentRouter = createOperatorContainmentRouter;
module.exports.CONFIRMATION = CONFIRMATION;
