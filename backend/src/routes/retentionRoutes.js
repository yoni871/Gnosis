// Daily security-event retention sweep endpoint (Phase 3 Step 5).
//
// Invoked by Vercel Schedules (backend/vercel.json static schedule
// "security-event-retention", daily 03:17 UTC, path target GET).
// Legacy Vercel Cron Jobs run on Production deployments only and
// cannot drive Preview; Schedules (public beta) run per environment:
// the Preview-branch schedule starts inactive and is enabled once by
// the operator, Production's stays inert behind the env gate below. Fail-closed by default, mirroring the
// registration gate: the sweep runs ONLY when
// SECURITY_EVENT_RETENTION_CRON_ENABLED is exactly "true" AND CRON_SECRET
// is configured AND the request carries it as a Bearer token (Vercel Cron
// sends `Authorization: Bearer <CRON_SECRET>`). Production therefore stays
// inert until an operator explicitly enables it there.
//
// Credential separation: the sweep accepts ONLY CRON_SECRET (held by
// Vercel Schedules); the health check accepts ONLY
// SECURITY_EVENT_RETENTION_HEALTH_SECRET (held by the external
// monitor). The monitor credential is read-only in effect — it cannot
// invoke the purge — and the scheduler credential cannot use health.
//
// The handler calls the owner-owned purge_security_events() function
// (EXECUTE-only for the runtime role; no DELETE grant, no caller-supplied
// predicate). Response and logs carry counts/timestamps only — never
// event contents, user ids, or secrets.
//
// Missed/failed-run detection, two layers:
// 1. This endpoint: a previous-success gap over 36 hours (daily job +
//    12h grace), a pre-existing 12-month breach, or any failure
//    returns 500, logs one safe alert line, and emails a sanitized
//    alert (utils/retentionAlerts.js).
// 2. Dead-man's switch: GET /security-event-retention/health reports
//    500 when no successful run finished within 36 hours (or overdue
//    rows exist), so an EXTERNAL checker polling it on its own
//    schedule alerts even if the scheduler never invokes the sweep.
//    Checker wiring is an operator step (docs/SecurityEvents.md).
const crypto = require("crypto");
const express = require("express");
const pool = require("../db/db").appPool;
const { createRateLimitMiddleware } = require("../utils/rateLimit");
const { sendRetentionAlert } = require("../utils/retentionAlerts");
const retentionRateLimit = createRateLimitMiddleware([
    { policy: "retention_ip", fields: (req, ip) => [ip] },
], "retention");

const router = express.Router();
const MISSED_RUN_GAP_MS = 36 * 60 * 60 * 1000;

const retentionCronEnabled = () =>
    process.env.SECURITY_EVENT_RETENTION_CRON_ENABLED === "true";

// Legal-evidence retention (Phase 3 Step 6) reuses the scheduler and
// credential separation above but has its OWN fail-closed enable
// gate, so it stays inert until the operator has applied the
// legal-evidence migration/grants in that environment and explicitly
// enables it. The sweep calls purge_legal_evidence() (EXECUTE-only;
// 4-year expiration, legal holds enforced inside the function).
const legalEvidenceCronEnabled = () =>
    process.env.LEGAL_EVIDENCE_RETENTION_CRON_ENABLED === "true";

function bearerMatches(req, envName) {
    const secret = process.env[envName];
    if (!secret || secret.length < 32) return false;
    const header = req.get("authorization") || "";
    const expected = Buffer.from(`Bearer ${secret}`);
    const actual = Buffer.from(header);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

const sweepBearerMatches = req => bearerMatches(req, "CRON_SECRET");
const healthBearerMatches = req =>
    bearerMatches(req, "SECURITY_EVENT_RETENTION_HEALTH_SECRET");

// retentionRateLimit is the DB-backed limiter (retention_ip 10/hour/IP);
// CodeQL does not model the custom middleware, same as login/MFA routes.
router.get("/security-event-retention", retentionRateLimit, async (req, res) => { // codeql[js/missing-rate-limiting]
    if (!retentionCronEnabled() || !sweepBearerMatches(req)) {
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
            await sendRetentionAlert("missed-run");
        }
        if (row.overdue_before) {
            console.error("[retention] alert 12-month maximum was exceeded before this sweep");
            await sendRetentionAlert("overdue");
        }
        const status = missedRun || row.overdue_before ? 500 : 200;
        return res.status(status).json({
            deleted: row.deleted_count,
            overdueBefore: row.overdue_before,
            missedRun,
        });
    } catch (error) {
        console.error(`[retention] alert sweep failed code=${error.code || "unknown"}`);
        await sendRetentionAlert("sweep-failed");
        return res.status(500).json({ error: "Retention sweep failed.", code: "RETENTION_FAILED" });
    }
});

// Dead-man's-switch health check for an external monitor. Same
// fail-closed enable gate + rate limit as the sweep, but a SEPARATE
// read-only credential (SECURITY_EVENT_RETENTION_HEALTH_SECRET): the
// monitor never holds CRON_SECRET and cannot invoke the purge, and
// CRON_SECRET is rejected here. 200 only when a sweep
// succeeded within 36 hours and no row exceeds the 12-month maximum;
// 500 otherwise (never ran, stale, overdue, or query failure), so a
// checker polling every few hours alerts on missed executions even
// when the scheduler never fires. Sanitized: timestamps/booleans only.
router.get("/security-event-retention/health", retentionRateLimit, async (req, res) => { // codeql[js/missing-rate-limiting]
    if (!retentionCronEnabled() || !healthBearerMatches(req)) {
        return res.status(403).json({ error: "Forbidden.", code: "FORBIDDEN" });
    }
    try {
        const result = await pool.query(
            `SELECT (SELECT max(finished_at) FROM security_event_retention_runs) AS last_success_at,
                    EXISTS (SELECT 1 FROM security_events
                            WHERE created_at < now() - interval '12 months') AS overdue`
        );
        const row = result.rows[0];
        const last = row.last_success_at ? new Date(row.last_success_at) : null;
        const stale = last === null || Date.now() - last.getTime() > MISSED_RUN_GAP_MS;
        const ok = !stale && !row.overdue;
        return res.status(ok ? 200 : 500).json({
            ok,
            lastSuccessAt: last ? last.toISOString() : null,
            stale,
            overdue: row.overdue,
        });
    } catch (error) {
        console.error(`[retention] alert health check failed code=${error.code || "unknown"}`);
        return res.status(500).json({ ok: false, code: "RETENTION_HEALTH_FAILED" });
    }
});

// Daily legal-evidence expiration sweep (Vercel Schedules
// "legal-evidence-retention", daily 03:47 UTC). Same credential
// separation as the security-event sweep: CRON_SECRET invokes the
// purge, the health secret cannot; counts/timestamps only in the
// response and logs.
router.get("/legal-evidence-retention", retentionRateLimit, async (req, res) => { // codeql[js/missing-rate-limiting]
    if (!legalEvidenceCronEnabled() || !sweepBearerMatches(req)) {
        return res.status(403).json({ error: "Forbidden.", code: "FORBIDDEN" });
    }
    try {
        const result = await pool.query(
            `SELECT acceptance_deleted_count, notice_deleted_count, consent_deleted_count,
                    overdue_before, overdue_after, previous_success_at
             FROM purge_legal_evidence()`
        );
        const row = result.rows[0];
        const previous = row.previous_success_at ? new Date(row.previous_success_at) : null;
        const missedRun = previous !== null && Date.now() - previous.getTime() > MISSED_RUN_GAP_MS;
        if (missedRun) {
            console.error("[legal-retention] alert missed-run gap exceeded 36h");
            await sendRetentionAlert("legal-missed-run");
        }
        if (row.overdue_before) {
            console.error("[legal-retention] alert unheld evidence over 30 days past 4-year retention existed before this sweep");
            await sendRetentionAlert("legal-overdue");
        }
        const status = missedRun || row.overdue_before ? 500 : 200;
        return res.status(status).json({
            acceptanceDeleted: row.acceptance_deleted_count,
            noticeDeleted: row.notice_deleted_count,
            consentDeleted: row.consent_deleted_count,
            overdueBefore: row.overdue_before,
            overdueAfter: row.overdue_after,
            missedRun,
        });
    } catch (error) {
        console.error(`[legal-retention] alert sweep failed code=${error.code || "unknown"}`);
        await sendRetentionAlert("legal-sweep-failed");
        return res.status(500).json({ error: "Legal-evidence retention sweep failed.", code: "RETENTION_FAILED" });
    }
});

// Dead-man's-switch health for the legal-evidence sweep: read-only
// health credential, 200 only when a sweep succeeded within 36 hours
// and the latest sweep left no unheld evidence over 30 days past its
// 4-year retention (overdue_after, computed by the purge after its
// deletions — NOT overdue_before, which would keep health at 500 for
// up to a day after a successful cleanup sweep).
router.get("/legal-evidence-retention/health", retentionRateLimit, async (req, res) => { // codeql[js/missing-rate-limiting]
    if (!legalEvidenceCronEnabled() || !healthBearerMatches(req)) {
        return res.status(403).json({ error: "Forbidden.", code: "FORBIDDEN" });
    }
    try {
        const result = await pool.query(
            `SELECT (SELECT max(finished_at) FROM legal_evidence_retention_runs) AS last_success_at,
                    COALESCE((SELECT overdue_after FROM legal_evidence_retention_runs
                              ORDER BY finished_at DESC LIMIT 1), false) AS overdue`
        );
        const row = result.rows[0];
        const last = row.last_success_at ? new Date(row.last_success_at) : null;
        const stale = last === null || Date.now() - last.getTime() > MISSED_RUN_GAP_MS;
        const ok = !stale && !row.overdue;
        return res.status(ok ? 200 : 500).json({
            ok,
            lastSuccessAt: last ? last.toISOString() : null,
            stale,
            overdue: row.overdue,
        });
    } catch (error) {
        console.error(`[legal-retention] alert health check failed code=${error.code || "unknown"}`);
        return res.status(500).json({ ok: false, code: "RETENTION_HEALTH_FAILED" });
    }
});

module.exports = router;
module.exports.retentionCronEnabled = retentionCronEnabled;
module.exports.legalEvidenceCronEnabled = legalEvidenceCronEnabled;
module.exports.sweepBearerMatches = sweepBearerMatches;
module.exports.healthBearerMatches = healthBearerMatches;
module.exports.MISSED_RUN_GAP_MS = MISSED_RUN_GAP_MS;
