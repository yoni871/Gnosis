// Daily refresh-token reuse monitor endpoint (Phase 7 Req 3) with
// run-ledger / health parity with data integrity (Phase 7 monitoring
// reliability).
//
// Invoked by Vercel Schedules (backend/vercel.json static schedule
// "refresh-reuse", daily 04:47 UTC, path target GET). The schedule
// ships NOT ACTIVATED: fail-closed by default, mirroring the
// data-integrity endpoint — the check runs ONLY when
// REFRESH_REUSE_CRON_ENABLED is exactly "true" AND CRON_SECRET is
// configured AND the request carries it as a Bearer token (Vercel
// Cron sends `Authorization: Bearer <CRON_SECRET>`). Merging this
// code activates nothing; activation (migration + grants, env vars,
// schedule enable, health-checker wiring) is a separate operator
// step (docs/SecurityAlerts.md).
//
// Credential separation, mirroring data integrity: the run accepts
// ONLY CRON_SECRET (held by Vercel Schedules); the health check
// accepts ONLY REFRESH_REUSE_HEALTH_SECRET (held by the external
// monitor). The monitor credential is read-only in effect — it
// cannot invoke a run — and the scheduler credential cannot use
// health.
//
// The check is a read-only aggregate over security_events
// (utils/securityAlerts.js summarizeRecentReuse): counts and the
// latest timestamp only — never user ids or token material, in the
// response, logs, ledger, or alert email.
//
// Lookback is 36 hours (daily job + 12h grace). Acknowledgement
// semantics match the operator script: the window IS the ack — a
// reuse event alerts on every run while it stays inside the
// lookback, so duplicate alerts for the same event are possible by
// design.
//
// Missed/failed-run detection, two layers (data-integrity parity):
// 1. This endpoint records every attempted run in the
//    refresh_reuse_runs ledger via record_refresh_reuse_run(...)
//    (migration 20261225000000): outcome clean/reuse/failed plus
//    aggregate counts and timestamps. A previous-completed-run gap
//    over 36 hours (a completed run is clean or reuse — the check
//    itself succeeded; only clean is ok), any reuse, or any run
//    failure returns 500, logs one safe alert line, and emails a
//    sanitized alert (utils/refreshReuseAlerts.js). A ledger-write
//    failure is itself a run failure (500 + run-failed alert),
//    never a silent clean pass; a failed check still attempts to
//    record its 'failed' outcome, and if even that write fails the
//    run-failed alert and 500 still fire.
// 2. Dead-man's switch: GET /refresh-reuse/health reports 500 when
//    the latest recorded run is not clean, when no completed run
//    finished within 36 hours (stale), or when no run exists, so an
//    EXTERNAL checker polling it on its own schedule alerts even if
//    the scheduler never invokes the run, the gate/secret is
//    misconfigured (403 is non-200 to the checker), or an alert
//    email was lost. Checker wiring is an operator step.
//
// Alert-send failure never masks a failure: every alert kind is
// paired with a 500 response, the alert module logs delivery
// failure as one safe line, and a throwing alert sender is caught
// and logged here. There is no silent path.
const crypto = require("crypto");
const express = require("express");
const pool = require("../db/db").appPool;
const { createRateLimitMiddleware } = require("../utils/rateLimit");
const { summarizeRecentReuse } = require("../utils/securityAlerts");
const { sendRefreshReuseAlert } = require("../utils/refreshReuseAlerts");

const LOOKBACK_MS = 36 * 60 * 60 * 1000;
const MISSED_RUN_GAP_MS = 36 * 60 * 60 * 1000;

const refreshReuseCronEnabled = () =>
    process.env.REFRESH_REUSE_CRON_ENABLED === "true";

function bearerMatches(req, envName = "CRON_SECRET") {
    const secret = process.env[envName];
    if (!secret || secret.length < 32) return false;
    const header = req.get("authorization") || "";
    const expected = Buffer.from(`Bearer ${secret}`);
    const actual = Buffer.from(header);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

const runBearerMatches = req => bearerMatches(req, "CRON_SECRET");
const healthBearerMatches = req =>
    bearerMatches(req, "REFRESH_REUSE_HEALTH_SECRET");

function createRefreshReuseRouter({
    appPool = pool,
    summarize = summarizeRecentReuse,
    sendAlert = sendRefreshReuseAlert,
    rateLimit = createRateLimitMiddleware([
        { policy: "refresh_reuse_ip", fields: (req, ip) => [ip] },
    ], "refresh-reuse"),
} = {}) {
    const router = express.Router();

    // Alert delivery must never throw into the route or mask the
    // 500 it accompanies: log one safe line and report not-sent.
    async function safeSendAlert(kind, summary) {
        try {
            return await sendAlert(kind, summary);
        } catch (error) {
            console.error(
                `[refresh-reuse] alert ${kind} (alert sender failed) code=${error.code || "unknown"}`);
            return { sent: false, reason: "sender-failed" };
        }
    }

    async function recordRun(startedAt, finishedAt, outcome, summary) {
        const recorded = await appPool.query(
            `SELECT previous_success_at FROM record_refresh_reuse_run(
                $1, $2, $3, $4, $5, $6)`,
            [startedAt, finishedAt, outcome,
                summary ? summary.reuseCount : null,
                summary ? summary.affectedUsers : null,
                summary ? summary.latestAt : null]
        );
        const previous = recorded.rows[0] && recorded.rows[0].previous_success_at
            ? new Date(recorded.rows[0].previous_success_at)
            : null;
        return previous;
    }

    // rateLimit is the DB-backed limiter (refresh_reuse_ip
    // 10/hour/IP); CodeQL does not model the custom middleware,
    // same as the data-integrity routes.
    router.get("/refresh-reuse", rateLimit, async (req, res) => {
        if (!refreshReuseCronEnabled() || !runBearerMatches(req)) {
            return res.status(403).json({ error: "Forbidden.", code: "FORBIDDEN" });
        }
        const startedAt = new Date();
        let summary;
        try {
            summary = await summarize(appPool, {
                since: new Date(Date.now() - LOOKBACK_MS),
            });
        } catch (error) {
            console.error(`[refresh-reuse] alert run-failed code=${error.code || "unknown"}`);
            // Best-effort ledger row for the failed attempt: if the
            // database is down this write fails too, which is logged
            // (never silent) and does not stop the alert or the 500.
            try {
                await recordRun(startedAt, new Date(), "failed", null);
            } catch (recordError) {
                console.error(
                    `[refresh-reuse] alert run-failed ledger write failed code=${recordError.code || "unknown"}`);
            }
            await safeSendAlert("run-failed");
            return res.status(500).json({
                error: "Refresh-token reuse check failed.",
                code: "REFRESH_REUSE_FAILED",
            });
        }
        const outcome = summary.reuseCount > 0 ? "reuse" : "clean";
        let previous;
        try {
            previous = await recordRun(startedAt, new Date(), outcome, summary);
        } catch (error) {
            // The check completed but could not be recorded: health
            // would go stale and the run must not pass silently.
            console.error(
                `[refresh-reuse] alert run-failed ledger write failed code=${error.code || "unknown"}`);
            await safeSendAlert("run-failed");
            return res.status(500).json({
                error: "Refresh-token reuse check failed.",
                code: "REFRESH_REUSE_FAILED",
            });
        }
        // First completed run ever (previous null) is not a missed
        // run: before activation the health endpoint is the detector
        // (never-ran / gate-closed both read non-200 to the checker).
        const missedRun = previous !== null &&
            Date.now() - previous.getTime() > MISSED_RUN_GAP_MS;
        if (outcome === "reuse") {
            console.error(
                `[refresh-reuse] alert reuse-detected count=${summary.reuseCount} users=${summary.affectedUsers}`);
            await safeSendAlert("reuse-detected", summary);
        }
        if (missedRun) {
            console.error("[refresh-reuse] alert missed-run gap exceeded 36h");
            await safeSendAlert("missed-run");
        }
        const ok = outcome === "clean" && !missedRun;
        return res.status(ok ? 200 : 500).json({
            ok, outcome, missedRun, ...summary,
        });
    });

    // Dead-man's-switch health check for an external monitor. Same
    // fail-closed enable gate + rate limit as the run, but a
    // SEPARATE read-only credential (REFRESH_REUSE_HEALTH_SECRET):
    // the monitor never holds CRON_SECRET and cannot invoke a run,
    // and CRON_SECRET is rejected here. 200 only when the latest
    // recorded run is clean and a completed run finished within
    // 36 hours; 500 otherwise (never ran, latest reuse/failed,
    // stale, or query failure). Sanitized: outcome/timestamps/
    // booleans only — no counts, user ids, or token material.
    router.get("/refresh-reuse/health", rateLimit, async (req, res) => {
        if (!refreshReuseCronEnabled() || !healthBearerMatches(req)) {
            return res.status(403).json({ error: "Forbidden.", code: "FORBIDDEN" });
        }
        try {
            const result = await appPool.query(
                `SELECT outcome, finished_at,
                        (SELECT max(finished_at) FROM refresh_reuse_runs
                          WHERE outcome IN ('clean', 'reuse'))
                            AS last_success_at
                 FROM refresh_reuse_runs
                 ORDER BY finished_at DESC, id DESC LIMIT 1`
            );
            const row = result.rows[0] || null;
            const lastFinished = row ? new Date(row.finished_at) : null;
            const lastSuccess = row && row.last_success_at
                ? new Date(row.last_success_at)
                : null;
            const stale = lastSuccess === null ||
                Date.now() - lastSuccess.getTime() > MISSED_RUN_GAP_MS;
            const ok = row !== null && row.outcome === "clean" && !stale;
            return res.status(ok ? 200 : 500).json({
                ok,
                outcome: row ? row.outcome : null,
                lastFinishedAt: lastFinished ? lastFinished.toISOString() : null,
                lastSuccessAt: lastSuccess ? lastSuccess.toISOString() : null,
                stale,
            });
        } catch (error) {
            console.error(`[refresh-reuse] alert health check failed code=${error.code || "unknown"}`);
            return res.status(500).json({ ok: false, code: "REFRESH_REUSE_HEALTH_FAILED" });
        }
    });

    return router;
}

module.exports = createRefreshReuseRouter();
module.exports.createRefreshReuseRouter = createRefreshReuseRouter;
module.exports.refreshReuseCronEnabled = refreshReuseCronEnabled;
module.exports.bearerMatches = bearerMatches;
module.exports.runBearerMatches = runBearerMatches;
module.exports.healthBearerMatches = healthBearerMatches;
module.exports.LOOKBACK_MS = LOOKBACK_MS;
module.exports.MISSED_RUN_GAP_MS = MISSED_RUN_GAP_MS;
