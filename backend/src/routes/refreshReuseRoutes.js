// Daily refresh-token reuse monitor endpoint (Phase 7 Req 3).
//
// Invoked by Vercel Schedules (backend/vercel.json static schedule
// "refresh-reuse", daily 04:47 UTC, path target GET). The schedule
// ships NOT ACTIVATED: fail-closed by default, mirroring the
// data-integrity endpoint — the check runs ONLY when
// REFRESH_REUSE_CRON_ENABLED is exactly "true" AND CRON_SECRET is
// configured AND the request carries it as a Bearer token (Vercel
// Cron sends `Authorization: Bearer <CRON_SECRET>`). Merging this
// code activates nothing; activation (env vars, schedule enable) is
// a separate operator step (docs/SecurityAlerts.md).
//
// The check is a read-only aggregate over security_events
// (utils/securityAlerts.js summarizeRecentReuse): counts and the
// latest timestamp only — never user ids or token material, in the
// response, logs, or alert email. No migration or grants needed:
// the app role already holds SELECT on security_events.
//
// Lookback is 36 hours (daily job + 12h grace). Acknowledgement
// semantics match the operator script: the window IS the ack — a
// reuse event alerts on every run while it stays inside the
// lookback, so duplicate alerts for the same event are possible by
// design. Residual limitation: there is no run ledger or health
// endpoint in this PR, so two consecutive missed runs leave a blind
// gap no external checker can see; ledger parity with data
// integrity is a follow-up owner decision.
//
// Outcomes: clean window 200 with counts; any reuse 500 + alert;
// database failure 500 + safe log + run-failed alert (never a
// silent pass). Alert-send failure is logged inside the alert
// module and never masks the 500.
const crypto = require("crypto");
const express = require("express");
const pool = require("../db/db").appPool;
const { createRateLimitMiddleware } = require("../utils/rateLimit");
const { summarizeRecentReuse } = require("../utils/securityAlerts");
const { sendRefreshReuseAlert } = require("../utils/refreshReuseAlerts");

const LOOKBACK_MS = 36 * 60 * 60 * 1000;

const refreshReuseCronEnabled = () =>
    process.env.REFRESH_REUSE_CRON_ENABLED === "true";

function bearerMatches(req) {
    const secret = process.env.CRON_SECRET;
    if (!secret || secret.length < 32) return false;
    const header = req.get("authorization") || "";
    const expected = Buffer.from(`Bearer ${secret}`);
    const actual = Buffer.from(header);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function createRefreshReuseRouter({
    appPool = pool,
    summarize = summarizeRecentReuse,
    sendAlert = sendRefreshReuseAlert,
    rateLimit = createRateLimitMiddleware([
        { policy: "refresh_reuse_ip", fields: (req, ip) => [ip] },
    ], "refresh-reuse"),
} = {}) {
    const router = express.Router();

    // rateLimit is the DB-backed limiter (refresh_reuse_ip
    // 10/hour/IP); CodeQL does not model the custom middleware,
    // same as the data-integrity routes. The suppression directive
    // must stand alone on the line immediately before the route:
    // a trailing same-line codeql[...] comment does not suppress.
    // codeql[js/missing-rate-limiting]
    router.get("/refresh-reuse", rateLimit, async (req, res) => {
        if (!refreshReuseCronEnabled() || !bearerMatches(req)) {
            return res.status(403).json({ error: "Forbidden.", code: "FORBIDDEN" });
        }
        try {
            const summary = await summarize(appPool, {
                since: new Date(Date.now() - LOOKBACK_MS),
            });
            if (summary.reuseCount > 0) {
                console.error(
                    `[refresh-reuse] alert reuse-detected count=${summary.reuseCount} users=${summary.affectedUsers}`);
                await sendAlert("reuse-detected", summary);
                return res.status(500).json({ ok: false, ...summary });
            }
            return res.status(200).json({ ok: true, ...summary });
        } catch (error) {
            console.error(`[refresh-reuse] alert run-failed code=${error.code || "unknown"}`);
            await sendAlert("run-failed");
            return res.status(500).json({
                error: "Refresh-token reuse check failed.",
                code: "REFRESH_REUSE_FAILED",
            });
        }
    });

    return router;
}

module.exports = createRefreshReuseRouter();
module.exports.createRefreshReuseRouter = createRefreshReuseRouter;
module.exports.refreshReuseCronEnabled = refreshReuseCronEnabled;
module.exports.bearerMatches = bearerMatches;
module.exports.LOOKBACK_MS = LOOKBACK_MS;
