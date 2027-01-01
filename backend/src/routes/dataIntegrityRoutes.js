// Daily cross-database data-integrity check endpoint (Phase 5 PR 3).
//
// Invoked by Vercel Schedules (backend/vercel.json static schedule
// "data-integrity", daily 04:17 UTC, path target GET). The schedule
// ships NOT ACTIVATED: fail-closed by default, mirroring the
// retention endpoints — checks run ONLY when
// DATA_INTEGRITY_CRON_ENABLED is exactly "true" AND CRON_SECRET is
// configured AND the request carries it as a Bearer token (Vercel
// Cron sends `Authorization: Bearer <CRON_SECRET>`). Merging this
// code activates nothing in any environment; activation (migration
// + grants, env vars, schedule enable, health-checker wiring) is a
// separate operator step (docs/DataIntegrity.md).
//
// Credential separation: the run accepts ONLY CRON_SECRET (held by
// Vercel Schedules); the health check accepts ONLY
// DATA_INTEGRITY_HEALTH_SECRET (held by the external monitor). The
// monitor credential is read-only in effect — it cannot invoke a
// run — and the scheduler credential cannot use health.
//
// Checks are read-only and sanitized (services/dataIntegrity.js):
// counts, booleans, timestamps, and fixed check ids only — never
// row data, user ids, emails, or secrets, in the response or logs.
//
// Missed/failed-run detection, two layers:
// 1. This endpoint: failing/errored checks, a previous-success gap
//    over 36 hours (daily job + 12h grace), or any run failure
//    returns 500, logs one safe alert line, and emails a sanitized
//    alert (utils/dataIntegrityAlerts.js).
// 2. Dead-man's switch: GET /data-integrity/health reports 500 when
//    the latest recorded run is not ok or finished over 36 hours
//    ago (or no run exists), so an EXTERNAL checker polling it on
//    its own schedule alerts even if the scheduler never invokes
//    the run. Checker wiring is an operator step.
const crypto = require("crypto");
const express = require("express");
const pool = require("../db/db").appPool;
const { createRateLimitMiddleware } = require("../utils/rateLimit");
const { runDataIntegrityChecks } = require("../services/dataIntegrity");
const { sendDataIntegrityAlert } = require("../utils/dataIntegrityAlerts");

const MISSED_RUN_GAP_MS = 36 * 60 * 60 * 1000;

const dataIntegrityCronEnabled = () =>
    process.env.DATA_INTEGRITY_CRON_ENABLED === "true";

function bearerMatches(req, envName) {
    const secret = process.env[envName];
    if (!secret || secret.length < 32) return false;
    const header = req.get("authorization") || "";
    const expected = Buffer.from(`Bearer ${secret}`);
    const actual = Buffer.from(header);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

const runBearerMatches = req => bearerMatches(req, "CRON_SECRET");
const healthBearerMatches = req =>
    bearerMatches(req, "DATA_INTEGRITY_HEALTH_SECRET");

function createDataIntegrityRouter({
    appPool = pool,
    runChecks = runDataIntegrityChecks,
    sendAlert = sendDataIntegrityAlert,
    rateLimit = createRateLimitMiddleware([
        { policy: "data_integrity_ip", fields: (req, ip) => [ip] },
    ], "data-integrity"),
} = {}) {
    const router = express.Router();

    // rateLimit is the DB-backed limiter (data_integrity_ip
    // 10/hour/IP); CodeQL does not model the custom middleware, same
    // as the retention routes.
    router.get("/data-integrity", rateLimit, async (req, res) => { // codeql[js/missing-rate-limiting]
        if (!dataIntegrityCronEnabled() || !runBearerMatches(req)) {
            return res.status(403).json({ error: "Forbidden.", code: "FORBIDDEN" });
        }
        const startedAt = new Date();
        try {
            const result = await runChecks();
            const finishedAt = new Date();
            const recorded = await appPool.query(
                `SELECT previous_success_at FROM record_data_integrity_run(
                    $1, $2, $3, $4, $5, $6::jsonb)`,
                [startedAt, finishedAt, result.ok, result.checksTotal,
                    result.checksFailed, JSON.stringify(result.checks)]
            );
            const previous = recorded.rows[0] && recorded.rows[0].previous_success_at
                ? new Date(recorded.rows[0].previous_success_at)
                : null;
            const missedRun = previous !== null &&
                Date.now() - previous.getTime() > MISSED_RUN_GAP_MS;
            if (!result.ok) {
                console.error(
                    `[data-integrity] alert checks-failed failed=${result.checksFailed} total=${result.checksTotal}`);
                await sendAlert("checks-failed");
            }
            if (missedRun) {
                console.error("[data-integrity] alert missed-run gap exceeded 36h");
                await sendAlert("missed-run");
            }
            const status = result.ok && !missedRun ? 200 : 500;
            return res.status(status).json({
                ok: result.ok,
                checksTotal: result.checksTotal,
                checksFailed: result.checksFailed,
                missedRun,
                checks: result.checks,
            });
        } catch (error) {
            console.error(`[data-integrity] alert run-failed code=${error.code || "unknown"}`);
            await sendAlert("run-failed");
            return res.status(500).json({
                error: "Data-integrity run failed.",
                code: "DATA_INTEGRITY_FAILED",
            });
        }
    });

    // Dead-man's-switch health check for an external monitor. Same
    // fail-closed enable gate + rate limit as the run, but a
    // SEPARATE read-only credential (DATA_INTEGRITY_HEALTH_SECRET):
    // the monitor never holds CRON_SECRET and cannot invoke a run,
    // and CRON_SECRET is rejected here. 200 only when the latest
    // recorded run is ok and finished within 36 hours; 500
    // otherwise (never ran, latest failed, stale, or query
    // failure). Sanitized: timestamps/booleans only.
    router.get("/data-integrity/health", rateLimit, async (req, res) => { // codeql[js/missing-rate-limiting]
        if (!dataIntegrityCronEnabled() || !healthBearerMatches(req)) {
            return res.status(403).json({ error: "Forbidden.", code: "FORBIDDEN" });
        }
        try {
            const result = await appPool.query(
                `SELECT ok, finished_at,
                        (SELECT max(finished_at) FROM data_integrity_runs WHERE ok)
                            AS last_success_at
                 FROM data_integrity_runs
                 ORDER BY finished_at DESC LIMIT 1`
            );
            const row = result.rows[0] || null;
            const lastFinished = row ? new Date(row.finished_at) : null;
            const lastSuccess = row && row.last_success_at
                ? new Date(row.last_success_at)
                : null;
            const stale = lastFinished === null ||
                Date.now() - lastFinished.getTime() > MISSED_RUN_GAP_MS;
            const ok = row !== null && row.ok === true && !stale;
            return res.status(ok ? 200 : 500).json({
                ok,
                lastFinishedAt: lastFinished ? lastFinished.toISOString() : null,
                lastSuccessAt: lastSuccess ? lastSuccess.toISOString() : null,
                stale,
            });
        } catch (error) {
            console.error(`[data-integrity] alert health check failed code=${error.code || "unknown"}`);
            return res.status(500).json({ ok: false, code: "DATA_INTEGRITY_HEALTH_FAILED" });
        }
    });

    return router;
}

module.exports = createDataIntegrityRouter();
module.exports.createDataIntegrityRouter = createDataIntegrityRouter;
module.exports.dataIntegrityCronEnabled = dataIntegrityCronEnabled;
module.exports.runBearerMatches = runBearerMatches;
module.exports.healthBearerMatches = healthBearerMatches;
module.exports.MISSED_RUN_GAP_MS = MISSED_RUN_GAP_MS;
