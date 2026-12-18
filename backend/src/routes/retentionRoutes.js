// Daily security-event retention sweep endpoint (Phase 3 Step 5).
//
// Invoked by Vercel Cron (backend/vercel.json, daily 03:17 UTC) in the
// Preview deployment only. Fail-closed by default, mirroring the
// registration gate: the sweep runs ONLY when
// SECURITY_EVENT_RETENTION_CRON_ENABLED is exactly "true" AND CRON_SECRET
// is configured AND the request carries it as a Bearer token (Vercel Cron
// sends `Authorization: Bearer <CRON_SECRET>`). Production therefore stays
// inert until an operator explicitly enables it there.
//
// The handler calls the owner-owned purge_security_events() function
// (EXECUTE-only for the runtime role; no DELETE grant, no caller-supplied
// predicate). Response and logs carry counts/timestamps only — never
// event contents, user ids, or secrets.
//
// Missed/failed-run detection: the function records every successful run
// and returns the previous run's finish time. A gap over 36 hours (daily
// job + 12h grace), a pre-existing 12-month breach, or any failure makes
// this endpoint return 500 and log one safe alert line, so the cron
// platform marks the run failed. An external alert destination watching
// cron failures / these log lines is an operator configuration step
// (docs/SecurityEvents.md runbook); this endpoint cannot detect that it
// was never invoked.
const crypto = require("crypto");
const express = require("express");
const pool = require("../db/db").appPool;
const { createRateLimitMiddleware } = require("../utils/rateLimit");
const retentionRateLimit = createRateLimitMiddleware([
    { policy: "retention_ip", fields: (req, ip) => [ip] },
], "retention");

const router = express.Router();
const MISSED_RUN_GAP_MS = 36 * 60 * 60 * 1000;

const retentionCronEnabled = () =>
    process.env.SECURITY_EVENT_RETENTION_CRON_ENABLED === "true";

function bearerMatches(req) {
    const secret = process.env.CRON_SECRET;
    if (!secret || secret.length < 32) return false;
    const header = req.get("authorization") || "";
    const expected = Buffer.from(`Bearer ${secret}`);
    const actual = Buffer.from(header);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// retentionRateLimit is the DB-backed limiter (retention_ip 10/hour/IP);
// CodeQL does not model the custom middleware, same as login/MFA routes.
router.get("/security-event-retention", retentionRateLimit, async (req, res) => { // codeql[js/missing-rate-limiting]
    if (!retentionCronEnabled() || !bearerMatches(req)) {
        return res.status(403).json({ error: "Forbidden.", code: "FORBIDDEN" });
    }
    try {
        const result = await pool.query(
            "SELECT deleted_count, overdue_before, previous_success_at FROM purge_security_events()"
        );
        const row = result.rows[0];
        const previous = row.previous_success_at ? new Date(row.previous_success_at) : null;
        const missedRun = previous !== null && Date.now() - previous.getTime() > MISSED_RUN_GAP_MS;
        if (missedRun) {
            console.error("[retention] alert missed-run gap exceeded 36h");
        }
        if (row.overdue_before) {
            console.error("[retention] alert 12-month maximum was exceeded before this sweep");
        }
        const status = missedRun || row.overdue_before ? 500 : 200;
        return res.status(status).json({
            deleted: row.deleted_count,
            overdueBefore: row.overdue_before,
            missedRun,
        });
    } catch (error) {
        console.error(`[retention] alert sweep failed code=${error.code || "unknown"}`);
        return res.status(500).json({ error: "Retention sweep failed.", code: "RETENTION_FAILED" });
    }
});

module.exports = router;
module.exports.retentionCronEnabled = retentionCronEnabled;
module.exports.bearerMatches = bearerMatches;
module.exports.MISSED_RUN_GAP_MS = MISSED_RUN_GAP_MS;
